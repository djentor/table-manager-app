/* Browser-only storage: talks to a private GitHub data repo directly, so the app can be
   hosted as a static page (GitHub Pages). Mirrors the endpoints of manager/server.py.
   Used when the page isn't served by server.py (detected by a missing /api/info). */
(() => {
  "use strict";
  const API = "https://api.github.com";
  const LS = { token: "tm.github.token", repo: "tm.github.repo", branch: "tm.github.branch" };
  const DEFAULT_REPO = "djentor/pinball-table-manager";
  const SECTIONS = new Set(["table", "hardware", "rules", "visuals", "sim"]);
  const DEFAULTS = { table: {}, hardware: { items: [] }, rules: { modes: [] }, visuals: { links: [] }, sim: { settings: {}, components: [], logic: {} } };
  const STORES = { notes: "planner/notes.yaml", tasks: "planner/tasks.yaml" };
  const RESOURCES = "resources/resources.yaml";
  const ASSET_TYPES = {
    image: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
    video: ["mp4", "mov", "webm", "m4v"],
    audio: ["wav", "mp3", "ogg", "flac", "m4a"],
    "3d": ["stl", "3mf", "step", "stp", "obj", "f3d", "blend", "glb", "gltf"],
    cad: ["dxf", "svg", "ai", "eps"],
    doc: ["md", "pdf", "txt"],
    font: ["ttf", "otf", "woff", "woff2"],
  };

  const cfg = () => ({
    token: localStorage.getItem(LS.token) || "",
    repo: localStorage.getItem(LS.repo) || DEFAULT_REPO,
    branch: localStorage.getItem(LS.branch) || "main",
  });

  class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

  async function gh(method, url, body) {
    const { token } = cfg();
    const res = await fetch(API + url, {
      method,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = res.status === 401 ? "GitHub didn't accept the token. Sign in again."
        : res.status === 404 ? "Can't see the data repo. Check the repo name and that the token can read it."
        : res.status === 403 ? (data.message || "GitHub refused the request")
        : data.message || res.statusText;
      throw new HttpError(res.status, msg);
    }
    return data;
  }

  // ---------- repo cache ----------
  let tree = null, treeAt = 0;
  const blobs = new Map();
  const utf8 = new TextDecoder();

  async function getTree(fresh = false) {
    if (!fresh && tree && Date.now() - treeAt < 20000) return tree;
    const { repo, branch } = cfg();
    const t = await gh("GET", `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    tree = new Map(t.tree.map((e) => [e.path, e]));
    treeAt = Date.now();
    return tree;
  }

  const b64ToBytes = (b64) => Uint8Array.from(atob(b64.replace(/\n/g, "")), (c) => c.charCodeAt(0));
  function bytesToB64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function readBytes(path) {
    const e = (await getTree()).get(path);
    if (!e || e.type !== "blob") return null;
    if (!blobs.has(e.sha)) {
      const { repo } = cfg();
      const b = await gh("GET", `/repos/${repo}/git/blobs/${e.sha}`);
      blobs.set(e.sha, b64ToBytes(b.content));
    }
    return blobs.get(e.sha);
  }
  const readText = async (path) => { const b = await readBytes(path); return b ? utf8.decode(b) : null; };

  async function writeText(path, text, message) {
    const { repo, branch } = cfg();
    const bytes = new TextEncoder().encode(text);
    for (let attempt = 0; attempt < 2; attempt++) {
      const e = (await getTree(attempt > 0)).get(path);
      const body = { message: message || `Update ${path}`, content: bytesToB64(bytes), branch };
      if (e) body.sha = e.sha;
      try {
        const r = await gh("PUT", `/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, body);
        blobs.set(r.content.sha, bytes);
        tree.set(path, { path, sha: r.content.sha, size: bytes.length, type: "blob" });
        const parts = path.split("/");
        for (let i = 1; i < parts.length; i++) {
          const d = parts.slice(0, i).join("/");
          if (!tree.has(d)) tree.set(d, { path: d, type: "tree", sha: "" });
        }
        return;
      } catch (err) {
        if ((err.status === 409 || err.status === 422) && attempt === 0) continue; // changed elsewhere, refresh and retry
        throw err;
      }
    }
  }

  const clone = (o) => JSON.parse(JSON.stringify(o));
  async function readYaml(path, def) {
    const text = await readText(path);
    if (text == null) return clone(def);
    const d = jsyaml.load(text);
    return d == null ? clone(def) : d;
  }
  const writeYaml = (path, data, msg) => writeText(path, jsyaml.dump(data, { lineWidth: 100, noRefs: true, sortKeys: false }), msg);

  // ---------- domain logic (same as server.py) ----------
  const tableDir = (id) => {
    if (id === "core") return "core";
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id || "")) throw new HttpError(400, "bad table id");
    return `tables/${id}`;
  };
  const slugify = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "table";

  function hardwareStats(hw) {
    const items = hw.items || [];
    let total = 0, toBuy = 0, unpriced = 0;
    for (const it of items) {
      const cost = it.unit_cost, qty = it.qty || 1;
      if (cost === null || cost === undefined || cost === "" || isNaN(Number(cost))) { unpriced++; continue; }
      const line = Number(cost) * Number(qty);
      total += line;
      if ((it.status || "") === "to buy") toBuy += line;
    }
    return { parts: items.length, total: Math.round(total * 100) / 100, to_buy: Math.round(toBuy * 100) / 100, unpriced };
  }

  async function loadTable(id, full = false, tasks = null) {
    const d = tableDir(id);
    const text = await readText(`${d}/table.yaml`);
    if (text == null) return null;
    const t = jsyaml.load(text) || {};
    t.id = id;
    const [hw, rules] = await Promise.all([readYaml(`${d}/hardware.yaml`, DEFAULTS.hardware), readYaml(`${d}/rules.yaml`, DEFAULTS.rules)]);
    if (!tasks) tasks = (await readYaml(STORES.tasks, { tasks: [] })).tasks || [];
    t.stats = { ...hardwareStats(hw), modes: (rules.modes || []).length, open_tasks: tasks.filter((x) => x.table === id && !x.done).length };
    if (!full) return t;
    const [visuals, sim] = await Promise.all([readYaml(`${d}/visuals.yaml`, DEFAULTS.visuals), readYaml(`${d}/sim.yaml`, DEFAULTS.sim)]);
    return { table: t, hardware: hw, rules, visuals, sim, folder: d };
  }

  async function listTables() {
    const tr = await getTree();
    const tasks = (await readYaml(STORES.tasks, { tasks: [] })).tasks || [];
    const ids = [...tr.values()].filter((e) => e.type === "tree" && /^tables\/[a-z0-9][a-z0-9-]*$/.test(e.path)).map((e) => e.path.slice(7)).sort();
    const tables = (await Promise.all(ids.map((id) => loadTable(id, false, tasks)))).filter(Boolean);
    return { tables, core: await loadTable("core", false, tasks) };
  }

  async function assets(folder) {
    const tr = await getTree();
    const out = [];
    for (const e of [...tr.values()].sort((a, b) => a.path.localeCompare(b.path))) {
      if (e.type !== "blob" || !e.path.startsWith(folder + "/") || e.path.endsWith(".yaml")) continue;
      const ext = e.path.split(".").pop().toLowerCase();
      const type = Object.keys(ASSET_TYPES).find((k) => ASSET_TYPES[k].includes(ext));
      if (!type) continue;
      const i = e.path.lastIndexOf("/");
      out.push({ path: e.path, name: e.path.slice(i + 1), type, size: e.size || 0, folder: e.path.slice(0, i), source: "repo" });
    }
    return out;
  }

  // ---------- endpoint router ----------
  async function handle(method, path, body) {
    const p = path.split("?")[0].split("/").filter(Boolean).map(decodeURIComponent);
    if (method === "GET") {
      if (p[0] === "info") {
        const { repo } = cfg();
        return { root: `github.com/${repo}`, backend: "github-browser", local_files: false, can_open: false, user: localStorage.getItem("tm.github.login") || "" };
      }
      if (p[0] === "tables" && p.length === 1) return listTables();
      if (p[0] === "tables" && p.length === 2) {
        const d = await loadTable(p[1], true);
        if (!d) throw new HttpError(404, "table not found");
        return d;
      }
      if (p[0] === "tables" && p[2] === "assets") {
        const d = await loadTable(p[1], true);
        if (!d) throw new HttpError(404, "table not found");
        const t = d.table;
        return { assets: await assets(d.folder), capped: false, folders: [t.resources_folder, ...(t.extra_folders || [])].filter(Boolean), local_files: false };
      }
      if (p[0] === "resources") return readYaml(RESOURCES, { resources: [] });
      if (p[0] === "store" && STORES[p[1]]) return readYaml(STORES[p[1]], { [p[1]]: [] });
    }
    if (method === "PUT") {
      const data = body && body.data;
      if (!data || typeof data !== "object") throw new HttpError(400, "data must be an object");
      if (p[0] === "tables" && p.length === 3 && SECTIONS.has(p[2])) {
        const d = tableDir(p[1]);
        if ((await readText(`${d}/table.yaml`)) == null) throw new HttpError(404, "table not found");
        const copy = clone(data);
        if (p[2] === "table") { delete copy.id; delete copy.stats; }
        await writeYaml(`${d}/${p[2]}.yaml`, copy, `${p[1]}: update ${p[2]}`);
        return { ok: true };
      }
      if (p[0] === "resources") { await writeYaml(RESOURCES, data, "Update resources"); return { ok: true }; }
      if (p[0] === "store" && STORES[p[1]]) {
        if (!Array.isArray(data[p[1]])) throw new HttpError(400, `data.${p[1]} must be a list`);
        await writeYaml(STORES[p[1]], data, `Update ${p[1]}`);
        return { ok: true };
      }
    }
    if (method === "POST") {
      if (p[0] === "tables") {
        const name = (body.name || "").trim();
        if (!name) throw new HttpError(400, "name required");
        const tr = await getTree(true);
        const base = slugify(name);
        let slug = base, n = 2;
        while (slug === "core" || tr.has(`tables/${slug}`)) slug = `${base}-${n++}`;
        const d = `tables/${slug}`;
        await writeYaml(`${d}/table.yaml`, {
          name, tagline: body.tagline || "", description: body.description || "", tags: body.tags || [],
          version: "0.1.0", status: "Concept", resources_folder: "", code_repo: "", mockup: "", links: [], decisions: [],
        }, `New table: ${name}`);
        for (const sec of ["hardware", "rules", "visuals"]) await writeYaml(`${d}/${sec}.yaml`, DEFAULTS[sec], `${slug}: start ${sec}`);
        return { ok: true, id: slug };
      }
      if (p[0] === "open") throw new HttpError(501, "Opening files only works in the app on your Mac");
    }
    throw new HttpError(404, "unknown endpoint");
  }

  // Images in a private repo need the token, so they're loaded as blobs.
  const urlCache = new Map();
  async function fileObjectUrl(path) {
    if (urlCache.has(path)) return urlCache.get(path);
    const bytes = await readBytes(path);
    if (!bytes) throw new Error("not found");
    const ext = path.split(".").pop().toLowerCase();
    const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", pdf: "application/pdf", mp4: "video/mp4" }[ext] || "application/octet-stream";
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    urlCache.set(path, url);
    return url;
  }

  // ---------- sign-in screen ----------
  function signInScreen(onDone, error = "") {
    const c = cfg();
    document.getElementById("view").innerHTML = `
      <div class="signin">
        <div class="eyebrow">Table Manager</div>
        <h1>Connect your data</h1>
        <p class="tagline">This page keeps nothing itself. It reads and saves your tables in your private GitHub repo, using a token that stays in this browser.</p>
        <form class="panel signin-form" id="signinForm">
          <div class="field"><label for="ghRepo">Data repo</label><input class="input" id="ghRepo" value="${c.repo}" autocomplete="off"></div>
          <div class="field"><label for="ghToken">GitHub token</label><input class="input" id="ghToken" type="password" placeholder="github_pat_..." autocomplete="off"></div>
          ${error ? `<p class="signin-err">${error.replace(/</g, "&lt;")}</p>` : ""}
          <button class="btn primary" type="submit">Connect</button>
          <p class="note">Make a fine-grained token at github.com/settings/personal-access-tokens: only the data repo, Contents set to Read and write.</p>
        </form>
      </div>`;
    document.getElementById("signinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const repo = document.getElementById("ghRepo").value.trim();
      const token = document.getElementById("ghToken").value.trim();
      if (!repo || !token) return;
      localStorage.setItem(LS.repo, repo);
      localStorage.setItem(LS.token, token);
      tree = null;
      try {
        const me = await gh("GET", "/user").catch(() => null);
        if (me && me.login) localStorage.setItem("tm.github.login", me.login);
        await getTree(true);
        onDone();
      } catch (err) {
        localStorage.removeItem(LS.token);
        signInScreen(onDone, err.message);
      }
    });
  }

  function signOut() {
    Object.values(LS).forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem("tm.github.login");
    location.hash = "#/";
    location.reload();
  }

  window.TM_GH = {
    handle,
    fileObjectUrl,
    signInScreen,
    signOut,
    hasToken: () => !!cfg().token,
    HttpError,
  };
})();
