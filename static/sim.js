/* Table Manager Sim: a light, MPF-flavored rules model for trying out ruleset ideas in the browser.
   It is not MPF. Logic lives in tables/<id>/sim.yaml (components, settings, logic per mode id). */
(() => {
  "use strict";

  const KINDS = ["standup", "drop", "scoop", "saucer", "sinkhole", "ramp", "orbit", "lane", "rollover", "pop", "spinner", "sling", "captive", "gate", "target", "toy"];
  const STATE_LABEL = { off: "Not lit", lit: "Lit", running: "Running", done: "Done" };
  const runtimes = {}; // per table id, survives tab switches

  const list = (v) => (v == null || v === "" ? [] : Array.isArray(v) ? v : [v]);
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString();

  // ---------- engine ----------
  class Game {
    constructor(sim, modes, onChange) {
      this.sim = sim;
      this.modes = modes;
      this.onChange = onChange;
      this.reset();
    }
    get settings() { return this.sim.settings || {}; }
    logic(id) { return (this.sim.logic || {})[id] || null; }
    comp(id) { return (this.sim.components || []).find((c) => c.id === id); }
    compName(id) { return this.comp(id)?.name || id; }
    get multiplier() {
      const v = this.settings.multiplier_var;
      return v ? 1 + Math.max(0, Number(this.vars[v]) || 0) : 1;
    }
    reset() {
      clearInterval(this.timer);
      this.timer = null;
      this.score = 0; this.ball = 0; this.inPlay = 0; this.over = false; this.started = false;
      this.vars = { ...(this.settings.vars || {}) };
      this.log = [];
      this.combo = {};
      this.ms = {};
      for (const m of this.modes) this.ms[m.id] = { state: "off", step: 0, hits: 0, lightHits: 0, timeLeft: null, hurry: null, elapsed: 0, runs: 0 };
      this.changed();
    }
    say(text, kind = "") {
      this.log.unshift({ t: this.started ? `B${this.ball}` : "", text, kind });
      if (this.log.length > 300) this.log.length = 300;
    }
    changed() { this.onChange && this.onChange(); }
    sorted() {
      return [...this.modes].sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
    }
    addScore(n, why) {
      if (!n) return 0;
      const pts = Math.round(Number(n) * this.multiplier);
      this.score += pts;
      return pts;
    }
    applyVars(add) {
      for (const [k, v] of Object.entries(add || {})) {
        const max = (this.settings.var_max || {})[k];
        let next = (Number(this.vars[k]) || 0) + Number(v);
        if (next < 0) next = 0;
        if (max != null && next > max) next = max;
        this.vars[k] = next;
      }
    }

    startGame() {
      this.reset();
      this.started = true; this.ball = 1; this.inPlay = 1;
      this.say("Game started", "sys");
      this.fire("game_start");
      this.ballStart();
      this.evalLights();
      this.ensureTimer();
      this.changed();
    }
    ballStart() {
      this.say(`Ball ${this.ball} of ${this.settings.balls || 3}`, "sys");
      this.fire("ball_start");
    }
    fire(ev) {
      for (const m of this.sorted()) {
        const L = this.logic(m.id); const s = this.ms[m.id];
        if (!L) continue;
        if (list(L.start).includes(ev) && (s.state === "off" || s.state === "lit")) this.startMode(m);
      }
    }
    lightMet(m, L, s) {
      const w = L.light_when;
      if (!w) return true;
      if (w.var) return (Number(this.vars[w.var]) || 0) >= Number(w.gte ?? 1);
      if (w.hits) return s.lightHits >= Number(w.count || 1);
      return false;
    }
    evalLights() {
      let again = true;
      while (again) {
        again = false;
        for (const m of this.sorted()) {
          const L = this.logic(m.id); const s = this.ms[m.id];
          if (!L || s.state !== "off" || !this.started) continue;
          if (list(L.start).some((x) => x === "game_start" || x === "ball_start")) continue;
          if (this.lightMet(m, L, s)) {
            s.state = "lit";
            this.say(`${m.name} is lit${L.start && !list(L.start).includes("lit") ? `. Shoot ${list(L.start).map((c) => this.compName(c)).join(" or ")} to start` : ""}`, "lit");
            if (list(L.start).includes("lit")) this.startMode(m);
            again = true;
          }
        }
      }
    }
    startMode(m, manual = false) {
      const L = this.logic(m.id) || {}; const s = this.ms[m.id];
      if (!this.started) this.startGame();
      if (m.type === "location" && this.settings.stack_locations === false) {
        const other = this.modes.find((o) => o.id !== m.id && o.type === "location" && this.ms[o.id].state === "running");
        if (other) { this.say(`${m.name} can't start while ${other.name} is running`, "warn"); return; }
      }
      s.state = "running"; s.step = 0; s.hits = 0; s.elapsed = 0; s.runs++;
      s.timeLeft = L.timer ? Number(L.timer) : null;
      s.hurry = L.hurry ? Number(L.hurry.from) : null;
      if (L.balls && Number(L.balls) > this.inPlay) {
        this.inPlay = Number(L.balls);
        this.say(`${m.name}: ${this.inPlay} balls in play`, "start");
      }
      this.addScore(L.start_score);
      this.say(`${m.name} started${manual ? " (manual)" : ""}${L.say_start ? `. ${L.say_start}` : ""}`, "start");
      const step = this.curStep(m);
      if (step) this.say(`Goal: ${this.stepText(step)}`, "step");
      this.ensureTimer();
    }
    curStep(m) { const L = this.logic(m.id); return L && L.steps ? L.steps[this.ms[m.id].step] : null; }
    stepText(step) {
      return step.text || `Hit ${list(step.hits).map((c) => this.compName(c)).join(" or ")}${(step.count || 1) > 1 ? ` x${step.count}` : ""}`;
    }
    advance(m, manual = false) {
      const L = this.logic(m.id) || {}; const s = this.ms[m.id];
      const step = this.curStep(m);
      if (!step) { this.complete(m, manual); return; }
      const value = step.score === "hurry" ? s.hurry : step.score;
      const pts = this.addScore(value);
      this.say(`${m.name}: ${this.stepText(step)} done${pts ? ` +${fmt(pts)}` : ""}`, "step");
      s.step++; s.hits = 0;
      if (s.step >= (L.steps || []).length) this.complete(m);
      else this.say(`Next: ${this.stepText(this.curStep(m))}`, "step");
    }
    complete(m, manual = false) {
      const L = this.logic(m.id) || {}; const s = this.ms[m.id];
      const c = L.complete || {};
      const pts = this.addScore(c.score);
      this.applyVars(c.add);
      this.say(`${m.name} complete${manual ? " (manual)" : ""}${pts ? ` +${fmt(pts)}` : ""}${c.say ? `. ${c.say}` : ""}`, "done");
      if (L.repeat) { s.state = "off"; s.lightHits = 0; } else s.state = "done";
      s.timeLeft = null; s.hurry = null;
      this.evalLights();
    }
    stopMode(m, why = "stopped") {
      const L = this.logic(m.id) || {}; const s = this.ms[m.id];
      const back = L.fail || "lit";
      s.state = back === "off" ? "off" : "lit";
      if (s.state === "off") s.lightHits = 0;
      s.timeLeft = null; s.hurry = null; s.step = 0; s.hits = 0;
      this.say(`${m.name} ${why}`, "warn");
    }
    lightMode(m) {
      if (!this.started) this.startGame();
      this.ms[m.id].state = "lit";
      this.say(`${m.name} lit (manual)`, "lit");
    }

    hit(cid) {
      if (!this.started || this.over) this.startGame();
      const c = this.comp(cid);
      const base = this.addScore(c?.score || 0);
      this.say(`Hit ${this.compName(cid)}${base ? ` +${fmt(base)}` : ""}`, "hit");
      const now = performance.now();
      for (const m of this.sorted()) {
        const L = this.logic(m.id); const s = this.ms[m.id];
        if (!L) continue;
        if (s.state === "off" && L.light_when && list(L.light_when.hits).includes(cid)) s.lightHits++;
        if (s.state === "running") {
          const ex = (L.extra_time || {})[cid];
          if (ex && s.timeLeft != null) { s.timeLeft += Number(ex); this.say(`${m.name}: +${ex} s`, "step"); }
          const hs = (L.hit_scores || {})[cid];
          if (hs) { const p = this.addScore(hs); this.say(`${m.name}: ${this.compName(cid)} +${fmt(p)}`, "hit"); }
          const step = this.curStep(m);
          if (step && list(step.hits).includes(cid)) {
            s.hits++;
            if (s.hits >= Number(step.count || 1)) this.advance(m);
            else this.say(`${m.name}: ${s.hits} of ${step.count}`, "step");
          }
          for (const [i, cb] of (L.combos || []).entries()) {
            const key = m.id + ":" + i; const seq = list(cb.hits); const st = this.combo[key] || { n: 0, t: 0 };
            const inTime = now - st.t <= Number(cb.within || 2) * 1000;
            if (st.n > 0 && inTime && seq[st.n] === cid) { st.n++; st.t = now; }
            else if (seq[0] === cid) { st.n = 1; st.t = now; }
            else st.n = 0;
            if (st.n >= seq.length) {
              const p = this.addScore(cb.score);
              this.say(`${cb.name || "Combo"}${p ? ` +${fmt(p)}` : ""}${cb.say ? `. ${cb.say}` : ""}`, "done");
              st.n = 0;
            }
            this.combo[key] = st;
          }
        }
      }
      // starts run after step handling, so a mode that just finished can hand the ball to the next one
      for (const m of this.sorted()) {
        const L = this.logic(m.id); const s = this.ms[m.id];
        if (L && s.state === "lit" && list(L.start).includes(cid)) this.startMode(m);
      }
      this.evalLights();
      this.changed();
    }

    drain() {
      if (!this.started || this.over) return;
      if (this.inPlay > 1) {
        this.inPlay--;
        this.say(`Ball drained, ${this.inPlay} in play`, "warn");
        if (this.inPlay === 1) {
          for (const m of this.modes) {
            const L = this.logic(m.id) || {};
            if (this.ms[m.id].state === "running" && (m.type === "multiball" || L.balls)) {
              this.ms[m.id].state = L.repeat ? "off" : "done"; this.ms[m.id].lightHits = 0;
              this.say(`${m.name} over`, "warn");
            }
          }
        }
        this.changed();
        return;
      }
      this.say(`Ball ${this.ball} drained`, "warn");
      for (const m of this.sorted()) {
        const L = this.logic(m.id) || {}; const s = this.ms[m.id];
        if (s.state !== "running") continue;
        if (L.on_drain) {
          this.applyVars(L.on_drain.add);
          if (L.on_drain.say) this.say(L.on_drain.say, "warn");
        }
        if (L.persist) continue;
        if (list(L.start).includes("ball_start")) { s.state = "off"; s.timeLeft = null; continue; }
        this.stopMode(m, "ended with the ball");
      }
      for (const m of this.modes) {
        const L = this.logic(m.id) || {}; const s = this.ms[m.id];
        if (s.state === "lit" && L.light_when && L.light_when.var && !this.lightMet(m, L, s)) { s.state = "off"; this.say(`${m.name} unlit`, "warn"); }
      }
      this.ball++;
      if (this.ball > Number(this.settings.balls || 3)) {
        this.over = true; this.ball = Number(this.settings.balls || 3); this.inPlay = 0;
        this.say(`Game over. Final score ${fmt(this.score)}`, "sys");
      } else {
        this.inPlay = 1;
        this.ballStart();
      }
      this.evalLights();
      this.changed();
    }

    ensureTimer() {
      if (this.timer) return;
      let last = performance.now();
      this.timer = setInterval(() => {
        const now = performance.now(); const dt = (now - last) / 1000; last = now;
        let any = false; let ticked = false;
        for (const m of this.modes) {
          const L = this.logic(m.id) || {}; const s = this.ms[m.id];
          if (s.state !== "running" || s.timeLeft == null) continue;
          any = true; ticked = true;
          s.timeLeft -= dt; s.elapsed += dt;
          if (L.hurry && L.timer) {
            const f = Math.min(1, s.elapsed / Number(L.timer));
            s.hurry = Number(L.hurry.from) - (Number(L.hurry.from) - Number(L.hurry.to || 0)) * f;
          }
          if (s.timeLeft <= 0) this.stopMode(m, "timed out");
        }
        if (ticked) this.onTick && this.onTick();
        if (!any) { clearInterval(this.timer); this.timer = null; }
      }, 100);
    }

    targets() {
      const hot = new Set(); const lit = new Set(); const warm = new Set();
      for (const m of this.modes) {
        const L = this.logic(m.id); const s = this.ms[m.id];
        if (!L) continue;
        if (s.state === "running") { const st = this.curStep(m); list(st?.hits).forEach((c) => hot.add(c)); }
        if (s.state === "lit") list(L.start).forEach((c) => lit.add(c));
        if (s.state === "off" && L.light_when) list(L.light_when.hits).forEach((c) => warm.add(c));
      }
      return { hot, lit, warm };
    }
  }

  // ---------- validation ----------
  function check(sim, modes) {
    const ids = new Set((sim.components || []).map((c) => c.id));
    const events = new Set(["game_start", "ball_start", "lit"]);
    const issues = [];
    for (const [mid, L] of Object.entries(sim.logic || {})) {
      if (!modes.find((m) => m.id === mid)) issues.push(`logic "${mid}" has no matching mode in the Ruleset`);
      const refs = [...list(L.start), ...list(L.light_when?.hits), ...(L.steps || []).flatMap((s) => list(s.hits)), ...Object.keys(L.extra_time || {}), ...Object.keys(L.hit_scores || {}), ...(L.combos || []).flatMap((c) => list(c.hits))];
      refs.filter((r) => !ids.has(r) && !events.has(r)).forEach((r) => issues.push(`${mid}: unknown component "${r}"`));
    }
    return [...new Set(issues)];
  }

  // ---------- view ----------
  function render(el, ctx) {
    const { state, esc, fileUrl, modal, field, toast, save } = ctx;
    const cur = state.current;
    const tid = cur.table.id;
    cur.sim = cur.sim || {};
    const sim = cur.sim;
    sim.components = sim.components || [];
    sim.logic = sim.logic || {};
    sim.settings = sim.settings || {};
    const modes = cur.rules.modes || [];
    const ui = (runtimes[tid] = runtimes[tid] || { place: null, editMode: false, logFilter: "all" });
    if (!ui.game || ui.sim !== sim || ui.modes !== modes) {
      ui.game && clearInterval(ui.game.timer);
      ui.game = new Game(sim, modes, null);
      ui.sim = sim; ui.modes = modes;
    }
    const g = ui.game;
    const t = cur.table;

    el.innerHTML = `
      <div class="sim">
        <div class="sim-left">
          <div class="panel sim-field">
            <div class="panel-head">
              <h3>Playfield</h3>
              <div class="head-actions">
                <button class="btn sm ${ui.editMode ? "primary" : ""}" id="simPlace">${ui.editMode ? "Done placing" : "Place parts"}</button>
                <button class="btn sm" id="simAddComp">+ Part</button>
              </div>
            </div>
            ${ui.editMode ? `<p class="small muted sim-hint">${ui.place ? `Tap the playfield to place <b>${esc(g.compName(ui.place))}</b>.` : "Pick a part below, then tap the playfield to place it."}</p>` : ""}
            <div class="sim-board ${ui.editMode ? "placing" : ""}" id="simBoard">
              ${t.mockup ? `<div class="sim-crop" id="simCrop"><img src="${fileUrl(t.mockup)}" alt="Playfield mockup" draggable="false" id="simImg"><div class="sim-spots" id="simSpots"></div></div>` : `<div class="mockup-empty">Add a playfield mockup in Edit details to place parts on it.</div><div id="simSpots" hidden></div>`}
            </div>
            <div class="sim-comps" id="simComps"></div>
          </div>
        </div>
        <div class="sim-right">
          <div class="sim-dmd" id="simDmd"></div>
          <div class="sim-controls">
            <button class="btn primary" id="simStart">${g.started ? "Restart game" : "Start game"}</button>
            <button class="btn" id="simDrain">Drain</button>
            <button class="btn ghost" id="simReset">Reset</button>
            <span style="flex:1"></span>
            <button class="btn ghost sm" id="simEdit">Edit sim logic</button>
          </div>
          <div class="panel"><div class="panel-head"><h3>Modes</h3><span class="small faint">by priority</span></div><div id="simModes"></div></div>
          <div class="panel"><div class="panel-head"><h3>Readout</h3><button class="btn ghost sm" id="simClear">Clear</button></div><div class="sim-log" id="simLog"></div></div>
        </div>
      </div>
      <p class="note">This is a design sim, not MPF. Logic lives in <span class="mono">${esc(cur.folder)}/sim.yaml</span>. ${check(sim, modes).length ? `<span class="sim-warn">${check(sim, modes).length} logic warning(s): ${esc(check(sim, modes).slice(0, 3).join("; "))}</span>` : ""}</p>`;

    const $ = (id) => el.querySelector("#" + id);

    function drawDmd() {
      const vars = Object.entries(g.vars);
      $("simDmd").innerHTML = `
        <div class="dmd sim-score"><div class="dmd-cell"><span class="dmd-val">${fmt(g.score)}</span><span class="dmd-label">${g.over ? "Game over" : g.started ? `Ball ${g.ball} of ${sim.settings.balls || 3}` : "Press start"}</span></div></div>
        <div class="dmd sim-stats">
          <div class="dmd-cell"><span class="dmd-val">${g.multiplier}x</span><span class="dmd-label">Mult</span></div>
          <div class="dmd-cell"><span class="dmd-val">${g.inPlay}</span><span class="dmd-label">In play</span></div>
          ${vars.slice(0, 2).map(([k, v]) => `<div class="dmd-cell"><span class="dmd-val">${esc(v)}</span><span class="dmd-label">${esc(k)}</span></div>`).join("")}
          ${vars.length < 2 ? `<div class="dmd-cell"><span class="dmd-val">${modes.filter((m) => g.ms[m.id].state === "running").length}</span><span class="dmd-label">Running</span></div>` : ""}
        </div>`;
    }

    function drawSpots() {
      const { hot, lit, warm } = g.targets();
      const cls = (c) => (hot.has(c.id) ? "hot" : lit.has(c.id) ? "lit" : warm.has(c.id) ? "warm" : "");
      $("simSpots").innerHTML = sim.components.filter((c) => c.x != null && c.y != null).map((c) =>
        `<button class="sim-spot ${cls(c)} ${ui.place === c.id ? "sel" : ""}" style="left:${c.x * 100}%;top:${c.y * 100}%" data-hit="${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"><span>${esc(c.name)}</span></button>`).join("");
      $("simComps").innerHTML = sim.components.map((c) =>
        `<button class="chip sim-chip ${cls(c)} ${ui.place === c.id ? "active" : ""}" data-hit="${esc(c.id)}">${c.x == null ? `<span class="faint" title="Not placed">&#9675;</span> ` : ""}${esc(c.name)}</button>`).join("") ||
        `<p class="faint small">No parts yet. Add the targets, scoops and ramps you want to hit.</p>`;
    }

    function drawModes() {
      const order = { running: 0, lit: 1, off: 2, done: 3 };
      const ms = [...modes].sort((a, b) => order[g.ms[a.id].state] - order[g.ms[b.id].state] || (Number(b.priority) || 0) - (Number(a.priority) || 0));
      $("simModes").innerHTML = ms.map((m) => {
        const s = g.ms[m.id]; const L = g.logic(m.id);
        const step = g.curStep(m);
        const steps = (L && L.steps) || [];
        const always = s.state === "running" && L && L.persist && !steps.length;
        const pct = L && L.timer && s.timeLeft != null ? Math.max(0, s.timeLeft / Number(L.timer)) * 100 : null;
        return `<div class="sim-mode st-${s.state} t-${esc(m.type)}">
          <div class="sim-mode-top">
            <span class="sim-state">${always ? "Always on" : STATE_LABEL[s.state]}</span>
            <b>${esc(m.name)}</b>
            ${!L ? `<span class="pill" title="No sim logic for this mode yet">no logic</span>` : ""}
            <span class="sim-mode-actions">
              ${s.state === "off" ? `<button class="btn ghost sm" data-light="${esc(m.id)}">Light</button>` : ""}
              ${always ? "" : s.state !== "running" ? `<button class="btn ghost sm" data-start="${esc(m.id)}">Start</button>` : `<button class="btn ghost sm" data-adv="${esc(m.id)}">${step ? "Step" : "Complete"}</button><button class="btn ghost sm" data-stop="${esc(m.id)}">Stop</button>`}
            </span>
          </div>
          ${always ? "" : s.state === "running" ? `
            ${steps.length ? `<div class="sim-steps">${steps.map((_, i) => `<i class="${i < s.step ? "on" : i === s.step ? "cur" : ""}"></i>`).join("")}</div>` : ""}
            <div class="small">${step ? `${esc(g.stepText(step))}${(step.count || 1) > 1 ? ` <span class="mono faint">${s.hits}/${step.count}</span>` : ""}` : esc(m.goal || "Running")}</div>
            ${s.hurry != null ? `<div class="mono sim-hurry">Hurry ${fmt(s.hurry * g.multiplier)}</div>` : ""}
            ${pct != null ? `<div class="sim-timer"><span style="width:${pct}%"></span></div><div class="mono small faint">${Math.ceil(s.timeLeft)} s</div>` : ""}`
          : s.state === "lit" && L ? `<div class="small muted">Start: ${esc(list(L.start).map((c) => g.compName(c)).join(" or ") || "manual")}</div>`
          : s.state === "off" && L && L.light_when ? `<div class="small faint">${L.light_when.var ? `Lights at ${esc(L.light_when.var)} ${esc(L.light_when.gte ?? 1)} (now ${esc(g.vars[L.light_when.var] ?? 0)})` : `Light: ${esc(list(L.light_when.hits).map((c) => g.compName(c)).join(" / "))} ${s.lightHits}/${L.light_when.count || 1}`}</div>` : ""}
        </div>`;
      }).join("") || `<p class="faint">No modes in the Ruleset yet.</p>`;
    }

    function drawLog() {
      $("simLog").innerHTML = g.log.map((l) => `<div class="sim-line k-${l.kind}"><span class="mono faint">${esc(l.t)}</span>${esc(l.text)}</div>`).join("") || `<p class="faint small">Start a game or tap a part to begin.</p>`;
    }

    function drawAll() { drawDmd(); drawSpots(); drawModes(); drawLog(); $("simStart").textContent = g.started ? "Restart game" : "Start game"; }
    // Optional crop (settings.crop: [left, top, right, bottom], 0 to 1) zooms to the playfield on a bigger sheet.
    function fitBoard() {
      const img = $("simImg"); const board = $("simBoard"); const crop = $("simCrop");
      if (!img || !img.naturalWidth || img.naturalWidth < 2) return;
      const [x0, y0, x1, y1] = Array.isArray(sim.settings.crop) && sim.settings.crop.length === 4 ? sim.settings.crop.map(Number) : [0, 0, 1, 1];
      const cw = x1 - x0, ch = y1 - y0;
      const aspect = (img.naturalWidth * cw) / (img.naturalHeight * ch);
      board.style.aspectRatio = String(aspect);
      board.style.width = `min(100%, calc((100vh - 200px) * ${aspect.toFixed(4)}))`;
      crop.style.width = `${100 / cw}%`;
      crop.style.left = `${(-x0 / cw) * 100}%`;
      crop.style.top = `${(-y0 / ch) * 100}%`;
    }
    const im = $("simImg");
    if (im) { im.addEventListener("load", fitBoard); fitBoard(); }

    g.onChange = drawAll;
    g.onTick = () => { drawDmd(); drawModes(); };
    drawAll();

    // hits and placing
    el.onclick = (e) => {
      const hb = e.target.closest("[data-hit]");
      if (hb) {
        if (ui.editMode) { ui.place = hb.dataset.hit; render(el, ctx); return; }
        hb.classList.remove("flash"); void hb.offsetWidth; hb.classList.add("flash");
        g.hit(hb.dataset.hit);
        return;
      }
      const act = e.target.closest("[data-light],[data-start],[data-adv],[data-stop]");
      if (act) {
        const m = modes.find((x) => x.id === (act.dataset.light || act.dataset.start || act.dataset.adv || act.dataset.stop));
        if (act.dataset.light) g.lightMode(m);
        if (act.dataset.start) g.startMode(m, true);
        if (act.dataset.adv) g.advance(m, true);
        if (act.dataset.stop) g.stopMode(m);
        g.evalLights(); g.changed();
      }
    };
    $("simBoard").addEventListener("click", async (e) => {
      if (!ui.editMode || !ui.place || e.target.closest("[data-hit]")) return;
      const img = $("simBoard").querySelector("img");
      if (!img) return;
      const r = img.getBoundingClientRect();
      const c = sim.components.find((x) => x.id === ui.place);
      c.x = Math.round(((e.clientX - r.left) / r.width) * 1000) / 1000;
      c.y = Math.round(((e.clientY - r.top) / r.height) * 1000) / 1000;
      const nextIdx = sim.components.findIndex((x) => x.x == null);
      ui.place = nextIdx >= 0 ? sim.components[nextIdx].id : null;
      drawSpots();
      el.querySelector(".sim-hint") && (el.querySelector(".sim-hint").innerHTML = ui.place ? `Tap the playfield to place <b>${esc(g.compName(ui.place))}</b>.` : "All parts placed.");
      await save("sim", sim, true);
      toast("Placed " + c.name);
    });
    $("simPlace").onclick = () => { ui.editMode = !ui.editMode; if (!ui.editMode) ui.place = null; render(el, ctx); };
    $("simStart").onclick = () => g.startGame();
    $("simDrain").onclick = () => g.drain();
    $("simReset").onclick = () => g.reset();
    $("simClear").onclick = () => { g.log = []; drawLog(); };
    $("simAddComp").onclick = () => modal({
      title: "Add playfield part",
      body: `<div class="form-grid">
        ${field("Name", "name", "", { required: true, placeholder: "e.g. Witcham 3-bank" })}
        ${field("Kind", "kind", "standup", { options: KINDS })}
        ${field("Points per hit", "score", "1000")}
        ${field("Id", "id", "", { placeholder: "Made from the name if blank" })}
      </div><p class="small faint">After adding, tap Place parts to put it on the playfield.</p>`,
      onSave: async (fd) => {
        const id = (fd.id || fd.name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
        if (!id) return false;
        if (sim.components.some((c) => c.id === id)) { toast("That id is already used", true); return false; }
        sim.components.push({ id, name: fd.name, kind: fd.kind, score: Number(fd.score) || 0 });
        await save("sim", sim);
        ui.editMode = true; ui.place = id;
        render(el, ctx);
      },
    });
    $("simEdit").onclick = () => modal({
      title: "Sim logic",
      wide: true,
      body: `<p class="small muted">Parts, settings and logic per mode id. Mode ids: ${modes.map((m) => `<span class="mono">${esc(m.id)}</span>`).join(", ")}.
        Keys: <span class="mono">light_when, start, timer, hurry, balls, steps, complete, repeat, fail, persist, on_drain, extra_time, hit_scores, combos</span>. The table repo's CLAUDE.md explains each one, so you can also ask Claude to write it.</p>
        <textarea class="input mono sim-yaml" name="yaml" rows="22" spellcheck="false">${esc(window.jsyaml.dump({ settings: sim.settings, components: sim.components, logic: sim.logic }, { lineWidth: 110, noRefs: true }))}</textarea>`,
      onSave: async (fd) => {
        let data;
        try { data = window.jsyaml.load(fd.yaml) || {}; } catch (err) { toast("YAML error: " + err.message.split("\n")[0], true); return false; }
        if (typeof data !== "object" || Array.isArray(data)) { toast("Expected settings, components and logic", true); return false; }
        cur.sim = { settings: data.settings || {}, components: data.components || [], logic: data.logic || {} };
        await save("sim", cur.sim);
        ui.game = null;
        render(el, ctx);
      },
    });
  }

  window.TM_SIM = { render, Game, check };
})();
