/* Pinball Table Manager: front end. Plain JS, no build step. */
(() => {
  "use strict";

  const STATUSES = ["Concept", "Design", "Prototype", "Wired", "Playable", "Done"];
  const PART_STATUSES = ["owned", "to buy", "ordered", "to make"];
  const MODE_TYPES = [
    ["location", "Location modes"],
    ["multiball", "Multiballs"],
    ["feature", "Features"],
    ["wizard", "Wizard"],
  ];
  const RES_CATEGORIES = ["Code", "Hardware", "Rules", "Display", "Art", "Community", "Vendors"];
  const TABS = [
    ["overview", "Overview"],
    ["hardware", "Hardware"],
    ["ruleset", "Ruleset"],
    ["visuals", "Visuals"],
    ["sim", "Sim"],
  ];

  const $view = document.getElementById("view");
  const $modal = document.getElementById("modal-root");
  const state = { info: null, current: null, assets: null, hwFilter: "All", assetFilter: "all", resQuery: "", resCat: "All" };

  // ---------- helpers ----------
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => "$" + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  // In browser-only mode (GitHub Pages) images come from the private repo, so they're marked
  // with #gh: and swapped for blob URLs once they're in the page.
  const fileUrl = (p) => (state.gh ? "#gh:" : "files/") + String(p).split("/").map(encodeURIComponent).join("/");
  const ghPath = (u) => decodeURIComponent(String(u).slice(4));
  async function resolveGhImages(root = document) {
    if (!state.gh) return;
    root.querySelectorAll('img[src^="#gh:"]').forEach(async (img) => {
      const src = img.getAttribute("src");
      img.setAttribute("src", "data:image/gif;base64,R0lGODlhAQABAAAAACw=");
      try { img.src = await window.TM_GH.fileObjectUrl(ghPath(src)); }
      catch { img.dispatchEvent(new Event("error")); }
    });
  }
  async function openFile(u) {
    if (!state.gh) return window.open(u, "_blank");
    try { window.open(await window.TM_GH.fileObjectUrl(ghPath(u)), "_blank"); } catch (e) { toast("Couldn't load that file", true); }
  }
  const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const today = () => new Date().toISOString().slice(0, 10);
  const host = (u) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } };
  const statusClass = (s) => "s-" + String(s || "concept").toLowerCase();
  const fmtSize = (b) => b > 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1e3)) + " KB";

  async function api(path, opts = {}) {
    if (state.gh) {
      try { return await window.TM_GH.handle(opts.method || "GET", path, opts.body); }
      catch (e) {
        if (e.status === 401) { window.TM_GH.signInScreen(() => location.reload(), e.message); }
        throw e;
      }
    }
    const res = await fetch("api/" + path, {
      method: opts.method || "GET",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  let toastTimer;
  function toast(msg, err = false) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.className = "toast show" + (err ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = "toast"), 2400);
  }

  async function save(section, data, quiet = false) {
    const id = state.current.table.id;
    try {
      await api(`tables/${id}/${section}`, { method: "PUT", body: { data } });
      if (!quiet) toast("Saved");
    } catch (e) {
      toast("Couldn't save: " + e.message, true);
      throw e;
    }
  }

  const canOpen = () => !!(state.info && state.info.can_open);
  async function openPath(path, reveal = false) {
    if (!canOpen()) { toast("Opening files only works in the app on your Mac", true); return; }
    try { await api("open", { method: "POST", body: { path, reveal } }); }
    catch (e) { toast(e.message, true); }
  }

  function linkHref(l) { return l.url ? l.url : null; }

  // ---------- modal ----------
  function modal({ title, body, wide = false, onSave, saveLabel = "Save", onDelete, footNote = "" }) {
    $modal.innerHTML = `
      <div class="modal-back" data-close>
        <div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <div class="modal-head"><h2>${esc(title)}</h2><button class="btn ghost icon" data-close aria-label="Close">&#10005;</button></div>
          <form class="modal-body" id="modalForm">${body}</form>
          ${onSave || onDelete ? `<div class="modal-foot">
            ${onDelete ? `<button class="btn ghost danger" data-del>Delete</button>` : `<span class="faint small">${footNote}</span>`}
            <div class="right"><button class="btn ghost" data-close>Cancel</button>${onSave ? `<button class="btn primary" data-save>${esc(saveLabel)}</button>` : ""}</div>
          </div>` : ""}
        </div>
      </div>`;
    const back = $modal.firstElementChild;
    const form = back.querySelector("form");
    const close = () => { $modal.innerHTML = ""; document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (e) => {
      if (e.target === back || e.target.closest("button[data-close]")) close();
    });
    const doSave = async () => {
      const fd = Object.fromEntries(new FormData(form).entries());
      try { if ((await onSave(fd, form)) !== false) close(); } catch { /* toast already shown */ }
    };
    form.addEventListener("submit", (e) => { e.preventDefault(); if (onSave) doSave(); });
    back.querySelector("[data-save]")?.addEventListener("click", doSave);
    back.querySelector("[data-del]")?.addEventListener("click", async () => {
      if (!confirmInline(back.querySelector("[data-del]"))) return;
      await onDelete(); close();
    });
    setTimeout(() => form.querySelector("input, textarea, select")?.focus(), 30);
    return { close, form };
  }

  // Two-step delete without a browser dialog: first click arms, second confirms.
  function confirmInline(btn) {
    if (btn.dataset.armed) return true;
    btn.dataset.armed = "1";
    btn.textContent = "Click again to delete";
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = "Delete"; }, 3000);
    return false;
  }

  function field(label, name, value = "", opts = {}) {
    const id = "f_" + name;
    let input;
    if (opts.type === "textarea") input = `<textarea class="input" id="${id}" name="${name}" rows="${opts.rows || 4}" placeholder="${esc(opts.placeholder || "")}">${esc(value)}</textarea>`;
    else if (opts.options) input = `<select class="input" id="${id}" name="${name}">${opts.options.map((o) => `<option ${o === value ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
    else input = `<input class="input" id="${id}" name="${name}" type="${opts.type || "text"}" value="${esc(value)}" placeholder="${esc(opts.placeholder || "")}" ${opts.required ? "required" : ""}>`;
    return `<div class="field ${opts.full ? "full" : ""}"><label for="${id}">${esc(label)}</label>${input}</div>`;
  }

  function lightbox(src) {
    modal({ title: "Playfield", wide: true, body: `<div class="lightbox"><img src="${esc(src)}" alt="Playfield mockup"></div>` });
  }

  // ---------- router ----------
  async function route() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    $modal.innerHTML = "";
    document.querySelectorAll("[data-nav]").forEach((a) => a.classList.remove("active"));
    try {
      if (parts[0] === "t" && parts[1]) {
        document.querySelector(`[data-nav="${parts[1] === "core" ? "core" : "tables"}"]`).classList.add("active");
        await renderTable(parts[1], parts[2] || "overview");
      } else if (parts[0] === "tasks") {
        document.querySelector('[data-nav="tasks"]').classList.add("active");
        await renderTasks();
      } else if (parts[0] === "notes") {
        document.querySelector('[data-nav="notes"]').classList.add("active");
        await renderNotes();
      } else if (parts[0] === "resources") {
        document.querySelector('[data-nav="resources"]').classList.add("active");
        await renderResources();
      } else {
        document.querySelector('[data-nav="tables"]').classList.add("active");
        await renderTables();
      }
    } catch (e) {
      $view.innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p><a class="btn" href="#/">Back to tables</a></div>`;
    }
    window.scrollTo(0, 0);
  }

  // ---------- tables list ----------
  function statStrip(stats, version, big = false) {
    const cost = stats.total ? money(stats.total) : "--";
    return `<div class="dmd ${big ? "big" : ""}">
      <div class="dmd-cell"><span class="dmd-val">${esc(version || "0.0.0")}</span><span class="dmd-label">Ver</span></div>
      <div class="dmd-cell"><span class="dmd-val">${stats.modes ?? 0}</span><span class="dmd-label">Modes</span></div>
      <div class="dmd-cell"><span class="dmd-val">${stats.parts ?? 0}</span><span class="dmd-label">Parts</span></div>
      <div class="dmd-cell"><span class="dmd-val">${cost}</span><span class="dmd-label">Cost</span></div>
    </div>`;
  }

  function tableCard(t) {
    const thumb = t.mockup
      ? `<img src="${fileUrl(t.mockup)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'empty-thumb',textContent:'NO MOCKUP'}))">`
      : `<span class="empty-thumb">NO MOCKUP</span>`;
    return `<a class="card" href="#/t/${esc(t.id)}/overview">
      <div class="card-thumb">${thumb}<span class="pill ${statusClass(t.status)}"><span class="dot"></span>${esc(t.status || "Concept")}</span></div>
      <div class="card-body">
        <h3>${esc(t.name)}</h3>
        <p>${esc(t.tagline || "")}</p>
        <div class="tags">${(t.tags || []).slice(0, 4).map((g) => `<span class="tag">${esc(g)}</span>`).join("")}</div>
        <div class="card-stats">${statStrip(t.stats, t.version)}</div>
      </div>
    </a>`;
  }

  async function renderTables() {
    const { tables, core } = await api("tables");
    $view.innerHTML = `
      <div class="page-head">
        <div><div class="eyebrow">Modular machine</div><h1>Tables</h1>
          <p class="tagline">Every swappable playfield, with its hardware, rules and assets in one place.</p></div>
        <div class="head-actions"><button class="btn primary" id="newTable">+ New table</button></div>
      </div>
      <div class="grid">
        ${tables.map(tableCard).join("")}
        <button class="card new" id="newTable2"><span class="plus">+</span><span>New table</span></button>
      </div>
      ${core ? `<div class="section-title"><h2>Core system</h2><span class="muted small">Shared by every table</span></div>
      <div class="grid">${tableCard(core)}</div>` : ""}`;
    const open = () => newTableModal();
    document.getElementById("newTable").onclick = open;
    document.getElementById("newTable2").onclick = open;
  }

  function newTableModal() {
    modal({
      title: "New table",
      saveLabel: "Create table",
      body: `${field("Name", "name", "", { required: true, placeholder: "e.g. Swords of Fury" })}
        ${field("Tagline", "tagline", "", { placeholder: "One line pitch" })}
        ${field("Tags", "tags", "", { placeholder: "Comma separated, e.g. fantasy, upper playfield" })}`,
      footNote: "Creates a folder under tables/ with starter files.",
      onSave: async (fd) => {
        if (!fd.name.trim()) { toast("Give it a name first", true); return false; }
        const tags = fd.tags.split(",").map((s) => s.trim()).filter(Boolean);
        const r = await api("tables", { method: "POST", body: { name: fd.name, tagline: fd.tagline, tags } }).catch((e) => { toast(e.message, true); throw e; });
        location.hash = `#/t/${r.id}/overview`;
      },
    });
  }

  // ---------- table page ----------
  async function renderTable(id, tab) {
    if (!state.current || state.current.table.id !== id || tab === "overview") {
      state.current = await api("tables/" + id);
      state.assets = null;
      await loadPlanner();
    }
    const { table: t, rules, hardware } = state.current;
    const isCore = id === "core";
    const counts = { hardware: (hardware.items || []).length, ruleset: (rules.modes || []).length };
    const tabs = TABS.filter(([k]) => !(isCore && (k === "ruleset" || k === "sim")));
    if (!tabs.find(([k]) => k === tab)) tab = "overview";

    $view.innerHTML = `
      <div class="page-head">
        <div>
          <div class="eyebrow"><a href="#/">${isCore ? "Machine" : "Tables"}</a> / ${esc(t.name)}</div>
          <div class="title-row"><h1>${esc(t.name)}</h1>
            <span class="pill version">v${esc(t.version || "0.0.0")}</span>
            <span class="pill ${statusClass(t.status)}"><span class="dot"></span>${esc(t.status || "Concept")}</span></div>
          ${t.tagline ? `<p class="tagline">${esc(t.tagline)}</p>` : ""}
        </div>
        <div class="head-actions">
          ${t.resources_folder && canOpen() ? `<button class="btn" id="openFolder" title="${esc(t.resources_folder)}">Open folder</button>` : ""}
          <button class="btn" id="editTable">Edit details</button>
        </div>
      </div>
      <nav class="tabs" role="tablist">
        ${tabs.map(([k, label]) => `<a class="tab ${k === tab ? "active" : ""}" href="#/t/${esc(id)}/${k}" role="tab">${label}${counts[k] != null ? `<span class="count">${counts[k]}</span>` : ""}</a>`).join("")}
      </nav>
      <section id="tabBody"></section>`;
    document.getElementById("editTable").onclick = () => editTableModal();
    const of = document.getElementById("openFolder");
    if (of) of.onclick = () => openPath(t.resources_folder);

    const body = document.getElementById("tabBody");
    ({ overview: renderOverview, hardware: renderHardware, ruleset: renderRuleset, visuals: renderVisuals, sim: renderSim }[tab])(body);
  }

  function editTableModal() {
    const t = state.current.table;
    modal({
      title: "Edit details",
      wide: true,
      body: `<div class="form-grid">
        ${field("Name", "name", t.name, { required: true })}
        ${field("Version", "version", t.version, { placeholder: "0.1.0" })}
        ${field("Tagline", "tagline", t.tagline, { full: true })}
        ${field("Description", "description", t.description, { type: "textarea", rows: 6, full: true })}
        ${field("Tags", "tags", (t.tags || []).join(", "), { placeholder: "Comma separated" })}
        ${field("Status", "status", t.status || "Concept", { options: STATUSES })}
        ${field("Resources folder", "resources_folder", t.resources_folder, { placeholder: "Relative to the PINBALL folder" })}
        ${field("Playfield mockup image", "mockup", t.mockup, { placeholder: "Path relative to PINBALL, e.g. IT/sketch.png" })}
        ${field("Game code repo", "code_repo", t.code_repo, { placeholder: "owner/repo, e.g. djentor/pin-base", full: true })}
      </div>`,
      onSave: async (fd) => {
        const next = { ...t, ...fd, tags: fd.tags.split(",").map((s) => s.trim()).filter(Boolean) };
        await save("table", next);
        state.current = null;
        route();
      },
    });
  }

  // ----- overview -----
  function renderOverview(el) {
    const { table: t } = state.current;
    const links = t.links || [];
    const decisions = t.decisions || [];
    const tasks = planner.tasks.filter((x) => (x.table || "") === t.id);
    const notes = planner.notes.filter((n) => (n.table || "") === t.id).sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
    const openTasks = tasks.filter((x) => !x.done).length;
    el.innerHTML = `
      <div class="two-col">
        <div>
          <div class="panel">
            <div class="panel-head"><h3>About</h3></div>
            <p class="prose">${esc(t.description || "No description yet.")}</p>
            ${(t.tags || []).length ? `<div class="tags" style="margin-top:16px">${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join("")}</div>` : ""}
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Tasks <span class="faint small">${openTasks} open</span></h3><a class="btn ghost sm" href="#/tasks">All tasks</a></div>
            <div class="task-list" id="tableTasks">${sortTasks(tasks).filter((x) => !x.done).map((x) => taskRow(x, { showTable: false })).join("") || `<p class="faint" style="padding:0 16px">Nothing open.</p>`}</div>
            <form class="add-row" id="addTask"><input class="input" name="text" placeholder="Add a task"><button class="btn">Add</button></form>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Notes <span class="faint small">${notes.length}</span></h3><button class="btn ghost sm" id="addNote">+ New note</button></div>
            <div class="list">${notes.map((n) => `<div class="list-row link-row"><span class="date">${esc(n.updated || n.created || "")}</span><span class="grow"><a href="#" data-opennote2="${esc(n.id)}">${esc(n.title)}</a></span></div>`).join("") || `<p class="faint">No notes for this table yet.</p>`}</div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Decision log</h3></div>
            <div class="list">${decisions.slice().reverse().map((d) => `
              <div class="list-row"><span class="date">${esc(d.date || "")}</span><span class="grow">${esc(d.text)}</span></div>`).join("") || `<p class="faint">No decisions logged yet.</p>`}
            </div>
            <form class="add-row" id="addDecision"><input class="input" name="text" placeholder="Log a decision"><button class="btn">Log</button></form>
          </div>
        </div>
        <div>
          <div class="panel">
            <div class="panel-head"><h3>Playfield</h3>${t.mockup && canOpen() ? `<button class="btn ghost sm" id="revealMock">Show file</button>` : ""}</div>
            ${t.mockup ? `<div class="mockup" id="mock"><img src="${fileUrl(t.mockup)}" alt="Playfield mockup"></div>`
              : `<div class="mockup mockup-empty">No mockup yet. Set an image path in Edit details. A layout editor comes with the Sim.</div>`}
            <div style="margin-top:16px">${statStrip(t.stats, t.version, true)}</div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Links</h3><button class="btn ghost sm" id="addLink">+ Add</button></div>
            <div class="list">${links.map((l, i) => `
              <div class="list-row link-row"><span class="link-kind">${l.url ? "WEB" : "FILE"}</span>
                <span class="grow">${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>` : `<a href="#" data-openpath="${esc(l.path)}">${esc(l.label)}</a>`}
                ${l.path ? `<div class="faint small mono">${esc(l.path)}</div>` : ""}</span>
                <span class="row-actions"><button class="btn ghost icon sm" data-dellink="${i}" aria-label="Remove">&#10005;</button></span></div>`).join("") || `<p class="faint">No links yet.</p>`}
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Details</h3></div>
            <dl class="kv">
              <dt>Game code</dt><dd class="mono small">${t.code_repo ? `<a href="https://github.com/${esc(t.code_repo)}" target="_blank" rel="noopener">${esc(t.code_repo)}</a>` : "Not linked"}</dd>
              <dt>Folder</dt><dd class="mono small">${esc(t.resources_folder || "Not set")}</dd>
              <dt>Data files</dt><dd class="mono small">${esc(state.current.folder)}/</dd>
              <dt>Build cost</dt><dd>${money(t.stats.total)}${t.stats.unpriced ? ` <span class="faint">(${t.stats.unpriced} parts unpriced)</span>` : ""}</dd>
              <dt>Still to buy</dt><dd>${money(t.stats.to_buy)}</dd>
            </dl>
          </div>
        </div>
      </div>`;

    const persist = () => save("table", t, true);
    el.querySelector("#mock")?.addEventListener("click", () => lightbox(fileUrl(t.mockup)));
    el.querySelector("#revealMock")?.addEventListener("click", () => openPath(t.mockup, true));
    const rerender = () => renderOverview(el);
    wireTaskRows(el.querySelector("#tableTasks"), rerender);
    el.querySelector("#addTask").addEventListener("submit", async (e) => {
      e.preventDefault(); const v = e.target.text.value.trim(); if (!v) return;
      planner.tasks.push({ id: newId("t"), text: v, table: t.id, done: false, priority: "normal", source: "manual", source_link: "", note_ids: [], created: today() });
      await saveTasks(); rerender();
    });
    el.querySelector("#addNote").addEventListener("click", () => noteModal(null, { table: t.id }, rerender));
    el.querySelectorAll("[data-opennote2]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); noteModal(a.dataset.opennote2, {}, rerender); }));
    el.querySelector("#addDecision").addEventListener("submit", async (e) => {
      e.preventDefault(); const v = e.target.text.value.trim(); if (!v) return;
      decisions.push({ date: today(), text: v }); t.decisions = decisions; await persist(); renderOverview(el);
    });
    el.querySelectorAll("[data-openpath]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); openPath(a.dataset.openpath); }));
    el.querySelectorAll("[data-dellink]").forEach((b) => b.addEventListener("click", async () => {
      links.splice(+b.dataset.dellink, 1); t.links = links; await persist(); renderOverview(el);
    }));
    el.querySelector("#addLink").addEventListener("click", () => modal({
      title: "Add link",
      body: `${field("Label", "label", "", { required: true })}${field("Web address or file path", "target", "", { placeholder: "https://... or a path inside PINBALL" })}`,
      onSave: async (fd) => {
        if (!fd.label.trim() || !fd.target.trim()) { toast("Label and address are both needed", true); return false; }
        const isUrl = /^https?:\/\//i.test(fd.target.trim());
        links.push(isUrl ? { label: fd.label.trim(), url: fd.target.trim() } : { label: fd.label.trim(), path: fd.target.trim() });
        t.links = links; await persist(); renderOverview(el);
      },
    }));
  }

  // ----- hardware -----
  function renderHardware(el) {
    const hw = state.current.hardware;
    hw.items = hw.items || [];
    const items = hw.items;
    const cats = ["All", ...new Set(items.map((i) => i.category || "Other"))];
    if (!cats.includes(state.hwFilter)) state.hwFilter = "All";
    const shown = items.map((it, i) => ({ it, i })).filter(({ it }) => state.hwFilter === "All" || (it.category || "Other") === state.hwFilter);
    const line = (it) => (it.unit_cost === null || it.unit_cost === "" || it.unit_cost === undefined) ? null : Number(it.unit_cost) * Number(it.qty || 1);
    const total = items.reduce((s, it) => s + (line(it) || 0), 0);
    const toBuy = items.filter((it) => it.status === "to buy").reduce((s, it) => s + (line(it) || 0), 0);
    const unpriced = items.filter((it) => line(it) === null).length;
    const shownTotal = shown.reduce((s, { it }) => s + (line(it) || 0), 0);
    const isCore = state.current.table.id === "core";

    el.innerHTML = `
      <div class="stat-row">
        ${[["Build cost", money(total)], ["Still to buy", money(toBuy)], ["Parts", items.length], ["Unpriced", unpriced]].map(([l, v]) => `
          <div class="dmd big" style="grid-template-columns:1fr"><div class="dmd-cell"><span class="dmd-val">${v}</span><span class="dmd-label">${l}</span></div></div>`).join("")}
      </div>
      <div class="toolbar">
        ${cats.map((c) => `<button class="chip ${c === state.hwFilter ? "active" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}
        <span style="flex:1"></span>
        <button class="btn primary sm" id="addPart">+ Add part</button>
      </div>
      <div class="table-wrap">
        <table class="data hw">
          <thead><tr>
            <th style="width:18%">Part</th><th style="width:112px">Category</th><th style="width:120px">Part no.</th><th style="width:104px">Vendor</th><th style="width:96px">Link</th>
            <th style="width:80px" class="num">Unit $</th><th style="width:56px" class="num">Qty</th><th style="width:80px" class="num">Total</th>
            <th style="width:96px">Status</th><th>Notes</th><th style="width:40px"></th>
          </tr></thead>
          <tbody>
            ${shown.map(({ it, i }) => `<tr data-row="${i}">
              <td class="hw-name" data-label="Part"><input class="cell" data-k="name" value="${esc(it.name)}" aria-label="Part name"></td>
              <td class="hw-cat" data-label="Category"><input class="cell" data-k="category" value="${esc(it.category)}" list="catList" aria-label="Category"></td>
              <td class="hw-pn" data-label="Part no."><input class="cell mono" data-k="part_no" value="${esc(it.part_no)}" aria-label="Part number"></td>
              <td class="hw-vendor" data-label="Vendor"><input class="cell" data-k="vendor" value="${esc(it.vendor)}" aria-label="Vendor"></td>
              <td class="hw-link" data-label="Link"><div class="url-cell"><input class="cell" data-k="url" value="${esc(it.url)}" placeholder="URL" aria-label="Product link">${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener" title="Open product page">&#8599;</a>` : ""}</div></td>
              <td class="hw-unit" data-label="Unit $"><input class="cell num" data-k="unit_cost" value="${it.unit_cost ?? ""}" inputmode="decimal" placeholder="--" aria-label="Unit cost"></td>
              <td class="hw-qty" data-label="Qty"><input class="cell num" data-k="qty" value="${it.qty ?? 1}" inputmode="numeric" aria-label="Quantity"></td>
              <td class="num hw-total" data-label="Total">${line(it) === null ? `<span class="faint">--</span>` : money(line(it))}</td>
              <td class="hw-status" data-label="Status"><select class="cell st-${slug(it.status).replace(/_/g, "-")}" data-k="status" aria-label="Status">${PART_STATUSES.map((s) => `<option ${s === it.status ? "selected" : ""}>${s}</option>`).join("")}</select></td>
              <td class="hw-notes" data-label="Notes"><input class="cell" data-k="notes" value="${esc(it.notes)}" aria-label="Notes"></td>
              <td class="hw-del"><button class="btn ghost icon sm" data-delpart="${i}" aria-label="Remove part">&#10005;</button></td>
            </tr>`).join("") || `<tr><td colspan="11" class="faint" style="padding:24px;text-align:center">No parts yet.</td></tr>`}
          </tbody>
          <tfoot><tr><td colspan="7">${state.hwFilter === "All" ? "Total" : esc(state.hwFilter) + " subtotal"}</td><td class="num">${money(shownTotal)}</td><td colspan="3"></td></tr></tfoot>
        </table>
      </div>
      <datalist id="catList">${cats.filter((c) => c !== "All").map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
      <p class="note">Edits save as you go into <span class="mono">${esc(state.current.folder)}/hardware.yaml</span>.${isCore ? "" : " Core system parts are tracked on the Core System page so they aren't counted twice."}</p>`;

    el.querySelectorAll("[data-cat]").forEach((b) => b.addEventListener("click", () => { state.hwFilter = b.dataset.cat; renderHardware(el); }));
    el.querySelectorAll("tr[data-row] .cell").forEach((inp) => inp.addEventListener("change", async () => {
      const it = items[+inp.closest("tr").dataset.row];
      const k = inp.dataset.k;
      let v = inp.value.trim();
      if (k === "unit_cost") v = v === "" ? null : Number(v.replace(/[$,]/g, ""));
      if (k === "qty") v = Math.max(0, parseInt(v, 10) || 0);
      if ((k === "unit_cost" || k === "qty") && Number.isNaN(v)) { toast("That needs to be a number", true); inp.value = it[k] ?? ""; return; }
      it[k] = v;
      await save("hardware", hw, true);
      toast("Saved");
      if (["unit_cost", "qty", "status", "category"].includes(k)) renderHardware(el);
    }));
    el.querySelectorAll("[data-delpart]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirmInline(b)) { b.innerHTML = "?"; setTimeout(() => (b.innerHTML = "&#10005;"), 3000); return; }
      items.splice(+b.dataset.delpart, 1); await save("hardware", hw); renderHardware(el);
    }));
    el.querySelector("#addPart").addEventListener("click", async () => {
      items.push({ name: "New part", category: state.hwFilter === "All" ? "" : state.hwFilter, vendor: "", url: "", unit_cost: null, qty: 1, status: "to buy", part_no: "", notes: "" });
      await save("hardware", hw, true); renderHardware(el);
      const rows = el.querySelectorAll("tr[data-row]");
      rows[rows.length - 1]?.querySelector("input")?.select();
    });
  }

  // ----- ruleset -----
  function renderRuleset(el) {
    const rules = state.current.rules;
    rules.modes = rules.modes || [];
    const modes = rules.modes;
    el.innerHTML = `
      <div class="toolbar">
        <span class="muted">${modes.length} modes and features. Click one to open it.</span>
        <span style="flex:1"></span>
        <button class="btn primary sm" id="addMode">+ Add mode</button>
      </div>
      ${MODE_TYPES.map(([type, label]) => {
        const list = modes.map((m, i) => ({ m, i })).filter(({ m }) => (m.type || "location") === type);
        if (!list.length) return "";
        return `<div class="mode-group"><div class="section-title"><h3>${label}</h3><span class="faint small">${list.length}</span></div>
          <div class="mode-grid">${list.map(({ m, i }) => `
            <button class="mode-card t-${esc(type)}" data-mode="${i}">
              <div class="meta"><span>${esc(m.location || "")}</span>${m.character ? `<span>&middot; ${esc(m.character)}</span>` : ""}<span class="prio">P${esc(m.priority ?? "")}</span></div>
              <h3>${esc(m.name)}</h3>
              <p>${esc(m.goal || "")}</p>
            </button>`).join("")}</div></div>`;
      }).join("")}
      ${modes.length ? "" : `<div class="empty"><h2>No modes yet</h2><p>Add your first mode, or ask Claude to draft a ruleset into rules.yaml.</p></div>`}
      <p class="note">Saved in <span class="mono">${esc(state.current.folder)}/rules.yaml</span>. Each mode keeps an MPF mode name so it can link to the real mode config in a later phase.</p>`;

    el.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => modeModal(+b.dataset.mode, el)));
    el.querySelector("#addMode").addEventListener("click", () => modeModal(-1, el));
  }

  function modeModal(index, el) {
    const rules = state.current.rules;
    const m = index >= 0 ? rules.modes[index] : { name: "", type: "location", priority: 200 };
    modal({
      title: index >= 0 ? m.name : "New mode",
      wide: true,
      body: `<div class="form-grid">
        ${field("Name", "name", m.name, { required: true })}
        ${field("Type", "type", m.type || "location", { options: MODE_TYPES.map(([k]) => k) })}
        ${field("Location / shot", "location", m.location)}
        ${field("Character", "character", m.character)}
        ${field("How to light it", "light", m.light)}
        ${field("How it starts", "start", m.start)}
        ${field("Goal and logic", "goal", m.goal, { type: "textarea", rows: 4, full: true })}
        ${field("Rewards", "rewards", m.rewards)}
        ${field("Priority", "priority", m.priority ?? 200, { type: "number" })}
        ${field("MPF mode name", "mpf_mode", m.mpf_mode || slug(m.name), { placeholder: "folder name under modes/" })}
        ${field("Notes", "notes", m.notes, { type: "textarea", rows: 3, full: true })}
      </div>`,
      onSave: async (fd) => {
        if (!fd.name.trim()) { toast("Name is required", true); return false; }
        const next = { ...m, ...fd, priority: Number(fd.priority) || 0, id: m.id || slug(fd.name), mpf_mode: fd.mpf_mode.trim() || slug(fd.name) };
        if (index >= 0) rules.modes[index] = next; else rules.modes.push(next);
        await save("rules", rules);
        renderTable(state.current.table.id, "ruleset");
      },
      onDelete: index >= 0 ? async () => {
        rules.modes.splice(index, 1); await save("rules", rules); renderTable(state.current.table.id, "ruleset");
      } : null,
    });
  }

  // ----- visuals -----
  async function renderVisuals(el) {
    const vis = state.current.visuals;
    vis.links = vis.links || [];
    el.innerHTML = `<div class="panel"><div class="panel-head"><h3>Pinned folders and files</h3><button class="btn ghost sm" id="addVis">+ Pin</button></div>
      <div class="list">${vis.links.map((l, i) => `<div class="list-row link-row"><span class="link-kind">${esc((l.type || "file").slice(0, 5).toUpperCase())}</span>
        <span class="grow">${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>` : `<a href="#" data-openpath="${esc(l.path)}">${esc(l.label)}</a><div class="faint small mono">${esc(l.path)}</div>`}</span>
        <span class="row-actions"><button class="btn ghost icon sm" data-delvis="${i}" aria-label="Unpin">&#10005;</button></span></div>`).join("") || `<p class="faint">Pin art folders, video folders, Godot scenes or anything else you reach for often.</p>`}</div></div>
      <div class="section-title"><h3>Everything in the table folder</h3><span class="faint small" id="assetCount">Scanning...</span></div>
      <div id="assetArea"></div>`;

    el.querySelectorAll("[data-openpath]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); openPath(a.dataset.openpath); }));
    el.querySelectorAll("[data-delvis]").forEach((b) => b.addEventListener("click", async () => { vis.links.splice(+b.dataset.delvis, 1); await save("visuals", vis); renderVisuals(el); }));
    el.querySelector("#addVis").addEventListener("click", () => modal({
      title: "Pin a folder or file",
      body: `${field("Label", "label", "", { required: true })}${field("Path inside PINBALL, or a web address", "target", "")}${field("Type", "type", "artwork", { options: ["artwork", "video", "audio", "font", "godot", "3d", "cad", "reference", "other"] })}`,
      onSave: async (fd) => {
        if (!fd.label.trim() || !fd.target.trim()) { toast("Label and path are both needed", true); return false; }
        const isUrl = /^https?:\/\//i.test(fd.target.trim());
        vis.links.push({ label: fd.label.trim(), [isUrl ? "url" : "path"]: fd.target.trim(), type: fd.type });
        await save("visuals", vis); renderVisuals(el);
      },
    }));

    if (!state.assets) state.assets = await api(`tables/${state.current.table.id}/assets`);
    drawAssets(el);
  }

  function drawAssets(el) {
    const { assets, capped, folders } = state.assets;
    const types = ["all", ...["image", "video", "audio", "3d", "cad", "doc", "font", "code"].filter((t) => assets.some((a) => a.type === t))];
    if (!types.includes(state.assetFilter)) state.assetFilter = "all";
    const shown = assets.filter((a) => state.assetFilter === "all" || a.type === state.assetFilter);
    el.querySelector("#assetCount").textContent = state.assets.local_files
      ? `${assets.length}${capped ? "+" : ""} ${assets.length === 1 ? "file" : "files"} in ${folders.join(", ") || "no folder set"}`
      : `${assets.length} ${assets.length === 1 ? "file" : "files"} stored with the table. Big local files show in the app on your Mac.`;
    el.querySelector("#assetArea").innerHTML = `
      <div class="toolbar">${types.map((t) => `<button class="chip ${t === state.assetFilter ? "active" : ""}" data-atype="${t}">${t === "all" ? "All" : t.toUpperCase()} <span class="faint">${t === "all" ? assets.length : assets.filter((a) => a.type === t).length}</span></button>`).join("")}</div>
      <div class="asset-grid">${shown.slice(0, 240).map((a) => `
        <button class="asset" data-asset="${esc(a.path)}" title="${esc(a.path)}">
          <div class="asset-thumb">${a.type === "image" && !/\.(heic|tif|tiff)$/i.test(a.name) ? `<img src="${fileUrl(a.path)}" alt="" loading="lazy">` : `<span class="ext">${esc(a.name.split(".").pop())}</span>`}</div>
          <div class="asset-info"><div class="asset-name">${esc(a.name)}</div><div class="asset-folder">${esc(a.folder)} &middot; ${fmtSize(a.size)}</div></div>
        </button>`).join("") || `<p class="faint">No files found. Set the resources folder in Edit details.</p>`}</div>
      ${shown.length > 240 ? `<p class="note">Showing the first 240. Filter by type to narrow it down.</p>` : ""}`;
    el.querySelectorAll("[data-atype]").forEach((b) => b.addEventListener("click", () => { state.assetFilter = b.dataset.atype; drawAssets(el); }));
    el.querySelectorAll("[data-asset]").forEach((b) => b.addEventListener("click", () => {
      const a = assets.find((x) => x.path === b.dataset.asset);
      if (canOpen() && a && a.source === "local") openPath(a.path, true); else openFile(fileUrl(b.dataset.asset));
    }));
  }

  // ----- sim (placeholder) -----
  function renderSim(el) {
    const t = state.current.table;
    el.innerHTML = `<div class="empty">
      ${t.mockup ? `<img class="sim-preview" src="${fileUrl(t.mockup)}" alt="">` : ""}
      <h2>Sim is coming in phase 4</h2>
      <p>This tab will connect to MPF running in virtual mode over BCP, so you can test rules without the cabinet:</p>
      <ul>
        <li>Click switches on the playfield layout and watch lights respond</li>
        <li>Start and stop modes, post any event, see active modes by priority</li>
        <li>Live event log plus player and machine variables</li>
        <li>Saved scenarios you can replay, and later export as MPF tests</li>
      </ul>
    </div>`;
  }

  // ---------- resources ----------
  async function renderResources() {
    const data = await api("resources");
    data.resources = data.resources || [];
    const all = data.resources;
    const cats = ["All", ...new Set([...RES_CATEGORIES.filter((c) => all.some((r) => r.category === c)), ...all.map((r) => r.category).filter(Boolean)])];
    const q = state.resQuery.toLowerCase();
    const shown = all.map((r, i) => ({ r, i })).filter(({ r }) =>
      (state.resCat === "All" || r.category === state.resCat) &&
      (!q || [r.title, r.notes, r.url, ...(r.tags || [])].join(" ").toLowerCase().includes(q)));

    $view.innerHTML = `
      <div class="page-head">
        <div><div class="eyebrow">Library</div><h1>Resources</h1>
          <p class="tagline">Docs, guides, vendors and anything else worth keeping, for you and for Claude.</p></div>
        <div class="head-actions"><button class="btn primary" id="addRes">+ Add resource</button></div>
      </div>
      <div class="toolbar">
        <input class="input" id="resSearch" placeholder="Search resources" value="${esc(state.resQuery)}" aria-label="Search resources">
        ${cats.map((c) => `<button class="chip ${c === state.resCat ? "active" : ""}" data-rcat="${esc(c)}">${esc(c)}</button>`).join("")}
      </div>
      <div class="res-grid">${shown.map(({ r, i }) => `
        <div class="res-card">
          <span class="host">${esc(host(r.url))}</span>
          <h3><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a></h3>
          ${r.notes ? `<p class="muted">${esc(r.notes)}</p>` : ""}
          <div class="foot"><span class="pill">${esc(r.category || "General")}</span>
            <div class="tags">${(r.tags || []).map((g) => `<span class="tag">${esc(g)}</span>`).join("")}</div>
            <span style="flex:1"></span><button class="btn ghost sm" data-editres="${i}">Edit</button></div>
        </div>`).join("") || `<p class="faint">No matches.</p>`}</div>
      <p class="note">Stored in <span class="mono">resources/resources.yaml</span>, so Claude can add to it too.</p>`;

    const search = document.getElementById("resSearch");
    search.addEventListener("input", () => {
      state.resQuery = search.value;
      const pos = search.selectionStart;
      renderResources().then(() => { const s = document.getElementById("resSearch"); s.focus(); s.setSelectionRange(pos, pos); });
    });
    document.querySelectorAll("[data-rcat]").forEach((b) => b.addEventListener("click", () => { state.resCat = b.dataset.rcat; renderResources(); }));
    const saveRes = async () => { await api("resources", { method: "PUT", body: { data } }); toast("Saved"); };
    const resModal = (i) => {
      const r = i >= 0 ? all[i] : { category: "Code", tags: [] };
      modal({
        title: i >= 0 ? "Edit resource" : "Add resource",
        body: `<div class="form-grid">
          ${field("Title", "title", r.title, { required: true, full: true })}
          ${field("Web address", "url", r.url, { full: true, placeholder: "https://" })}
          ${field("Category", "category", r.category || "Code", { options: [...new Set([...RES_CATEGORIES, r.category].filter(Boolean))] })}
          ${field("Tags", "tags", (r.tags || []).join(", "), { placeholder: "Comma separated" })}
          ${field("Notes", "notes", r.notes, { type: "textarea", rows: 3, full: true })}
        </div>`,
        onSave: async (fd) => {
          if (!fd.title.trim()) { toast("Title is required", true); return false; }
          const next = { title: fd.title.trim(), url: fd.url.trim(), category: fd.category, tags: fd.tags.split(",").map((s) => s.trim()).filter(Boolean), notes: fd.notes.trim() };
          if (i >= 0) all[i] = next; else all.push(next);
          await saveRes(); renderResources();
        },
        onDelete: i >= 0 ? async () => { all.splice(i, 1); await saveRes(); renderResources(); } : null,
      });
    };
    document.getElementById("addRes").onclick = () => resModal(-1);
    document.querySelectorAll("[data-editres]").forEach((b) => b.addEventListener("click", () => resModal(+b.dataset.editres)));
  }

  // ---------- planner: tasks and notes ----------
  const PRIORITIES = ["high", "normal", "low"];
  const newId = (p) => p + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const planner = { tasks: [], notes: [], tables: [] };

  async function loadPlanner() {
    const [t, n, tb] = await Promise.all([api("store/tasks"), api("store/notes"), api("tables")]);
    planner.tasks = t.tasks || [];
    planner.notes = n.notes || [];
    planner.tables = [...(tb.core ? [{ id: "core", name: "Core System" }] : []), ...tb.tables.map((x) => ({ id: x.id, name: x.name }))];
    updateTaskBadge();
  }
  const saveTasks = async (quiet = true) => { await api("store/tasks", { method: "PUT", body: { data: { tasks: planner.tasks } } }); updateTaskBadge(); if (!quiet) toast("Saved"); };
  const saveNotes = async (quiet = true) => { await api("store/notes", { method: "PUT", body: { data: { notes: planner.notes } } }); if (!quiet) toast("Saved"); };
  const tableName = (id) => id ? (planner.tables.find((t) => t.id === id)?.name || id) : "General";
  const tableOptions = (sel, withAll = false) =>
    (withAll ? `<option value="*" ${sel === "*" ? "selected" : ""}>All tables</option>` : "") +
    `<option value="" ${sel === "" ? "selected" : ""}>General</option>` +
    planner.tables.map((t) => `<option value="${esc(t.id)}" ${t.id === sel ? "selected" : ""}>${esc(t.name)}</option>`).join("");
  const noteById = (id) => planner.notes.find((n) => n.id === id);
  const tasksForNote = (id) => planner.tasks.filter((t) => (t.note_ids || []).includes(id));
  function updateTaskBadge() {
    const n = planner.tasks.filter((t) => !t.done).length;
    const el = document.getElementById("taskCount");
    if (el) el.textContent = n || "";
  }
  function sortTasks(list) {
    const pr = { high: 0, normal: 1, low: 2 };
    return list.slice().sort((a, b) => (a.done - b.done) || ((pr[a.priority] ?? 1) - (pr[b.priority] ?? 1)) || String(b.created || "").localeCompare(String(a.created || "")));
  }

  function taskRow(t, { showTable = true } = {}) {
    const notes = (t.note_ids || []).map(noteById).filter(Boolean);
    return `<div class="task-row">
      <span class="pri ${esc(t.priority || "normal")}" title="${esc(t.priority || "normal")} priority"></span>
      <input type="checkbox" class="check" data-tdone="${esc(t.id)}" ${t.done ? "checked" : ""} aria-label="Done">
      <div class="task-main" data-tedit="${esc(t.id)}">
        <span class="task-text ${t.done ? "done-text" : ""}">${esc(t.text)}</span>
        <div class="task-meta">
          ${showTable ? `<span class="pill">${esc(tableName(t.table))}</span>` : ""}
          ${t.source === "claude" ? `<span class="pill src-claude">&#10022; Claude</span>` : ""}
          ${notes.map((n) => `<span class="pill link" data-opennote="${esc(n.id)}">&#9998; ${esc(n.title)}</span>`).join("")}
        </div>
      </div>
    </div>`;
  }

  function wireTaskRows(root, rerender) {
    root.querySelectorAll("[data-tdone]").forEach((cb) => cb.addEventListener("change", async () => {
      const t = planner.tasks.find((x) => x.id === cb.dataset.tdone);
      t.done = cb.checked; t.done_at = cb.checked ? today() : undefined;
      if (!cb.checked) delete t.done_at;
      await saveTasks(); rerender();
    }));
    root.querySelectorAll("[data-opennote]").forEach((p) => p.addEventListener("click", (e) => { e.stopPropagation(); noteModal(p.dataset.opennote, {}, rerender); }));
    root.querySelectorAll("[data-tedit]").forEach((d) => d.addEventListener("click", () => taskModal(d.dataset.tedit, {}, rerender)));
  }

  function taskModal(id, defaults, after) {
    const t = id ? planner.tasks.find((x) => x.id === id) : { text: "", table: "", priority: "normal", source: "manual", note_ids: [], ...defaults };
    const linked = new Set(t.note_ids || []);
    modal({
      title: id ? "Edit task" : "New task",
      wide: true,
      body: `<div class="form-grid">
        ${field("Task", "text", t.text, { required: true, full: true })}
        ${field("Details", "details", t.details, { type: "textarea", rows: 3, full: true })}
        <div class="field"><label for="f_table">Table</label><select class="input" id="f_table" name="table">${tableOptions(t.table || "")}</select></div>
        ${field("Priority", "priority", t.priority || "normal", { options: PRIORITIES })}
        ${field("Source", "source", t.source || "manual", { options: ["manual", "claude"] })}
        ${field("Source link (chat, doc, thread)", "source_link", t.source_link, { placeholder: "https://claude.ai/..." })}
        <div class="field full"><label>Linked notes</label><div class="linked-box">
          ${planner.notes.map((n) => `<label class="linked-item"><input type="checkbox" class="check" name="note_${esc(n.id)}" ${linked.has(n.id) ? "checked" : ""}><span>${esc(n.title)} <span class="faint small">${esc(tableName(n.table))}</span></span></label>`).join("") || `<span class="faint">No notes yet.</span>`}
        </div></div>
      </div>`,
      onSave: async (fd) => {
        if (!fd.text.trim()) { toast("Task needs some text", true); return false; }
        const note_ids = planner.notes.filter((n) => fd["note_" + n.id] === "on").map((n) => n.id);
        const next = { ...t, text: fd.text.trim(), details: fd.details.trim(), table: fd.table, priority: fd.priority, source: fd.source, source_link: fd.source_link.trim(), note_ids };
        if (!next.details) delete next.details;
        if (id) Object.assign(t, next);
        else planner.tasks.push({ id: newId("t"), done: false, created: today(), ...next });
        await saveTasks(false); after && after();
      },
      onDelete: id ? async () => { planner.tasks = planner.tasks.filter((x) => x.id !== id); await saveTasks(false); after && after(); } : null,
    });
  }

  function noteModal(id, defaults, after) {
    const isNew = !id;
    const n = id ? noteById(id) : { id: newId("n"), title: "", body: "", table: "", tags: [], ...defaults };
    const drawLinked = () => {
      const box = document.getElementById("noteTasks");
      if (!box) return;
      const linked = tasksForNote(n.id);
      const others = planner.tasks.filter((t) => !(t.note_ids || []).includes(n.id) && !t.done);
      box.innerHTML = `<div class="linked-box">${linked.map((t) => `<div class="linked-item"><span class="grow ${t.done ? "done-text" : ""}">${esc(t.text)}</span><button type="button" class="btn ghost sm" data-unlink="${esc(t.id)}">Unlink</button></div>`).join("") || `<span class="faint">No tasks linked yet.</span>`}</div>
        <div class="linked-actions" style="margin-top:8px">
          <button type="button" class="btn sm" id="taskFromNote">+ Task from note</button>
          <select class="input" id="linkTaskSel"><option value="">Link an existing task...</option>${others.map((t) => `<option value="${esc(t.id)}">${esc(tableName(t.table))}: ${esc(t.text)}</option>`).join("")}</select>
        </div>
        <p class="faint small" style="margin-top:8px">Tip: select a line in the note first and "Task from note" uses it as the task text.</p>`;
      box.querySelectorAll("[data-unlink]").forEach((b) => b.addEventListener("click", async () => {
        const t = planner.tasks.find((x) => x.id === b.dataset.unlink);
        t.note_ids = (t.note_ids || []).filter((x) => x !== n.id); await saveTasks(); drawLinked();
      }));
      box.querySelector("#linkTaskSel").addEventListener("change", async (e) => {
        const t = planner.tasks.find((x) => x.id === e.target.value); if (!t) return;
        await ensureNoteSaved();
        t.note_ids = [...(t.note_ids || []), n.id]; await saveTasks(); toast("Task linked"); drawLinked();
      });
      box.querySelector("#taskFromNote").addEventListener("click", async () => {
        const ta = document.getElementById("f_body");
        const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim().replace(/^[-*]\s*/, "");
        const form = document.getElementById("modalForm");
        const title = form.title.value.trim();
        const text = (sel || title || "Follow up on note").split("\n")[0].slice(0, 200);
        await ensureNoteSaved();
        planner.tasks.push({ id: newId("t"), text, table: form.table.value, done: false, priority: "normal", source: "manual", source_link: "", note_ids: [n.id], created: today() });
        await saveTasks(); toast("Task created"); drawLinked();
      });
    };
    // Linking needs the note to exist on disk first.
    const ensureNoteSaved = async () => {
      const form = document.getElementById("modalForm");
      const fd = Object.fromEntries(new FormData(form).entries());
      applyNote(fd);
      if (!planner.notes.includes(n)) planner.notes.push(n);
      await saveNotes();
    };
    const applyNote = (fd) => {
      n.title = (fd.title || "").trim() || "Untitled note";
      n.body = fd.body || "";
      n.table = fd.table || "";
      n.tags = (fd.tags || "").split(",").map((s) => s.trim()).filter(Boolean);
      n.created = n.created || today();
      n.updated = today();
    };
    modal({
      title: isNew ? "New note" : n.title,
      wide: true,
      body: `<div class="form-grid">
        ${field("Title", "title", n.title, { required: true, full: true })}
        <div class="field"><label for="f_table">Table</label><select class="input" id="f_table" name="table">${tableOptions(n.table || "")}</select></div>
        ${field("Tags", "tags", (n.tags || []).join(", "), { placeholder: "Comma separated" })}
        ${field("Note", "body", n.body, { type: "textarea", rows: 12, full: true, placeholder: "Ideas, findings, sketches of rules... Markdown is fine." })}
        <div class="field full"><label>Linked tasks</label><div id="noteTasks"></div></div>
      </div>`,
      onSave: async (fd) => {
        applyNote(fd);
        if (!planner.notes.includes(n)) planner.notes.push(n);
        await saveNotes(false); after && after();
      },
      onDelete: isNew ? null : async () => {
        planner.notes = planner.notes.filter((x) => x.id !== n.id);
        planner.tasks.forEach((t) => { if ((t.note_ids || []).includes(n.id)) t.note_ids = t.note_ids.filter((x) => x !== n.id); });
        await saveNotes(false); await saveTasks(); after && after();
      },
    });
    drawLinked();
  }

  // ----- tasks page -----
  state.taskStatus = "open"; state.taskTable = "*"; state.taskSource = "all";
  async function renderTasks() {
    await loadPlanner();
    const list = sortTasks(planner.tasks.filter((t) =>
      (state.taskStatus === "all" || (state.taskStatus === "open" ? !t.done : t.done)) &&
      (state.taskTable === "*" || (t.table || "") === state.taskTable) &&
      (state.taskSource === "all" || (t.source || "manual") === state.taskSource)));
    const open = planner.tasks.filter((t) => !t.done).length;
    $view.innerHTML = `
      <div class="page-head">
        <div><div class="eyebrow">Planner</div><h1>Tasks</h1>
          <p class="tagline">${open} open across every table. Add them here, from a note, or let Claude add them from a chat.</p></div>
      </div>
      <form class="add-task" id="quickTask">
        <input class="input" name="text" placeholder="Add a task and press Enter" aria-label="New task">
        <select class="input" name="table" aria-label="Table">${tableOptions(state.taskTable === "*" ? "" : state.taskTable)}</select>
        <button class="btn primary">Add</button>
      </form>
      <div class="toolbar">
        ${[["open", "Open"], ["done", "Done"], ["all", "All"]].map(([k, l]) => `<button class="chip ${state.taskStatus === k ? "active" : ""}" data-tstatus="${k}">${l}</button>`).join("")}
        <span style="width:16px"></span>
        ${[["all", "Any source"], ["manual", "Manual"], ["claude", "From Claude"]].map(([k, l]) => `<button class="chip ${state.taskSource === k ? "active" : ""}" data-tsource="${k}">${l}</button>`).join("")}
        <span style="flex:1"></span>
        <select class="input" id="taskTableFilter" aria-label="Filter by table">${tableOptions(state.taskTable, true)}</select>
      </div>
      <div class="task-list" id="taskListAll">${list.map((t) => taskRow(t)).join("") || `<p class="faint" style="padding:24px;text-align:center">Nothing here.</p>`}</div>
      <p class="note">Stored in <span class="mono">planner/tasks.yaml</span>. Claude can add tasks there with <span class="mono">source: claude</span> and a link back to the chat.</p>`;
    const rerender = () => renderTasks();
    wireTaskRows($view, rerender);
    document.querySelectorAll("[data-tstatus]").forEach((b) => b.addEventListener("click", () => { state.taskStatus = b.dataset.tstatus; rerender(); }));
    document.querySelectorAll("[data-tsource]").forEach((b) => b.addEventListener("click", () => { state.taskSource = b.dataset.tsource; rerender(); }));
    document.getElementById("taskTableFilter").addEventListener("change", (e) => { state.taskTable = e.target.value; rerender(); });
    document.getElementById("quickTask").addEventListener("submit", async (e) => {
      e.preventDefault(); const text = e.target.text.value.trim(); if (!text) return;
      planner.tasks.push({ id: newId("t"), text, table: e.target.table.value, done: false, priority: "normal", source: "manual", source_link: "", note_ids: [], created: today() });
      await saveTasks(false); rerender();
      setTimeout(() => document.querySelector("#quickTask input")?.focus(), 0);
    });
  }

  // ----- notes page -----
  state.noteQuery = ""; state.noteTable = "*";
  async function renderNotes() {
    await loadPlanner();
    const q = state.noteQuery.toLowerCase();
    const list = planner.notes.filter((n) =>
      (state.noteTable === "*" || (n.table || "") === state.noteTable) &&
      (!q || [n.title, n.body, ...(n.tags || [])].join(" ").toLowerCase().includes(q)))
      .sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
    $view.innerHTML = `
      <div class="page-head">
        <div><div class="eyebrow">Planner</div><h1>Notes</h1>
          <p class="tagline">Ideas, findings and loose thoughts. Turn any note into tasks, or link it to ones you already have.</p></div>
        <div class="head-actions"><button class="btn primary" id="newNote">+ New note</button></div>
      </div>
      <div class="toolbar">
        <input class="input" id="noteSearch" placeholder="Search notes" value="${esc(state.noteQuery)}" aria-label="Search notes">
        <span style="flex:1"></span>
        <select class="input" id="noteTableFilter" aria-label="Filter by table">${tableOptions(state.noteTable, true)}</select>
      </div>
      <div class="note-grid">${list.map((n) => {
        const tc = tasksForNote(n.id); const open = tc.filter((t) => !t.done).length;
        return `<button class="note-card" data-note="${esc(n.id)}">
          <span class="faint small mono">${esc(n.updated || n.created || "")}</span>
          <h3>${esc(n.title)}</h3>
          <p>${esc(n.body || "")}</p>
          <div class="foot"><span class="pill">${esc(tableName(n.table))}</span>${tc.length ? `<span class="pill">&#10003; ${open}/${tc.length} tasks open</span>` : ""}${(n.tags || []).map((g) => `<span class="tag">${esc(g)}</span>`).join("")}</div>
        </button>`;
      }).join("") || `<p class="faint">No notes yet.</p>`}</div>
      <p class="note">Stored in <span class="mono">planner/notes.yaml</span>.</p>`;
    const rerender = () => renderNotes();
    document.getElementById("newNote").onclick = () => noteModal(null, { table: state.noteTable === "*" ? "" : state.noteTable }, rerender);
    document.querySelectorAll("[data-note]").forEach((b) => b.addEventListener("click", () => noteModal(b.dataset.note, {}, rerender)));
    document.getElementById("noteTableFilter").addEventListener("change", (e) => { state.noteTable = e.target.value; rerender(); });
    const s = document.getElementById("noteSearch");
    s.addEventListener("input", () => { state.noteQuery = s.value; const pos = s.selectionStart; renderNotes().then(() => { const x = document.getElementById("noteSearch"); x.focus(); x.setSelectionRange(pos, pos); }); });
  }

  // ---------- boot ----------
  // Served by server.py (Mac or Cloud Run) or as a static page (GitHub Pages)?
  async function detectMode() {
    try {
      const r = await fetch("api/info", { cache: "no-store" });
      if (r.ok && (r.headers.get("content-type") || "").includes("json")) return false;
    } catch { /* no server */ }
    return !!window.TM_GH;
  }
  // Swap #gh: image placeholders whenever new content lands in the page.
  new MutationObserver((muts) => { if (state.gh) muts.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && resolveGhImages(n))); })
    .observe(document.body, { childList: true, subtree: true });

  (async () => {
    state.gh = await detectMode();
    if (state.gh) {
      const out = document.getElementById("signOut");
      if (out) { out.hidden = false; out.onclick = () => window.TM_GH.signOut(); }
      if (!window.TM_GH.hasToken()) {
        window.TM_GH.signInScreen(() => location.reload());
        return;
      }
    }
    boot();
  })();

  function boot() {
  window.addEventListener("hashchange", route);
  api("info").then((info) => {
    state.info = info;
    document.getElementById("rootPath").textContent = (String(info.backend).startsWith("github") ? "Synced to " : "") + info.root + (info.user ? `\n${info.user}` : "");
  }).catch(() => {}).finally(() => { loadPlanner().catch(() => {}); route(); });
  }
})();
