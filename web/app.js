// MCManager — frontend SPA (no build step, plain JS on purpose so it can be
// served as static files from the Rust binary on every platform).

const state = {
  view: "dashboard",
  servers: [],
  currentServerId: null,
  ws: null,
  currentPath: "",
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function toast(msg, kind = "info") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $("#toast-container").appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

async function api(path, opts = {}) {
  const { headers: extraHeaders, quiet, ...rest } = opts; // quiet : l'appelant gère l'erreur, pas de notification
  const res = await fetch(`/api${path}`, {
    ...rest,
    headers: { ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(extraHeaders || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.authRequired) {
    showLogin();
    throw new Error(data.error || "Connexion requise.");
  }
  if (!res.ok) {
    const msg = data.error || `Erreur ${res.status}`;
    if (!quiet) toast(msg, "error");
    throw new Error(msg);
  }
  return data;
}


// ───────────────────────── boîte de confirmation intégrée ─────────────────────────
//
// Remplace window.confirm(). Les navigateurs proposent « empêcher cette page de créer
// d'autres boîtes de dialogue » ; une fois coché, confirm() renvoie toujours false et
// tous les boutons protégés (arrêt, forcer l'arrêt, redémarrage...) deviennent muets.
// Cette fenêtre fait partie de la page : le navigateur ne peut pas la bloquer.

function confirmDialog(message, { confirmLabel = "Confirmer", cancelLabel = "Annuler" } = {}) {
  return new Promise((resolve) => {
    const ov = document.createElement("div");
    ov.className = "login-overlay";
    ov.style.zIndex = 1100;
    ov.innerHTML = `<div class="login-box" role="dialog" aria-modal="true">
      <div style="white-space:pre-wrap;line-height:1.5">${escapeHtml(String(message))}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
        <button class="btn-ghost" data-r="0">${escapeHtml(cancelLabel)}</button>
        <button class="btn-blue" data-r="1">${escapeHtml(confirmLabel)}</button>
      </div></div>`;
    const done = (v) => { document.removeEventListener("keydown", onKey, true); ov.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(false); } else if (e.key === "Enter") { e.stopPropagation(); done(true); } };
    ov.addEventListener("click", (e) => { const r = e.target.dataset?.r; if (r !== undefined) done(r === "1"); else if (e.target === ov) done(false); });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(ov);
    ov.querySelector('[data-r="1"]').focus();
  });
}

// ───────────────────────── droits d'accès (mode serveur) ─────────────────────────
//
// Le serveur refuse de toute façon les actions non autorisées (403) : ces fonctions ne servent qu'à
// ne pas montrer des boutons qui échoueraient. Sans connexion (application de bureau), tout est permis.

const LEVEL_RANK = { view: 1, console: 2, control: 3, manage: 4 };
const isAdmin = () => !state.me || !!state.me.admin;
function can(level, server = currentServer()) {
  if (isAdmin()) return true;
  return (LEVEL_RANK[server && server.my_level] || 0) >= LEVEL_RANK[level];
}
function applyAccess() {
  const admin = isAdmin();
  for (const v of ["network", "remote", "domains", "settings", "assistant"]) {
    $(`#nav .nav-item[data-view="${v}"]`)?.classList.toggle("hidden", !admin);
  }
  for (const v of ["files", "addons", "marketplace", "schematics", "whitelist", "properties", "motd", "backups"]) {
    $(`#nav .nav-item[data-view="${v}"]`)?.classList.toggle("hidden", !can("manage"));
  }
  // Les droits viennent d'abord, puis l'édition du serveur actif (Bedrock masque Marketplace et Schematics) : sinon l'un défait l'autre.
  applyEditionNav(currentServer());
}

// ───────────────────────── connexion (mode serveur) ─────────────────────────
//
// Only present when MCManager is served with login enabled (mcmanager-server,
// Docker). The desktop app has no /auth endpoints: /auth/me then falls back to
// index.html, which is how "no login needed" is detected.

async function authBoot() {
  try {
    const res = await fetch("/auth/me");
    const isJson = (res.headers.get("content-type") || "").includes("json");
    if (!isJson) return true; // no login layer
    state.authRequired = true;
    if (res.ok) {
      state.me = await res.json();
      setupAuthChrome();
      return true;
    }
    showLogin();
    return false;
  } catch {
    return true;
  }
}

function setupAuthChrome() {
  const side = $(".sidebar");
  if ($("#auth-chip")) return;
  const chip = document.createElement("div");
  chip.id = "auth-chip";
  chip.className = "auth-chip";
  chip.innerHTML = `<span>${ico("user")} ${escapeHtml(state.me.username)}${state.me.admin ? " · admin" : ""}</span><button class="btn-ghost" id="logout-btn">Déconnexion</button>`;
  side.appendChild(chip);
  $("#logout-btn").addEventListener("click", async () => {
    await fetch("/auth/logout", { method: "POST" });
    location.reload();
  });
  $("#nav-users")?.classList.remove("hidden");
}

function showLogin() {
  if ($("#login-overlay")) return;
  const ov = document.createElement("div");
  ov.id = "login-overlay";
  ov.className = "login-overlay login-solo";
  document.body.classList.add("logged-out"); // masque l'interface derrière : seul le fond animé reste visible
  ov.innerHTML = `
    <div class="login-box">
      <img src="assets/icon-256.png" alt="" class="login-icon">
      <h1>MCManager</h1>
      <div class="subtitle">Connectez-vous pour accéder à vos serveurs.</div>
      <div class="form-row"><label>Utilisateur</label><input id="lg-user" autocomplete="username" autofocus></div>
      <div class="form-row"><label>Mot de passe</label><input id="lg-pass" type="password" autocomplete="current-password"></div>
      <div class="form-row hidden" id="lg-code-row"><label>Code de vérification <span class="meta">(application d'authentification, ou code de secours)</span></label><input id="lg-code" inputmode="numeric" autocomplete="one-time-code" maxlength="20"></div>
      <button class="btn-blue" id="lg-submit" style="width:100%">Se connecter</button>
      <div id="lg-error" class="login-error"></div>
    </div>`;
  document.body.appendChild(ov);
  const submit = async () => {
    $("#lg-error").textContent = "";
    const res = await fetch("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: $("#lg-user").value.trim(), password: $("#lg-pass").value, code: $("#lg-code").value.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { location.reload(); return; }
    // Mot de passe juste mais double authentification activée : on demande le code.
    if (data.totp_required) { $("#lg-code-row").classList.remove("hidden"); $("#lg-code").focus(); }
    $("#lg-error").textContent = data.error || "Échec de la connexion.";
  };
  $("#lg-submit").addEventListener("click", submit);
  $("#lg-pass").addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  $("#lg-code").addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
}

function currentServer() {
  return state.servers.find((s) => s.id === state.currentServerId);
}

// Bedrock Edition : le serveur officiel (binaire natif) ou un serveur communautaire (PocketMine-MP, Nukkit).
const BEDROCK_LOADERS = ["bedrock", "bedrockpreview", "pocketmine", "nukkit"];
const isBedrock = (s) => !!s && BEDROCK_LOADERS.includes(s.loader);
// Libellé court du type de serveur pour les cartes : « BEDROCK », « BEDROCK PREVIEW », « BEDROCK · POCKETMINE-MP »…
const loaderLabel = (s) => ({ bedrock: "Bedrock", bedrockpreview: "Bedrock Preview", pocketmine: "Bedrock · PocketMine-MP", nukkit: "Bedrock · Nukkit" }[s.loader] || s.loader);
const isOfficialBedrock = (s) => !!s && (s.loader === "bedrock" || s.loader === "bedrockpreview");

// Le menu suit l'édition du serveur actif : pas de Marketplace (Modrinth) ni de Schematics en Bedrock, « Packs & mondes » au lieu de « Mods / Plugins ».
function applyEditionNav(cur) {
  const label = (view, text) => { const el = $(`.nav-item[data-view="${view}"] .nav-label`); if (el) { el.dataset.orig ??= el.textContent; el.textContent = text ?? el.dataset.orig; } };
  const hideFor = (view, hidden) => { if (hidden) $(`.nav-item[data-view="${view}"]`)?.classList.add("hidden"); };
  const bed = isBedrock(cur);
  hideFor("marketplace", bed);
  hideFor("schematics", bed);
  label("addons", isOfficialBedrock(cur) ? dcT("Packs & worlds", "Packs & mondes") : cur?.loader === "pocketmine" || cur?.loader === "nukkit" ? "Plugins" : null);
  label("whitelist", bed ? dcT("Allow list", "Liste d'autorisation") : null);
}

// Vue sans objet pour ce type de serveur : on l'explique et on propose l'équivalent.
function renderNotForBedrock(title, text) {
  const s = currentServer();
  $("#content").innerHTML = `<h1>${escapeHtml(title)} — ${escapeHtml(s?.name || "")}</h1><div class="empty-state">${text}</div>`;
}

// ───────────────────────── navigation ─────────────────────────

// Menu mobile : la barre latérale devient un tiroir ouvert par le bouton de la barre du haut.
function setupMobileMenu() {
  const toggle = $("#menu-toggle");
  if (!toggle) return;
  const set = (open) => { document.body.classList.toggle("menu-open", open); toggle.setAttribute("aria-expanded", String(open)); };
  toggle.addEventListener("click", () => set(!document.body.classList.contains("menu-open")));
  $("#sidebar-backdrop").addEventListener("click", () => set(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
  // Choisir une vue referme le tiroir ; repasser en grand écran aussi.
  $("#sidebar").addEventListener("click", (e) => { if (e.target.closest(".nav-item")) set(false); });
  window.matchMedia("(min-width: 861px)").addEventListener("change", (e) => { if (e.matches) set(false); });
}

function setupNav() {
  setupMobileMenu();
  $$(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.needsServer && !state.currentServerId) {
        toast("Sélectionnez d'abord un serveur.", "error");
        return;
      }
      state.view = btn.dataset.view;
      $$(".nav-item").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      render();
    });
  });

  $("#server-select").addEventListener("change", (e) => {
    state.currentServerId = e.target.value || null;
    render();
  });
}

// Servers that live on a paired remote instance carry `s.remote = {label, host, online}`.
function remoteTag(s) {
  if (!s.remote) return "";
  return s.remote.online
    ? `<span class="badge badge-mauve" title="Hébergé sur ${escapeHtml(s.remote.host)}">${ico("network")} distant · ${escapeHtml(s.remote.label)}</span>`
    : `<span class="badge badge-red" title="Instance injoignable : les actions échoueront jusqu'au retour de la connexion">${ico("network")} ${escapeHtml(s.remote.label)} · hors ligne</span>`;
}

async function refreshServerList(selectId) {
  state.servers = await api("/servers");
  try { state.remoteTargets = await api("/remote/hub", { quiet: true }); } catch { state.remoteTargets = []; }
  applyAccess();
  const sel = $("#server-select");
  sel.innerHTML = `<option value="">${t("nav.none")}</option>` +
    state.servers.map((s) => `<option value="${s.id}">${s.remote ? "› " : ""}${escapeHtml(s.name)} (${s.mc_version})${s.remote ? " · " + escapeHtml(s.remote.label) : ""}</option>`).join("");
  if (selectId) {
    state.currentServerId = selectId;
  }
  if (state.currentServerId && state.servers.some((s) => s.id === state.currentServerId)) {
    sel.value = state.currentServerId;
  } else {
    state.currentServerId = null;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ───────────────────────── couleurs console (ANSI + codes §) ─────────────────────────

const ANSI_COLOR_MAP = {
  30: "#45475a", 31: "#f38ba8", 32: "#a6e3a1", 33: "#f9e2af", 34: "#89b4fa", 35: "#f5c2e7", 36: "#94e2d5", 37: "#bac2de",
  90: "#585b70", 91: "#f38ba8", 92: "#a6e3a1", 93: "#f9e2af", 94: "#89b4fa", 95: "#f5c2e7", 96: "#94e2d5", 97: "#a6adc8",
};
const MC_COLOR_MAP = {
  "0": "#000000", "1": "#0000aa", "2": "#00aa00", "3": "#00aaaa", "4": "#aa0000", "5": "#aa00aa", "6": "#ffaa00", "7": "#aaaaaa",
  "8": "#555555", "9": "#5555ff", a: "#55ff55", b: "#55ffff", c: "#ff5555", d: "#ff55ff", e: "#ffff55", f: "#ffffff",
};

/// Converts one raw console line to safe, colorized HTML: escapes the text
/// first (so nothing in server/plugin output can inject markup), then
/// turns ANSI SGR sequences (`\x1b[NNm`, what Paper/Spigot/log4j2 print
/// when color is enabled) and literal Minecraft `§x` codes into `<span>`s.
/// Unrecognized/unsupported codes are just dropped rather than shown as
/// garbage control characters.
function consoleLineToHtml(line) {
  let html = escapeHtml(line);

  // ANSI: \x1b[<codes>m - split on the escape sequences, track open spans.
  const ansiRe = /\x1b\[([0-9;]*)m/g;
  let openSpans = 0;
  html = html.replace(ansiRe, (_, codes) => {
    const parts = codes.split(";").filter(Boolean).map(Number);
    if (parts.length === 0 || parts.includes(0)) {
      const closing = "</span>".repeat(openSpans);
      openSpans = 0;
      return closing;
    }
    let style = "";
    for (const code of parts) {
      if (ANSI_COLOR_MAP[code]) style += `color:${ANSI_COLOR_MAP[code]};`;
      if (code === 1) style += "font-weight:700;";
      if (code === 4) style += "text-decoration:underline;";
      if (code === 3) style += "font-style:italic;";
    }
    if (!style) return "";
    openSpans++;
    return `<span style="${style}">`;
  });
  html += "</span>".repeat(openSpans);

  // Minecraft §-codes (appear literally when a plugin logs colored chat
  // without ANSI translation). escapeHtml doesn't touch §, so this still
  // matches post-escape.
  const mcRe = /§([0-9a-fk-or])/gi;
  let mcOpen = 0;
  html = html.replace(mcRe, (_, code) => {
    const c = code.toLowerCase();
    if (c === "r") {
      const closing = "</span>".repeat(mcOpen);
      mcOpen = 0;
      return closing;
    }
    if (MC_COLOR_MAP[c]) {
      mcOpen++;
      return `<span style="color:${MC_COLOR_MAP[c]}">`;
    }
    return ""; // formatting codes (k,l,m,n,o) other than color: drop, not worth the complexity
  });
  html += "</span>".repeat(mcOpen);

  return html;
}

// ───────────────────────── apparence de la console (police, taille) ─────────────────────────

const CONSOLE_APPEARANCE_DEFAULTS = { fontSize: 12.5, fontFamily: "Consolas, 'Courier New', monospace" };

function getConsoleAppearance() {
  try {
    return { ...CONSOLE_APPEARANCE_DEFAULTS, ...JSON.parse(localStorage.getItem("mcmanager-console-appearance") || "{}") };
  } catch {
    return { ...CONSOLE_APPEARANCE_DEFAULTS };
  }
}

function setConsoleAppearance(partial) {
  const merged = { ...getConsoleAppearance(), ...partial };
  localStorage.setItem("mcmanager-console-appearance", JSON.stringify(merged));
  pushSharedConfig({ console: merged });
  applyConsoleAppearance();
}

// ───────────────────────── configuration partagée (gardée par le serveur) ─────────────────────────
//
// Thème, police de la console et langue ne sont plus propres à un navigateur : le serveur MCManager les conserve
// (ui-config.json) et chaque ordinateur qui ouvre l'interface les retrouve. Le localStorage ne sert plus que de
// copie pour afficher sans flash. Un compte non administrateur ne peut pas modifier la configuration partagée :
// ses réglages restent alors locaux.

const sharedCfg = { ready: false, canWrite: true, timer: null, pending: {} };

function pushSharedConfig(patch) {
  Object.assign(sharedCfg.pending, patch);
  if (!sharedCfg.ready || !sharedCfg.canWrite) return;
  clearTimeout(sharedCfg.timer);
  sharedCfg.timer = setTimeout(async () => {
    const body = sharedCfg.pending;
    sharedCfg.pending = {};
    try { await api("/ui-config", { method: "PUT", body: JSON.stringify(body), quiet: true }); }
    catch { sharedCfg.canWrite = false; }
  }, 500);
}

async function loadSharedConfig() {
  let remote = null;
  try { remote = await api("/ui-config", { quiet: true }); } catch { /* ancienne instance ou accès refusé : copie locale */ }
  if (remote && typeof remote === "object") {
    if (remote.appearance && window.Appearance) window.Appearance.load(remote.appearance);
    if (remote.console && typeof remote.console === "object") {
      try { localStorage.setItem("mcmanager-console-appearance", JSON.stringify(remote.console)); } catch {}
      applyConsoleAppearance();
    }
    if (typeof remote.lang === "string" && SUPPORTED_LANGS.includes(remote.lang) && remote.lang !== state.lang) {
      state.lang = remote.lang;
      try { localStorage.setItem("mcmanager-lang", remote.lang); } catch {}
      document.documentElement.lang = remote.lang;
      if (typeof applyStaticTranslations === "function") applyStaticTranslations();
    }
    // Première fois avec ce serveur : ce que ce navigateur avait déjà devient la configuration commune.
    const seed = {};
    try {
      if (!remote.appearance && localStorage.getItem("mcm-appearance")) seed.appearance = window.Appearance.get();
      if (!remote.console && localStorage.getItem("mcmanager-console-appearance")) seed.console = getConsoleAppearance();
      if (!remote.lang && localStorage.getItem("mcmanager-lang")) seed.lang = state.lang;
    } catch {}
    Object.assign(sharedCfg.pending, seed);
  }
  sharedCfg.ready = true;
  if (Object.keys(sharedCfg.pending).length) pushSharedConfig({});
}
if (window.Appearance) window.Appearance.onChange = (value) => pushSharedConfig({ appearance: value });

// ───────────────────────── boîtes de saisie et de choix de dossier ─────────────────────────

function promptDialog(message, defaultValue = "", { confirmLabel = "OK", cancelLabel = "Annuler", placeholder = "" } = {}) {
  return new Promise((resolve) => {
    const ov = document.createElement("div");
    ov.className = "login-overlay";
    ov.style.zIndex = 1100;
    ov.innerHTML = `<div class="login-box" role="dialog" aria-modal="true">
      <div style="white-space:pre-wrap;line-height:1.5">${escapeHtml(String(message))}</div>
      <input id="pd-input" style="width:100%" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(defaultValue)}">
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
        <button class="btn-ghost" data-r="0">${escapeHtml(cancelLabel)}</button>
        <button class="btn-blue" data-r="1">${escapeHtml(confirmLabel)}</button>
      </div></div>`;
    const input = ov.querySelector("#pd-input");
    const done = (v) => { document.removeEventListener("keydown", onKey, true); ov.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } else if (e.key === "Enter") { e.stopPropagation(); done(input.value); } };
    ov.addEventListener("click", (e) => { const r = e.target.dataset?.r; if (r !== undefined) done(r === "1" ? input.value : null); else if (e.target === ov) done(null); });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(ov);
    input.focus();
    const dot = defaultValue.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : defaultValue.length); // renommer : on sélectionne le nom, pas l'extension
  });
}

// Choix d'un dossier du serveur (y compris sur une machine distante) : on descend de dossier en dossier.
function pickFolder(serverId, startPath = "", { title = "Choisir un dossier", confirmLabel = "Choisir ce dossier", disabledPaths = [] } = {}) {
  return new Promise((resolve) => {
    const ov = document.createElement("div");
    ov.className = "login-overlay";
    ov.style.zIndex = 1100;
    ov.innerHTML = `<div class="login-box" role="dialog" aria-modal="true" style="width:min(520px,94vw)">
      <b>${escapeHtml(title)}</b>
      <div class="pathbar" id="pf-path"></div>
      <div class="pf-list" id="pf-list"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
        <button class="btn-ghost" data-r="0">Annuler</button>
        <button class="btn-blue" data-r="1" id="pf-ok">${escapeHtml(confirmLabel)}</button>
      </div></div>`;
    let cur = startPath;
    const done = (v) => { document.removeEventListener("keydown", onKey, true); ov.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
    async function show(path) {
      cur = path;
      const parts = path ? path.split("/") : [];
      $("#pf-path", ov).innerHTML = `<button class="crumb" data-p="">/ serveur</button>` + parts.map((seg, i) => `<span class="sep">›</span><button class="crumb" data-p="${escapeHtml(parts.slice(0, i + 1).join("/"))}">${escapeHtml(seg)}</button>`).join("");
      const list = $("#pf-list", ov);
      list.innerHTML = '<div class="empty-state">Chargement…</div>';
      try {
        const entries = await api(`/servers/${serverId}/files?path=${encodeURIComponent(path)}`, { quiet: true });
        const dirs = entries.filter((e) => e.is_dir);
        list.innerHTML = dirs.map((d) => {
          const full = path ? `${path}/${d.name}` : d.name;
          return `<div class="file-row${disabledPaths.includes(full) ? " disabled" : ""}" data-p="${escapeHtml(full)}"><span>${ico("folder")} ${escapeHtml(d.name)}</span></div>`;
        }).join("") || '<div class="empty-state">Aucun sous-dossier.</div>';
      } catch (err) { list.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`; }
      $("#pf-ok", ov).disabled = disabledPaths.includes(path);
    }
    ov.addEventListener("click", (e) => {
      const crumb = e.target.closest(".crumb");
      if (crumb) { show(crumb.dataset.p); return; }
      const row = e.target.closest(".file-row[data-p]");
      if (row && !row.classList.contains("disabled")) { show(row.dataset.p); return; }
      const r = e.target.dataset?.r;
      if (r !== undefined) done(r === "1" ? cur : null); else if (e.target === ov) done(null);
    });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(ov);
    show(startPath);
  });
}

function applyConsoleAppearance() {
  const a = getConsoleAppearance();
  document.documentElement.style.setProperty("--console-font-size", `${a.fontSize}px`);
  document.documentElement.style.setProperty("--console-font-family", a.fontFamily);
}

// ───────────────────────── render dispatcher ─────────────────────────

async function render() {
  const cur = currentServer();
  const nameEl = $("#nav-server-name");
  if (nameEl) nameEl.textContent = cur ? cur.name : "";
  $$(".nav-item[data-needs-server]").forEach((b) => b.classList.toggle("needs-server-off", !state.currentServerId));
  applyAccess(); // droits puis édition du serveur actif (menu Bedrock)
  const content = $("#content");
  content.innerHTML = '<div class="empty-state">Chargement…</div>';
  try {
    switch (state.view) {
      case "dashboard": return renderDashboard();
      case "servers": return renderServers();
      case "console": return renderConsole();
      case "files": return renderFiles();
      case "addons": return isOfficialBedrock(cur) ? renderBedrockPacks() : renderAddons();
      case "marketplace": return isBedrock(cur) ? renderNotForBedrock("Marketplace", dcT("The Modrinth marketplace is for Minecraft Java. For Bedrock, add packs (.mcpack / .mcaddon) in “Packs & worlds”, or plugins in “Plugins”.", "Le marketplace Modrinth concerne Minecraft Java. En Bedrock, ajoutez des packs (.mcpack / .mcaddon) dans « Packs &amp; mondes », ou des plugins dans « Plugins ».")) : renderMarketplace();
      case "schematics": return isBedrock(cur) ? renderNotForBedrock("Schematics", dcT("Schematics are a Java (WorldEdit) feature. On Bedrock, import a whole world (.mcworld) in “Packs & worlds”.", "Les schematics sont une fonction Java (WorldEdit). En Bedrock, importez un monde entier (.mcworld) dans « Packs &amp; mondes ».")) : renderSchematics();
      case "whitelist": return isBedrock(cur) ? renderBedrockAllowlist() : renderWhitelist();
      case "properties": return isBedrock(cur) ? renderBedrockProperties() : renderProperties();
      case "motd": return renderMotd();
      case "backups": return renderBackups();
      case "stats": return renderStats();
      case "network": return renderNetwork();
      case "remote": return renderRemote();
      case "users": return renderUsers();
      case "domains": return renderDomains();
      case "docs": return renderDocs();
      case "assistant": return renderAssistant();
      case "discord": return renderDiscord();
      case "settings": return renderSettings();
      default: content.innerHTML = "";
    }
  } catch (e) {
    console.error(e);
  }
}

// ───────────────────────── Bedrock : packs, mondes, accès, réglages ─────────────────────────

// Envoi d'un fichier (multipart) vers l'API ; renvoie le JSON ou lève l'erreur du serveur.
async function uploadForm(path, form) {
  const res = await fetch(`/api${path}`, { method: "POST", body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}
const restartHint = (r) => r?.restart_needed ? dcT("Restart the server to apply.", "Redémarrez le serveur pour appliquer.") : "";

async function renderBedrockPacks() {
  const s = currentServer(), content = $("#content");
  const [packs, worlds] = await Promise.all([api(`/servers/${s.id}/bedrock/packs`), api(`/servers/${s.id}/bedrock/worlds`)]);
  const kindLabel = { behavior: dcT("Behavior", "Comportement"), resource: dcT("Resources", "Ressources"), skin: "Skins" };
  content.innerHTML = `
    <h1>${ico("puzzle")} ${dcT("Packs & worlds", "Packs & mondes")} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">${dcT("Add-ons (.mcpack, .mcaddon), resource packs and worlds (.mcworld) for the official Bedrock server. A pack only works once it is active in the world.", "Add-ons (.mcpack, .mcaddon), packs de ressources et mondes (.mcworld) du serveur officiel Bedrock. Un pack ne fonctionne qu'une fois activé dans le monde.")}</div>
    <div class="card">
      <h2>${dcT("Installed packs", "Packs installés")} <span class="meta">${dcT("active world", "monde actif")} : ${escapeHtml(packs.level)}</span></h2>
      ${packs.packs.length ? `<table><thead><tr><th>${dcT("Pack", "Pack")}</th><th>${dcT("Type", "Type")}</th><th>${dcT("Version", "Version")}</th><th>${dcT("Size", "Taille")}</th><th>${dcT("Active", "Actif")}</th><th></th></tr></thead><tbody>
        ${packs.packs.map((p) => `<tr><td><b>${escapeHtml(p.name)}</b>${p.builtin ? ` <span class="badge">${dcT("built in", "livré")}</span>` : ""}<div style="font-size:12px;color:var(--text-dim)">${escapeHtml(p.description || "")}</div></td>
          <td>${kindLabel[p.kind] || p.kind}</td><td>${p.version.join(".")}</td><td>${humanSize(p.size_bytes)}</td>
          <td><input type="checkbox" data-bp-active="${p.uuid}" ${p.active ? "checked" : ""} style="width:auto"></td>
          <td>${p.builtin ? "" : `<button class="btn-red btn-sm" data-bp-del="${p.uuid}">${t("common.delete")}</button>`}</td></tr>`).join("")}</tbody></table>`
        : `<div class="empty-state">${dcT("No pack yet.", "Aucun pack pour l'instant.")}</div>`}
      <h3 style="margin:14px 0 6px">${dcT("Add a pack", "Ajouter un pack")}</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <input type="file" id="bp-file" accept=".mcpack,.mcaddon,.zip">
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="bp-activate" checked style="width:auto"> ${dcT("activate in the world", "activer dans le monde")}</label>
        <button class="btn-blue" id="bp-upload">${ico("upload")} ${dcT("Install", "Installer")}</button>
      </div>
      <p style="color:var(--overlay0);font-size:12px;margin-top:6px">${dcT("Dependencies (for example a resource pack required by an add-on) are activated with it. Restart the server afterwards.", "Les dépendances (par exemple un pack de ressources exigé par un add-on) sont activées avec lui. Redémarrez le serveur ensuite.")}</p>
    </div>
    <div class="card">
      <h2>${dcT("Worlds", "Mondes")}</h2>
      ${worlds.worlds.length ? `<table><thead><tr><th>${dcT("World", "Monde")}</th><th>${dcT("Size", "Taille")}</th><th></th></tr></thead><tbody>
        ${worlds.worlds.map((w) => `<tr><td><b>${escapeHtml(w.name)}</b> ${w.active ? `<span class="badge badge-green">${dcT("active", "actif")}</span>` : ""}</td><td>${humanSize(w.size_bytes)}</td>
          <td style="white-space:nowrap">${w.active ? "" : `<button class="btn-ghost btn-sm" data-bw-activate="${escapeHtml(w.name)}">${dcT("Make active", "Rendre actif")}</button> <button class="btn-red btn-sm" data-bw-del="${escapeHtml(w.name)}">${t("common.delete")}</button> `}
          <a class="btn-ghost btn-sm" style="text-decoration:none" href="/api/servers/${s.id}/files/export?path=${encodeURIComponent("worlds/" + w.name)}" title="${dcT("Download as a zip (rename to .mcworld to open it in the game)", "Télécharger en .zip (renommez-le en .mcworld pour l'ouvrir dans le jeu)")}">${ico("upload")} ${dcT("Export", "Exporter")}</a></td></tr>`).join("")}</tbody></table>`
        : `<div class="empty-state">${dcT("No world yet: the server creates one on first start.", "Aucun monde : le serveur en crée un au premier démarrage.")}</div>`}
      <h3 style="margin:14px 0 6px">${dcT("Import a world (.mcworld)", "Importer un monde (.mcworld)")}</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <input type="file" id="bw-file" accept=".mcworld,.zip">
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="bw-activate" style="width:auto"> ${dcT("make it the active world", "en faire le monde actif")}</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="bw-overwrite" style="width:auto"> ${dcT("replace if it exists", "remplacer s'il existe")}</label>
        <button class="btn-blue" id="bw-upload">${ico("upload")} ${dcT("Import", "Importer")}</button>
      </div>
    </div>
    <div class="card">
      <h2>${dcT("Server version", "Version du serveur")}</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:8px">${dcT("Current version", "Version actuelle")} : <b>${escapeHtml(s.mc_version)}</b>. ${dcT("Changing it keeps your settings, allow list and worlds, and makes a safety backup first. The server must be stopped.", "Changer de version conserve vos réglages, la liste d'autorisation et les mondes, après une sauvegarde de sécurité. Le serveur doit être arrêté.")}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><select id="bv-version"><option>${dcT("Loading…", "Chargement…")}</option></select><button class="btn-ghost" id="bv-apply">${dcT("Install this version", "Installer cette version")}</button></div>
    </div>`;
  const refresh = () => renderBedrockPacks();
  const run = async (fn, ok) => { try { const r = await fn(); toast([ok, restartHint(r)].filter(Boolean).join(" "), "success"); refresh(); } catch (e) { toast(e.message, "error"); } };
  $$("[data-bp-active]").forEach((c) => c.addEventListener("change", () => run(() => api(`/servers/${s.id}/bedrock/packs/${c.dataset.bpActive}/activate`, { method: "POST", body: JSON.stringify({ on: c.checked }) }), dcT("Pack updated.", "Pack mis à jour."))));
  $$("[data-bp-del]").forEach((b) => b.addEventListener("click", async () => { if (await confirmDialog(dcT("Delete this pack?", "Supprimer ce pack ?"))) run(() => api(`/servers/${s.id}/bedrock/packs/${b.dataset.bpDel}`, { method: "DELETE" }), dcT("Pack deleted.", "Pack supprimé.")); }));
  $("#bp-upload").addEventListener("click", () => {
    const f = $("#bp-file").files[0]; if (!f) { toast(dcT("Choose a file first.", "Choisissez d'abord un fichier."), "error"); return; }
    const fd = new FormData(); fd.append("activate", $("#bp-activate").checked ? "true" : "false"); fd.append("file", f);
    run(() => uploadForm(`/servers/${s.id}/bedrock/packs/upload`, fd), dcT("Pack installed.", "Pack installé."));
  });
  $$("[data-bw-activate]").forEach((b) => b.addEventListener("click", () => run(() => api(`/servers/${s.id}/bedrock/worlds/${encodeURIComponent(b.dataset.bwActivate)}/activate`, { method: "POST" }), dcT("Active world changed.", "Monde actif changé."))));
  $$("[data-bw-del]").forEach((b) => b.addEventListener("click", async () => { if (await confirmDialog(dcT("Delete this world for good?", "Supprimer ce monde définitivement ?"))) run(() => api(`/servers/${s.id}/bedrock/worlds/${encodeURIComponent(b.dataset.bwDel)}`, { method: "DELETE" }), dcT("World deleted.", "Monde supprimé.")); }));
  $("#bw-upload").addEventListener("click", () => {
    const f = $("#bw-file").files[0]; if (!f) { toast(dcT("Choose a file first.", "Choisissez d'abord un fichier."), "error"); return; }
    const fd = new FormData(); fd.append("activate", $("#bw-activate").checked); fd.append("overwrite", $("#bw-overwrite").checked); fd.append("file", f);
    run(() => uploadForm(`/servers/${s.id}/bedrock/worlds/import`, fd), dcT("World imported.", "Monde importé."));
  });
  api(`/loaders/${s.loader}/versions`, { quiet: true }).then((v) => { $("#bv-version").innerHTML = v.map((x) => `<option ${x === s.mc_version ? "selected" : ""}>${escapeHtml(x)}</option>`).join(""); }).catch(() => { $("#bv-version").innerHTML = `<option value="">${dcT("List unavailable", "Liste indisponible")}</option>`; });
  $("#bv-apply").addEventListener("click", async () => {
    const version = $("#bv-version").value;
    if (!version || !await confirmDialog(dcT(`Install version ${version}? A safety backup is made first.`, `Installer la version ${version} ? Une sauvegarde de sécurité est faite d'abord.`))) return;
    try { await api(`/servers/${s.id}/bedrock/update`, { method: "POST", body: JSON.stringify({ version }) }); toast(dcT("Version installed.", "Version installée."), "success"); const sv = await api("/servers"); state.servers = sv; refresh(); } catch (e) { toast(e.message, "error"); }
  });
}

async function renderBedrockAllowlist() {
  const s = currentServer(), content = $("#content");
  const d = await api(`/servers/${s.id}/bedrock/allowlist`);
  const levels = [["visitor", dcT("Visitor", "Visiteur")], ["member", dcT("Member", "Membre")], ["operator", dcT("Operator", "Opérateur")]];
  content.innerHTML = `
    <h1>${ico("shield-check")} ${dcT("Allow list & permissions", "Liste d'autorisation & permissions")} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">${dcT("Only the players below can join when “Allow list” is enabled in the server properties. Gamertags are Xbox names.", "Seuls les joueurs ci-dessous peuvent rejoindre quand « Liste d'autorisation » est activée dans les propriétés du serveur. Les pseudos sont les noms Xbox (gamertags).")}${d.running ? " " + dcT("Changes apply immediately.", "Les changements s'appliquent immédiatement.") : ""}</div>
    <div class="card">
      <h2>${dcT("Allow list", "Liste d'autorisation")}</h2>
      ${d.allowlist.length ? `<table><thead><tr><th>Gamertag</th><th>XUID</th><th></th></tr></thead><tbody>${d.allowlist.map((e) => `<tr><td><b>${escapeHtml(e.name)}</b></td><td>${escapeHtml(e.xuid || "—")}</td><td><button class="btn-red btn-sm" data-al-del="${escapeHtml(e.name)}">${t("common.delete")}</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty-state">${dcT("Nobody yet.", "Personne pour l'instant.")}</div>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><input id="al-name" placeholder="Gamertag" maxlength="32"><input id="al-xuid" placeholder="XUID (${dcT("optional", "facultatif")})" style="width:200px"><button class="btn-blue" id="al-add">${dcT("Add", "Ajouter")}</button></div>
    </div>
    ${d.official ? `<div class="card">
      <h2>${dcT("Permission levels", "Niveaux de permission")}</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:8px">${dcT("Operators can use commands. Players are identified by XUID, shown in the console when they join (“Player connected: name, xuid: …”).", "Les opérateurs peuvent utiliser les commandes. Les joueurs sont identifiés par leur XUID, affiché dans la console à leur connexion (« Player connected: nom, xuid: … »).")}</p>
      ${d.permissions.length ? `<table><thead><tr><th>XUID</th><th>${dcT("Level", "Niveau")}</th><th></th></tr></thead><tbody>${d.permissions.map((e) => `<tr><td>${escapeHtml(e.xuid)}</td><td><select data-pm-set="${escapeHtml(e.xuid)}">${levels.map(([v, l]) => `<option value="${v}" ${e.permission === v ? "selected" : ""}>${l}</option>`).join("")}</select></td><td><button class="btn-red btn-sm" data-pm-del="${escapeHtml(e.xuid)}">${t("common.delete")}</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty-state">${dcT("No specific permission: everybody gets the default level.", "Aucune permission particulière : tout le monde a le niveau par défaut.")}</div>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><input id="pm-xuid" placeholder="XUID" style="width:220px"><select id="pm-level">${levels.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select><button class="btn-blue" id="pm-add">${dcT("Set", "Définir")}</button></div>
    </div>` : ""}`;
  const go = async (fn) => { try { await fn(); renderBedrockAllowlist(); } catch (e) { toast(e.message, "error"); } };
  $("#al-add").addEventListener("click", () => go(() => api(`/servers/${s.id}/bedrock/allowlist`, { method: "POST", body: JSON.stringify({ name: $("#al-name").value, xuid: $("#al-xuid").value.trim() || null }) })));
  $$("[data-al-del]").forEach((b) => b.addEventListener("click", () => go(() => api(`/servers/${s.id}/bedrock/allowlist/${encodeURIComponent(b.dataset.alDel)}`, { method: "DELETE" }))));
  const setPerm = (xuid, level) => go(() => api(`/servers/${s.id}/bedrock/permissions`, { method: "POST", body: JSON.stringify({ xuid, level }) }));
  $("#pm-add")?.addEventListener("click", () => setPerm($("#pm-xuid").value.trim(), $("#pm-level").value));
  $$("[data-pm-set]").forEach((sel) => sel.addEventListener("change", () => setPerm(sel.dataset.pmSet, sel.value)));
  $$("[data-pm-del]").forEach((b) => b.addEventListener("click", () => setPerm(b.dataset.pmDel, "none")));
}

async function renderBedrockProperties() {
  const s = currentServer(), content = $("#content");
  let raw = "";
  try { raw = (await api(`/servers/${s.id}/files/content?path=${encodeURIComponent("server.properties")}`)).content || ""; }
  catch { content.innerHTML = `<h1>${ico("sliders-horizontal")} ${t("view.properties")} — ${escapeHtml(s.name)}</h1><div class="empty-state">${t("view.propertiesMissing")}</div>`; return; }
  const [schema, status] = await Promise.all([api(`/bedrock/properties-schema?loader=${s.loader}`), api(`/servers/${s.id}/status`)]);
  const props = parseProperties(raw);
  const fr = state.lang === "fr";
  const field = (p) => {
    const val = props[p.key] ?? "", label = fr ? p.label_fr : p.label_en, help = fr ? p.help_fr : p.help_en;
    const hint = help ? `<div style="font-size:11px;color:var(--text-dim);margin-top:2px">${escapeHtml(help)}</div>` : "";
    if (p.kind === "bool") return `<div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" class="bp-field" data-key="${p.key}" data-kind="bool" style="width:auto" ${val === "true" ? "checked" : ""}> ${escapeHtml(label)}</label>${hint}</div>`;
    if (p.kind === "select") return `<div class="form-row"><label>${escapeHtml(label)}</label><select class="bp-field" data-key="${p.key}" data-kind="select">${p.options.map((o) => `<option value="${o}" ${val.toLowerCase() === o.toLowerCase() ? "selected" : ""}>${o}</option>`).join("")}${val && !p.options.some((o) => o.toLowerCase() === val.toLowerCase()) ? `<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>` : ""}</select>${hint}</div>`;
    return `<div class="form-row"><label>${escapeHtml(label)}</label><input class="bp-field" data-key="${p.key}" data-kind="${p.kind}" type="${p.kind === "number" ? "number" : "text"}" ${p.min != null ? `min="${p.min}"` : ""} ${p.max != null ? `max="${p.max}"` : ""} value="${escapeHtml(val)}">${hint}</div>`;
  };
  content.innerHTML = `
    <h1>${ico("sliders-horizontal")} ${t("view.properties")} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">${dcT("Bedrock settings, checked before saving (types, limits, allowed values).", "Réglages Bedrock, vérifiés avant l'enregistrement (types, bornes, valeurs permises).")} ${status.running ? dcT("A restart is needed to apply changes.", "Un redémarrage est nécessaire pour appliquer les changements.") : ""}</div>
    <div class="card"><div class="form-grid">${schema.properties.map(field).join("")}</div><button class="btn-green" id="bprops-save">${t("common.save")}</button></div>
    <div class="card"><h2>${dcT("Full file (advanced)", "Fichier complet (avancé)")}</h2>
      <textarea id="bprops-raw" style="width:100%;min-height:220px;font-family:Consolas,monospace;font-size:12.5px">${escapeHtml(raw)}</textarea>
      <button class="btn-blue" id="bprops-save-raw" style="margin-top:8px">${dcT("Save the full file", "Enregistrer le fichier complet")}</button></div>`;
  $("#bprops-save").addEventListener("click", async () => {
    const changes = {};
    $$(".bp-field").forEach((el) => { changes[el.dataset.key] = el.dataset.kind === "bool" ? (el.checked ? "true" : "false") : el.value; });
    try { const r = await api(`/servers/${s.id}/bedrock/properties`, { method: "PUT", body: JSON.stringify({ changes }) }); toast([dcT("Settings saved.", "Réglages enregistrés."), restartHint(r)].filter(Boolean).join(" "), "success"); const sv = await api("/servers"); state.servers = sv; renderBedrockProperties(); }
    catch (e) { toast(e.message, "error"); }
  });
  $("#bprops-save-raw").addEventListener("click", async () => {
    await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: "server.properties", content: $("#bprops-raw").value }) });
    toast("server.properties", "success"); renderBedrockProperties();
  });
}

// ───────────────────────── dashboard ─────────────────────────

// Alertes : ce qui demande l'attention de l'administrateur (disque, sauvegardes, EULA, bot Discord, sécurité du compte).
const ALERT_DISMISS_KEY = "mcm-alerts-dismissed";
function dismissedAlerts() { try { return JSON.parse(localStorage.getItem(ALERT_DISMISS_KEY) || "[]"); } catch { return []; } }

async function loadAlerts() {
  let list = [];
  try { list = await api("/alerts"); } catch { /* alertes indisponibles : le tableau de bord s'affiche quand même */ }
  // Conseil de sécurité propre au compte connecté : un administrateur sans double authentification.
  if (state.me?.admin && !state.me.totp_enabled) {
    list.push({ id: "totp", level: "info", fr: "Votre compte administrateur n'a pas la double authentification (Utilisateurs → Double authentification).", en: "Your administrator account has no two-factor authentication (Users → Two-factor authentication)." });
  }
  const hidden = dismissedAlerts();
  return list.filter((a) => a.level === "critical" || !hidden.includes(a.id));
}

function alertHtml(a) {
  const color = a.level === "critical" ? "var(--red)" : a.level === "warning" ? "var(--yellow)" : "var(--blue)";
  return `<div class="card" style="display:flex;align-items:center;gap:10px;padding:10px 14px;border-left:3px solid ${color}" role="alert">
    ${ico(a.level === "info" ? "shield-check" : "triangle-alert")}
    <span style="flex:1">${escapeHtml(state.lang === "fr" ? a.fr : a.en)}</span>
    ${a.level === "critical" ? "" : `<button class="btn-ghost btn-sm" data-dismiss-alert="${escapeHtml(a.id)}">${dcT("Hide", "Masquer")}</button>`}
  </div>`;
}

async function renderDashboard() {
  const content = $("#content");
  await refreshServerList();
  const rows = await Promise.all(state.servers.map(async (s) => {
    try {
      const status = await api(`/servers/${s.id}/status`);
      return { s, status };
    } catch {
      return { s, status: null };
    }
  }));

  const alerts = await loadAlerts();
  content.innerHTML = `
    <h1>${t('view.dashboard')}</h1>
    <div class="subtitle">Vue d'ensemble de tous vos serveurs Minecraft.</div>
    ${alerts.length ? `<div id="alert-list" style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px">${alerts.map(alertHtml).join("")}</div>` : ""}
    <div class="grid">
      <div class="stat-card"><div class="label">Serveurs</div><div class="value">${state.servers.length}</div></div>
      <div class="stat-card"><div class="label">En ligne</div><div class="value">${rows.filter(r => r.status?.running).length}</div></div>
      <div class="stat-card"><div class="label">Joueurs connectés</div><div class="value">${rows.reduce((a, r) => a + (r.status?.players_online || 0), 0)}</div></div>
    </div>
    <div class="card">
      <h2>Serveurs</h2>
      ${state.servers.length === 0 ? '<div class="empty-state">Aucun serveur pour le moment. Allez dans <b>Serveurs</b> pour en créer un.</div>' : `
      <table>
        <thead><tr><th>Nom</th><th>Type</th><th>Version</th><th>Statut</th><th>Joueurs</th><th>CPU</th><th>RAM</th><th></th></tr></thead>
        <tbody>
          ${rows.map(({ s, status }) => `
            <tr>
              <td><b>${escapeHtml(s.name)}</b> ${remoteTag(s)}</td>
              <td>${escapeHtml(loaderLabel(s))}</td>
              <td>${s.mc_version}</td>
              <td>${status?.running ? '<span class="badge badge-green">En ligne</span>' : '<span class="badge badge-red">Arrêté</span>'}</td>
              <td>${status?.players_online != null ? `${status.players_online}/${status.players_max}` : '—'}</td>
              <td>${status ? status.cpu_percent.toFixed(1) + '%' : '—'}</td>
              <td>${status ? status.mem_mb.toFixed(0) + ' Mo' : '—'}</td>
              <td>
                ${status?.running
                  ? (can("control", s) ? `<button class="btn-red" data-stop="${s.id}">Stop</button>` : "")
                  : (can("control", s) ? `<button class="btn-green" data-start="${s.id}">Start</button>` : "")}
              </td>
            </tr>`).join("")}
        </tbody>
      </table>`}
    </div>
  `;

  $$("[data-start]").forEach((b) => b.addEventListener("click", async () => {
    await api(`/servers/${b.dataset.start}/start`, { method: "POST" });
    toast("Démarrage du serveur…", "success");
    renderDashboard();
  }));
  $$("[data-stop]").forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog("Arrêter ce serveur ? Les joueurs connectés seront déconnectés.")) return;
    await api(`/servers/${b.dataset.stop}/stop`, { method: "POST" });
    toast("Arrêt demandé.", "success");
    renderDashboard();
  }));
  $$("[data-dismiss-alert]").forEach((b) => b.addEventListener("click", () => {
    const hidden = dismissedAlerts();
    hidden.push(b.dataset.dismissAlert);
    try { localStorage.setItem(ALERT_DISMISS_KEY, JSON.stringify(hidden.slice(-100))); } catch { /* stockage indisponible */ }
    b.closest(".card").remove();
  }));
}

// Where to create/import a server: here, or on a paired remote instance.
function hostingSelectHtml(id) {
  const targets = (state.remoteTargets || []).filter((x) => x.online);
  if (!targets.length) return "";
  return `<div class="form-row"><label>Héberger sur</label>
    <select id="${id}"><option value="">Cette machine (local)</option>${targets.map((x) => `<option value="${escapeHtml(x.label)}">${escapeHtml(x.label)} (${escapeHtml(x.host)})</option>`).join("")}</select>
    <div style="font-size:11px;color:var(--overlay0);margin-top:4px">Sur une machine distante, le chemin d'un dossier à importer est celui de <b>cette machine-là</b>.</div></div>`;
}
function hostingHeaders(id) {
  const v = $("#" + id)?.value;
  return v ? { "x-mcm-target": v } : {};
}

// ───────────────────────── servers (list + create wizard) ─────────────────────────

async function renderServers() {
  const content = $("#content");
  await refreshServerList();
  content.innerHTML = `
    <h1>${t('view.servers')}</h1>
    <div class="subtitle">Créez et gérez vos serveurs Minecraft.</div>
    <div class="toolbar">
      ${isAdmin() ? `<button class="btn-blue" id="new-server-btn">+ Nouveau serveur</button>
      <button class="btn-ghost" id="import-server-btn">${ico("folder-open")} Importer un serveur existant</button>
      <button class="btn-ghost" id="templates-btn">${ico("copy")} ${dcT("Server templates", "Modèles de serveur")}</button>` : ""}
    </div>
    <div id="server-list" class="grid"></div>
    <div id="wizard" class="card hidden"></div>
    <div id="import-form" class="card hidden"></div>
    <div id="tpl-form" class="card hidden"></div>
  `;
  const list = $("#server-list");
  if (state.servers.length === 0) {
    list.innerHTML = '<div class="empty-state">Aucun serveur. Cliquez sur "Nouveau serveur" pour commencer — MCManager télécharge et configure tout automatiquement.</div>';
  } else {
    const iconV = Date.now();
    list.innerHTML = state.servers.map((s) => `
      <div class="srv-card">
        <div class="srv-head">
          <span class="srv-icon">${serverIconImg(s, iconV)}</span>
          <div class="srv-title">
            <div class="srv-name" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</div>
            <div class="srv-sub">${escapeHtml(loaderLabel(s))} · ${escapeHtml(s.mc_version)}${isBedrock(s) ? ` · UDP ${s.port}` : ""}</div>
          </div>
          <details class="srv-menu">
            <summary aria-label="${dcT("More actions", "Plus d'actions")}">${ico("ellipsis-vertical")}</summary>
            <div class="srv-menu-pop">
              ${s.remote ? "" : `<button data-explorer="${s.id}">${ico("folder-open")} ${t('files.openExplorer')}</button>`}
              <button data-icon-edit="${s.id}">${ico("image")} ${dcT("Server icon…", "Icône du serveur…")}</button>
              <a href="/api/servers/${s.id}/files/export?path=" title="Télécharger tout le serveur en .zip (réimportable via « Importer un serveur existant »)">${ico("download")} ${dcT("Export (.zip)", "Exporter (.zip)")}</a>
              ${isAdmin() && !s.remote ? `<button data-tpl-save="${s.id}" title="${dcT("Save this server's configuration as a reusable template", "Enregistrer la configuration de ce serveur comme modèle réutilisable")}">${ico("copy")} ${dcT("Save as template", "Enregistrer comme modèle")}</button>` : ""}
              ${isAdmin() ? `<button class="danger" data-del="${s.id}">${ico("trash-2")} ${t('common.delete')}</button>` : ""}
            </div>
          </details>
        </div>
        ${s.remote || s.domain ? `<div class="srv-tags">
          ${s.remote ? remoteTag(s) : ""}
          ${s.domain ? `<span class="srv-domain" title="Domaine configuré dans l'onglet Réseau">${ico("globe")} ${escapeHtml(s.domain)}${s.public_port && s.public_port !== 25565 ? ":" + s.public_port : ""}</span>` : ""}
        </div>` : ""}
        <button class="btn-blue srv-open" data-open="${s.id}">${ico("terminal")} ${dcT("Open", "Ouvrir")}</button>
      </div>
    `).join("");
    // Une icône absente (404) laisse la place à une pastille avec l'initiale du serveur.
    $$(".srv-icon img", list).forEach((img) => img.addEventListener("error", () => {
      img.replaceWith(Object.assign(document.createElement("span"), { className: "srv-icon-fallback", textContent: (img.dataset.name || "?").trim().charAt(0).toUpperCase() || "?" }));
    }));
    $$("[data-icon-edit]").forEach((b) => b.addEventListener("click", () => {
      const srv = state.servers.find((x) => x.id === b.dataset.iconEdit);
      b.closest("details")?.removeAttribute("open");
      if (srv) openIconDialog(srv, () => renderServers());
    }));
    if (!window.__srvMenuClose) {
      window.__srvMenuClose = true;
      document.addEventListener("click", (e) => { $$(".srv-menu[open]").forEach((d) => { if (!d.contains(e.target)) d.removeAttribute("open"); }); }, true);
    }
    $$("[data-tpl-save]").forEach((b) => b.addEventListener("click", () => openTemplates(b.dataset.tplSave)));
    $$("[data-open]").forEach((b) => b.addEventListener("click", () => {
      state.currentServerId = b.dataset.open;
      $("#server-select").value = state.currentServerId;
      state.view = "console";
      $$(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === "console"));
      render();
    }));
    $$("[data-explorer]").forEach((b) => b.addEventListener("click", async () => {
      try {
        await api(`/servers/${b.dataset.explorer}/open-folder`, { method: "POST" });
      } catch {
        toast(t('files.explorerFailed'), "error");
      }
    }));
    $$("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      const rs = state.servers.find((x) => x.id === b.dataset.del);
      const where = rs?.remote ? ` sur la machine distante « ${rs.remote.label} »` : "";
      if (!await confirmDialog(`Supprimer définitivement ce serveur${where} et tous ses fichiers (y compris les sauvegardes) ?`)) return;
      const result = await api(`/servers/${b.dataset.del}`, { method: "DELETE" });
      if (result.warnings && result.warnings.length) {
        toast("Serveur retiré, mais : " + result.warnings.join(" / "), "error");
      } else {
        toast("Serveur supprimé (dossiers et sauvegardes inclus).", "success");
      }
      renderServers();
    }));
  }

  $("#new-server-btn")?.addEventListener("click", () => {
    $("#import-form").classList.add("hidden");
    openWizard();
  });
  $("#import-server-btn")?.addEventListener("click", () => {
    $("#wizard").classList.add("hidden");
    openImportForm();
  });
  $("#templates-btn")?.addEventListener("click", () => {
    $("#wizard").classList.add("hidden");
    $("#import-form").classList.add("hidden");
    openTemplates(null);
  });
}

// ───────────────────────── icône du serveur ─────────────────────────

function serverIconImg(srv, v = Date.now()) {
  return `<img src="/api/servers/${srv.id}/icon?v=${v}" data-name="${escapeHtml(srv.name)}" alt="" width="48" height="48">`;
}

// Le navigateur fait le travail d'image : recadrage au carré puis réduction en 64x64, exactement ce que le jeu attend.
async function imageFileToPng64(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(dcT("This file is not an image the browser can read.", "Ce fichier n'est pas une image lisible par le navigateur.")));
      el.src = url;
    });
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error(dcT("Empty image.", "Image vide."));
    const side = Math.min(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 64, 64);
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Conversion impossible"))), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}

function openIconDialog(srv, onChange) {
  const ov = document.createElement("div");
  ov.className = "login-overlay";
  ov.style.zIndex = 1100;
  ov.innerHTML = `<div class="login-box" role="dialog" aria-modal="true" style="width:min(460px,94vw)">
    <b>${dcT("Icon of", "Icône de")} « ${escapeHtml(srv.name)} »</b>
    <div style="display:flex;gap:14px;align-items:center">
      <span class="srv-icon big" id="ic-prev">${serverIconImg(srv)}</span>
      <p class="meta" style="margin:0">${dcT("Minecraft shows this 64×64 image next to the server in its list. Any image works: it is cropped to a square and resized for you.", "Minecraft affiche cette image 64×64 à côté du serveur dans sa liste. N'importe quelle image convient : elle est recadrée en carré et redimensionnée pour vous.")}</p>
    </div>
    <label class="btn-blue" style="cursor:pointer;text-align:center">${ico("upload")} ${dcT("Import an image…", "Importer une image…")}<input type="file" id="ic-file" accept="image/*" class="hidden"></label>
    <div class="form-row"><label>${dcT("Or grab the icon of another server (address)", "Ou récupérer l'icône d'un autre serveur (adresse)")}</label>
      <div style="display:flex;gap:8px"><input id="ic-addr" style="flex:1" placeholder="play.exemple.fr  ou  play.exemple.fr:25565"><button class="btn-ghost" id="ic-grab">${ico("download")} ${dcT("Grab", "Récupérer")}</button></div></div>
    <div style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap">
      <button class="btn-red" id="ic-del">${ico("trash-2")} ${dcT("Remove the icon", "Supprimer l'icône")}</button>
      <button class="btn-ghost" id="ic-close">${dcT("Close", "Fermer")}</button>
    </div></div>`;
  let changed = false;
  const close = () => { document.removeEventListener("keydown", onKey, true); ov.remove(); if (changed && onChange) onChange(); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const refreshPreview = () => {
    changed = true;
    $("#ic-prev", ov).innerHTML = serverIconImg(srv);
    $$("img", $("#ic-prev", ov)).forEach((img) => img.addEventListener("error", () => { img.replaceWith(Object.assign(document.createElement("span"), { className: "srv-icon-fallback", textContent: srv.name.trim().charAt(0).toUpperCase() || "?" })); }));
  };
  refreshPreview(); changed = false;
  $("#ic-close", ov).addEventListener("click", close);
  ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
  $("#ic-file", ov).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const blob = await imageFileToPng64(file);
      const res = await fetch(`/api/servers/${srv.id}/icon`, { method: "POST", headers: { "Content-Type": "image/png" }, body: blob });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
      toast(dcT("Icon updated. Restart the server for Minecraft to pick it up.", "Icône mise à jour. Redémarrez le serveur pour que Minecraft la prenne en compte."), "success");
      refreshPreview();
    } catch (err) { toast(err.message, "error"); }
    e.target.value = "";
  });
  $("#ic-grab", ov).addEventListener("click", async () => {
    try {
      const r = await api(`/servers/${srv.id}/icon/fetch`, { method: "POST", body: JSON.stringify({ address: $("#ic-addr", ov).value }), quiet: true });
      toast(dcT(`Icon grabbed from ${r.from}.`, `Icône récupérée depuis ${r.from}.`), "success");
      refreshPreview();
    } catch (err) { toast(err.message, "error"); }
  });
  $("#ic-del", ov).addEventListener("click", async () => {
    try { await api(`/servers/${srv.id}/icon`, { method: "DELETE" }); toast(dcT("Icon removed.", "Icône supprimée."), "success"); refreshPreview(); } catch { /* toast */ }
  });
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(ov);
}

// Modèles de serveur : enregistrer la configuration d'un serveur (plugins, réglages, éventuellement le monde) puis en créer d'autres en un clic.
async function openTemplates(saveServerId) {
  const box = $("#tpl-form");
  box.classList.remove("hidden");
  const list = await api("/templates", { quiet: true }).catch(() => []);
  const src = saveServerId ? state.servers.find((x) => x.id === saveServerId) : null;
  box.innerHTML = `<h2>${ico("copy")} ${dcT("Server templates", "Modèles de serveur")}</h2>
    <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">${dcT("A template keeps a server's settings, server.properties, plugins/mods and configuration (never logs). Creating from a template needs no download.", "Un modèle conserve les réglages d'un serveur, son server.properties, ses plugins/mods et leur configuration (jamais les journaux). Créer depuis un modèle ne télécharge rien.")}</p>
    ${src ? `<div class="form-grid">
      <div class="form-row"><label>${dcT("Save “" + src.name + "” as a template", "Enregistrer « " + src.name + " » comme modèle")}</label><input id="tpl-name" value="${escapeHtml(src.name)}" maxlength="80"></div>
      <div class="form-row"><label>${dcT("Description (optional)", "Description (facultative)")}</label><input id="tpl-desc" maxlength="300"></div>
    </div>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="tpl-world" style="width:auto"> ${dcT("Include the world (the server must be stopped)", "Inclure le monde (le serveur doit être arrêté)")}</label>
    <button class="btn-green" id="tpl-save">${dcT("Save the template", "Enregistrer le modèle")}</button><hr style="margin:14px 0;border:0;border-top:1px solid var(--border)">` : ""}
    ${list.length ? `<table><thead><tr><th>${dcT("Template", "Modèle")}</th><th>${dcT("Server", "Serveur")}</th><th>RAM</th><th>${dcT("Size", "Taille")}</th><th>${dcT("New server", "Nouveau serveur")}</th><th></th></tr></thead><tbody>
      ${list.map((m) => `<tr>
        <td><b>${escapeHtml(m.name)}</b>${m.include_world ? ` <span class="badge badge-blue">${dcT("with world", "avec monde")}</span>` : ""}<div style="font-size:12px;color:var(--text-dim)">${escapeHtml(m.description || "")}</div></td>
        <td>${m.loader.toUpperCase()} ${escapeHtml(m.mc_version)}</td><td>${m.xmx_mb} Mo</td><td>${humanSize(m.size_bytes)}</td>
        <td style="white-space:nowrap"><input data-tpl-new="${m.id}" placeholder="${dcT("name", "nom")}" style="width:130px"> <input data-tpl-port="${m.id}" placeholder="${dcT("port (auto)", "port (auto)")}" style="width:100px"> <button class="btn-blue btn-sm" data-tpl-create="${m.id}">${dcT("Create", "Créer")}</button></td>
        <td><button class="btn-red btn-sm" data-tpl-del="${m.id}">${t('common.delete')}</button></td></tr>`).join("")}</tbody></table>`
      : `<div class="empty-state">${dcT("No template yet. Use the “Template” button on a server card.", "Aucun modèle. Utilisez le bouton « Modèle » sur la carte d'un serveur.")}</div>`}`;
  $("#tpl-save")?.addEventListener("click", async () => {
    try {
      await api("/templates", { method: "POST", body: JSON.stringify({ server_id: saveServerId, name: $("#tpl-name").value, description: $("#tpl-desc").value, include_world: $("#tpl-world").checked }) });
      toast(dcT("Template saved.", "Modèle enregistré."), "success");
      openTemplates(null);
    } catch (e) { toast(e.message, "error"); }
  });
  $$("[data-tpl-create]").forEach((b) => b.addEventListener("click", async () => {
    const id = b.dataset.tplCreate, name = $(`[data-tpl-new="${id}"]`).value.trim(), port = parseInt($(`[data-tpl-port="${id}"]`).value, 10);
    if (!name) { toast(dcT("Give the new server a name.", "Donnez un nom au nouveau serveur."), "error"); return; }
    try {
      await api(`/templates/${id}/create`, { method: "POST", body: JSON.stringify({ name, port: Number.isInteger(port) ? port : null }) });
      toast(dcT("Server created from the template.", "Serveur créé depuis le modèle."), "success");
      renderServers();
    } catch (e) { toast(e.message, "error"); }
  }));
  $$("[data-tpl-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog(dcT("Delete this template? Servers already created from it are not affected.", "Supprimer ce modèle ? Les serveurs déjà créés ne sont pas touchés."))) return;
    await api(`/templates/${b.dataset.tplDel}`, { method: "DELETE" });
    openTemplates(null);
  }));
}

async function openImportForm() {
  const form = $("#import-form");
  form.classList.remove("hidden");
  form.innerHTML = `
    <h2>Importer un serveur existant</h2>
    <div class="subtitle">Deux façons : envoyer une archive .zip (le serveur est copié dans MCManager), ou indiquer un dossier déjà présent sur la machine choisie (il est utilisé sur place).</div>
    <div class="form-grid">
      ${hostingSelectHtml("i-host")}
      <div class="form-row"><label>Nom</label><input id="i-name" placeholder="Mon serveur importé"></div>
      <div class="form-row">
        <label>Type de serveur</label>
        <select id="i-loader">
          <option value="vanilla">Vanilla</option>
          <option value="paper" selected>Paper</option>
          <option value="purpur">Purpur</option>
          <option value="spigot">Spigot</option>
          <option value="fabric">Fabric</option>
          <option value="quilt">Quilt</option>
          <option value="forge">Forge</option>
          <option value="neoforge">NeoForge</option>
          <optgroup label="Bedrock Edition">
            <option value="bedrock">Bedrock — serveur officiel</option>
            <option value="bedrockpreview">Bedrock — Preview</option>
            <option value="pocketmine">PocketMine-MP</option>
            <option value="nukkit">Nukkit</option>
          </optgroup>
        </select>
      </div>
      <div class="form-row"><label>Version de Minecraft</label><input id="i-version" placeholder="1.21.11"></div>
      <div class="form-row"><label>Archive .zip du serveur <span style="color:var(--overlay0)">(depuis votre ordinateur : export MCManager, sauvegarde, dossier zippé)</span></label><input id="i-zip" type="file" accept=".zip"></div>
      <div class="form-row"><label>…ou dossier du serveur (chemin absolu sur la machine choisie)</label><input id="i-path" placeholder="/home/moi/serveurs/survie"></div>
      <div class="form-row"><label>Nom du .jar (optionnel, auto-détecté sinon)</label><input id="i-jar" placeholder="server.jar"></div>
      <div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input id="i-autorestart" type="checkbox" style="width:auto"> Redémarrage automatique en cas de crash</label></div>
    </div>
    <button class="btn-green" id="i-submit">Importer</button>
    <span id="i-status" style="margin-left:12px;color:var(--subtext1)"></span>
  `;
  $("#i-submit").addEventListener("click", async () => {
    const status = $("#i-status");
    $("#i-submit").disabled = true;
    try {
      const zipFile = $("#i-zip").files[0];
      if (zipFile) {
        // Import depuis une archive : envoi multipart, le serveur est créé dans le dossier de données.
        status.textContent = "Envoi de l'archive…";
        const fd = new FormData();
        fd.append("name", $("#i-name").value || zipFile.name.replace(/\.zip$/i, ""));
        fd.append("loader", $("#i-loader").value);
        fd.append("mc_version", $("#i-version").value);
        fd.append("file", zipFile);
        const res = await fetch("/api/servers/import-zip", { method: "POST", headers: hostingHeaders("i-host"), body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
        toast(`Serveur "${data.name}" importé depuis l'archive !`, "success");
        await refreshServerList();
        renderServers();
        return;
      }
      const body = {
        name: $("#i-name").value || "Serveur importé",
        loader: $("#i-loader").value,
        mc_version: $("#i-version").value,
        folder_path: $("#i-path").value,
        jar_name: $("#i-jar").value || null,
        auto_restart: $("#i-autorestart").checked,
      };
      const server = await api("/servers/import", { method: "POST", headers: hostingHeaders("i-host"), body: JSON.stringify(body) });
      toast(`Serveur "${server.name}" importé !`, "success");
      renderServers();
    } catch (e) {
      status.textContent = "Échec : " + e.message;
    } finally {
      $("#i-submit").disabled = false;
    }
  });
}

async function openWizard() {
  const wizard = $("#wizard");
  wizard.classList.remove("hidden");
  wizard.innerHTML = `
    <h2>Nouveau serveur</h2>
    ${hostingSelectHtml("w-host")}
    <div class="form-row">
      <label>Nom du serveur</label>
      <input id="w-name" placeholder="Mon super serveur">
    </div>
    <div class="form-grid">
      <div class="form-row">
        <label>${dcT("Edition of Minecraft", "Édition de Minecraft")}</label>
        <select id="w-edition">
          <option value="java">Java Edition (PC — Windows, macOS, Linux)</option>
          <option value="bedrock">Bedrock Edition (mobile, console, Windows 10/11)</option>
        </select>
      </div>
      <div class="form-row">
        <label>Type de serveur</label>
        <select id="w-loader"></select>
      </div>
      <div class="form-row">
        <label>Version de Minecraft</label>
        <select id="w-version"><option>Chargement…</option></select>
      </div>
      <div class="form-row" id="w-build-row">
        <label>Build / version du loader (optionnel)</label>
        <select id="w-build"><option value="">Dernière stable (recommandé)</option></select>
      </div>
      <div class="form-row">
        <label>RAM minimum (Mo)</label>
        <input id="w-xms" type="number" value="1024">
      </div>
      <div class="form-row">
        <label>RAM maximum (Mo)</label>
        <input id="w-xmx" type="number" value="2048">
      </div>
      <div class="form-row">
        <label id="w-port-label">Port</label>
        <input id="w-port" type="number" value="25565">
      </div>
      <div class="form-row">
        <label style="display:flex;align-items:center;gap:8px;margin-top:20px">
          <input id="w-eula" type="checkbox" style="width:auto"> <span id="w-eula-text">J'accepte l'EULA Minecraft (mojang.com/eula)</span>
        </label>
      </div>
    </div>
    <div id="w-bedrock-note" class="hidden" style="margin:6px 0 12px;padding:10px 12px;border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:var(--radius);font-size:13px;color:var(--text-dim)"></div>
    <details style="margin:6px 0 16px">
      <summary style="cursor:pointer;color:var(--subtext1);font-size:13px">Options avancées</summary>
      <div class="form-grid" style="margin-top:12px">
        <div class="form-row">
          <label style="display:flex;align-items:center;gap:8px">
            <input id="w-aikar" type="checkbox" style="width:auto"> Flags de performance (Aikar) — recommandé pour Paper/Purpur/Spigot
          </label>
        </div>
        <div class="form-row">
          <label style="display:flex;align-items:center;gap:8px">
            <input id="w-autorestart" type="checkbox" style="width:auto"> Redémarrage automatique en cas de crash
          </label>
        </div>
        <div class="form-row">
          <label>Sauvegarde automatique (minutes, vide = désactivé)</label>
          <input id="w-autobackup" type="number" placeholder="ex: 60">
        </div>
        <div class="form-row">
          <label id="w-extraargs-label">Arguments JVM additionnels (séparés par des espaces)</label>
          <input id="w-extraargs" placeholder="ex: -Dfile.encoding=UTF-8">
        </div>
      </div>
    </details>
    <button class="btn-green" id="w-create">Créer le serveur</button>
    <span id="w-status" style="margin-left:12px;color:var(--subtext1)"></span>
  `;

  const loaderSel = $("#w-loader");
  const versionSel = $("#w-version");
  const buildSel = $("#w-build");
  const buildRow = $("#w-build-row");

  const LOADERS_WITH_BUILDS = ["paper", "purpur", "fabric", "quilt", "forge"];

  // Édition Java ou Bedrock : la liste des types, le port par défaut (TCP 25565 / UDP 19132), la mémoire et l'EULA changent.
  const LOADERS = {
    java: [["vanilla", "Vanilla (officiel Mojang)"], ["paper", "Paper (plugins, performant — recommandé)"], ["purpur", "Purpur (Paper + options avancées)"], ["spigot", "Spigot"],
           ["fabric", "Fabric (mods, léger)"], ["quilt", "Quilt (mods, fork moderne de Fabric)"], ["forge", "Forge (mods)"], ["neoforge", "NeoForge (mods, successeur de Forge)"]],
    bedrock: [["bedrock", dcT("Official Bedrock Dedicated Server (Mojang) — recommended", "Serveur dédié officiel Bedrock (Mojang) — recommandé")],
              ["bedrockpreview", dcT("Official server — Preview (beta versions)", "Serveur officiel — Preview (versions bêta)")],
              ["pocketmine", dcT("PocketMine-MP (plugins in PHP, runs on ARM)", "PocketMine-MP (plugins en PHP, tourne sur ARM)")],
              ["nukkit", dcT("Nukkit (plugins in Java, runs on ARM)", "Nukkit (plugins en Java, tourne sur ARM)")]],
  };
  const editionSel = $("#w-edition");
  function applyEdition() {
    const ed = editionSel.value, bed = ed === "bedrock";
    loaderSel.innerHTML = LOADERS[ed].map(([v, l], i) => `<option value="${v}" ${(bed ? i === 0 : v === "paper") ? "selected" : ""}>${escapeHtml(l)}</option>`).join("");
    $("#w-port").value = bed ? 19132 : 25565;
    $("#w-port-label").textContent = bed ? "Port (UDP)" : "Port";
    $("#w-eula-text").textContent = bed ? dcT("I accept the Minecraft End User License Agreement and Privacy Policy (minecraft.net/eula)", "J'accepte le contrat de licence et la politique de confidentialité de Minecraft (minecraft.net/eula)") : "J'accepte l'EULA Minecraft (mojang.com/eula)";
    $("#w-aikar").closest(".form-row").classList.toggle("hidden", bed);
    $("#w-extraargs-label").textContent = bed ? dcT("Additional arguments (space separated)", "Arguments additionnels (séparés par des espaces)") : "Arguments JVM additionnels (séparés par des espaces)";
    updateBedrockFields();
  }
  // Mémoire : réglable pour Java et Nukkit (JVM) ; sans objet pour le serveur officiel (binaire natif) et PocketMine (PHP).
  function updateBedrockFields() {
    const l = loaderSel.value, noRam = l === "bedrock" || l === "bedrockpreview" || l === "pocketmine";
    $("#w-xms").closest(".form-row").classList.toggle("hidden", noRam);
    $("#w-xmx").closest(".form-row").classList.toggle("hidden", noRam);
    const note = $("#w-bedrock-note");
    const notes = {
      bedrock: dcT("The official server is a native program from Mojang: x86_64 only (Windows, Linux — not ARM / Raspberry Pi, not macOS). Players connect over UDP; open port 19132 (UDP). Hot backups are safe (save hold).", "Le serveur officiel est un programme natif de Mojang : x86_64 uniquement (Windows, Linux — pas ARM / Raspberry Pi, pas macOS). Les joueurs se connectent en UDP ; ouvrez le port 19132 (UDP). Les sauvegardes à chaud sont sûres (save hold)."),
      bedrockpreview: dcT("Preview versions are betas and may break worlds: use a separate world. Same platform limits as the official server.", "Les versions Preview sont des bêtas qui peuvent abîmer un monde : utilisez un monde à part. Mêmes limites de plateforme que le serveur officiel."),
      pocketmine: dcT("PocketMine-MP needs PHP 8 with the pmmpthread extension: MCManager downloads the official PHP binaries for you when yours is not suitable. Works on ARM. Plugins are .phar files.", "PocketMine-MP exige PHP 8 avec l'extension pmmpthread : MCManager télécharge pour vous les binaires PHP officiels si le vôtre ne convient pas. Fonctionne sur ARM. Les plugins sont des fichiers .phar."),
      nukkit: dcT("Nukkit is a community server written in Java (Java 17+ recommended). Works on ARM. Fewer vanilla features than the official server.", "Nukkit est un serveur communautaire écrit en Java (Java 17+ conseillé). Fonctionne sur ARM. Moins de fonctions vanilla que le serveur officiel."),
    };
    note.textContent = notes[l] || "";
    note.classList.toggle("hidden", !notes[l]);
  }
  applyEdition();
  editionSel.addEventListener("change", async () => { applyEdition(); await loadVersions(); });
  loaderSel.addEventListener("change", updateBedrockFields);

  async function loadBuilds() {
    if (!LOADERS_WITH_BUILDS.includes(loaderSel.value) || !versionSel.value) {
      buildRow.classList.add("hidden");
      return;
    }
    buildRow.classList.remove("hidden");
    buildSel.innerHTML = '<option value="">Dernière stable (recommandé)</option>';
    try {
      const builds = await api(`/loaders/${loaderSel.value}/builds?version=${encodeURIComponent(versionSel.value)}`, { quiet: true });
      buildSel.innerHTML += builds.map((b) => `<option value="${escapeHtml(b.value)}">${escapeHtml(b.label)}</option>`).join("");
    } catch { /* garde juste l'option par défaut */ }
  }

  async function loadVersions() {
    versionSel.innerHTML = "<option>Chargement…</option>";
    let versions;
    try { versions = await api(`/loaders/${loaderSel.value}/versions`, { quiet: true }); }
    catch (e) {
      // Hors ligne ou source injoignable : on le dit dans la liste au lieu de laisser « Chargement… » et une erreur muette.
      versionSel.innerHTML = `<option value="">${dcT("Version list unavailable — check your connection", "Liste des versions indisponible — vérifiez la connexion")}</option>`;
      $("#w-status").textContent = String(e?.message || e);
      buildRow.classList.add("hidden");
      return;
    }
    $("#w-status").textContent = "";
    versionSel.innerHTML = versions.map((v) => `<option value="${v}">${v}</option>`).join("");
    await loadBuilds();
  }
  loaderSel.addEventListener("change", loadVersions);
  versionSel.addEventListener("change", loadBuilds);
  await loadVersions();

  $("#w-create").addEventListener("click", async () => {
    if (!$("#w-eula").checked) {
      toast("Vous devez accepter l'EULA Minecraft pour continuer.", "error");
      return;
    }
    const status = $("#w-status");
    status.textContent = "Téléchargement et configuration en cours (cela peut prendre une minute)…";
    $("#w-create").disabled = true;
    try {
      const extraArgs = $("#w-extraargs").value.trim();
      const autoBackup = $("#w-autobackup").value.trim();
      const body = {
        name: $("#w-name").value || "Nouveau serveur",
        loader: loaderSel.value,
        mc_version: versionSel.value,
        loader_version: buildSel.value || null,
        xms_mb: parseInt($("#w-xms").value, 10) || 1024,
        xmx_mb: parseInt($("#w-xmx").value, 10) || 2048,
        port: parseInt($("#w-port").value, 10),
        eula_accepted: true,
        aikar_flags: $("#w-aikar").checked,
        auto_restart: $("#w-autorestart").checked,
        extra_args: extraArgs ? extraArgs.split(/\s+/) : [],
        auto_backup_minutes: autoBackup ? parseInt(autoBackup, 10) : null,
      };
      const server = await api("/servers", { method: "POST", headers: hostingHeaders("w-host"), body: JSON.stringify(body) });
      toast(`Serveur "${server.name}" créé !`, "success");
      state.currentServerId = server.id;
      renderServers();
    } catch (e) {
      status.textContent = "Échec : " + e.message;
    } finally {
      $("#w-create").disabled = false;
    }
  });
}

// ───────────────────────── console ─────────────────────────

function renderConsole() {
  const s = currentServer();
  const content = $("#content");
  content.innerHTML = `
    <h1>${t('view.console')} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">${escapeHtml(loaderLabel(s))} · ${s.mc_version} · port ${s.port}${isBedrock(s) ? " (UDP)" : ""}</div>
    <div class="toolbar">
      ${can("control") ? `<button class="btn-green" id="c-start">${ico("play")} Démarrer</button>
      <button class="btn-yellow" id="c-restart">${ico("rotate-cw")} Redémarrer</button>
      <button class="btn-red" id="c-stop">${ico("square")} Arrêter</button>
      <button class="btn-ghost" id="c-kill">${ico("x")} Forcer l'arrêt</button>` : ""}
      ${can("console") ? `<button class="btn-ghost" id="c-clear">${ico("eraser")} Effacer la console</button>
      <button class="btn-ghost" id="c-debug">${ico("stethoscope")} Diagnostiquer un crash</button>` : `<span class="badge">${ico("eye")} ${dcT("Read-only", "Lecture seule")}</span>`}
    </div>
    <div class="console" id="console-out"></div>
    <div class="console-input-row console-input-row-multiline">
      <textarea id="console-cmd" rows="3" placeholder="Une commande par ligne (ex: give Steve diamond_sword{...} 1). Entrée = nouvelle ligne, Ctrl+Entrée ou le bouton = tout exécuter."></textarea>
      <div class="console-input-actions">
        <button class="btn-blue" id="console-send">${ico("play")} Exécuter</button>
        <span class="meta" id="console-line-count"></span>
      </div>
    </div>
  `;
  applyConsoleAppearance();

  const out = $("#console-out");
  function appendLine(line) {
    const atBottom = out.scrollTop + out.clientHeight >= out.scrollHeight - 30;
    const row = document.createElement("div");
    row.innerHTML = consoleLineToHtml(line);
    out.appendChild(row);
    if (atBottom) out.scrollTop = out.scrollHeight;
  }

  if (state.ws) { state.ws.close(); state.ws = null; }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/api/servers/${s.id}/ws`);
  ws.onmessage = (ev) => appendLine(ev.data);
  ws.onerror = () => {};
  state.ws = ws;

  // Commands that stop/restart the server are dangerous to send by accident
  // (fat-fingering "stop" while trying to type a chat message loses the
  // whole session) - confirm before actually sending them.
  const DANGEROUS_COMMANDS = ["stop", "end", "shutdown", "restart", "reload", "reload confirm"];

  async function sendOne(cmd) {
    if (DANGEROUS_COMMANDS.includes(cmd.toLowerCase())) {
      if (!await confirmDialog(`Cette commande ("${cmd}") va arrêter ou recharger le serveur. Confirmer ?`)) return false;
    }
    if (ws.readyState === 1) ws.send(cmd);
    else await api(`/servers/${s.id}/command`, { method: "POST", body: JSON.stringify({ cmd }) });
    return true;
  }

  // Runs every non-empty line as its own command, in order. A small delay
  // between each keeps them in the right sequence on the server side
  // (console commands are processed one at a time; firing them all at once
  // with no gap risks them arriving out of order over the stdin pipe).
  async function sendAll() {
    const input = $("#console-cmd");
    const lines = input.value.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    for (const line of lines) {
      const ok = await sendOne(line);
      if (!ok) continue; // a dangerous command the user declined - skip it, keep going with the rest
      await new Promise((r) => setTimeout(r, 150));
    }
    input.value = "";
    updateLineCount();
  }

  function updateLineCount() {
    const n = $("#console-cmd").value.split("\n").map((l) => l.trim()).filter(Boolean).length;
    $("#console-line-count").textContent = n > 1 ? `${n} commandes` : "";
  }

  if (!can("console")) {
    // Lecture seule : on voit la console en direct mais on ne peut pas taper (le serveur le refuserait aussi).
    $("#console-cmd").disabled = true;
    $("#console-cmd").placeholder = dcT("Read-only: your access level does not allow sending commands.", "Lecture seule : votre niveau d'accès ne permet pas d'envoyer des commandes.");
    $("#console-send").disabled = true;
  }
  $("#console-send").addEventListener("click", sendAll);
  $("#console-cmd").addEventListener("input", updateLineCount);
  $("#console-cmd").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      sendAll();
    }
  });

  $("#c-start")?.addEventListener("click", async () => { await api(`/servers/${s.id}/start`, { method: "POST" }); toast("Démarrage…", "success"); });
  $("#c-stop")?.addEventListener("click", async () => {
    if (!await confirmDialog("Arrêter ce serveur ? Les joueurs connectés seront déconnectés.")) return;
    await api(`/servers/${s.id}/stop`, { method: "POST" }); toast("Arrêt demandé.", "success");
  });
  $("#c-kill")?.addEventListener("click", async () => { if (await confirmDialog("Forcer l'arrêt immédiat ? Risque de corruption du monde en cours de sauvegarde.")) { await api(`/servers/${s.id}/kill`, { method: "POST" }); } });
  $("#c-restart")?.addEventListener("click", async () => {
    if (!await confirmDialog("Redémarrer ce serveur ? Les joueurs connectés seront déconnectés puis pourront se reconnecter.")) return;
    try { await api(`/servers/${s.id}/stop`, { method: "POST" }); } catch {}
    setTimeout(async () => { try { await api(`/servers/${s.id}/start`, { method: "POST" }); toast("Redémarrage…", "success"); } catch {} }, 4000);
  });

  // Automated crash triage: disables every mod/plugin, confirms a bare boot
  // works, then re-enables them one at a time to isolate a culprit. Takes a
  // while (one full boot attempt per addon) - progress streams live into
  // this same console via the WebSocket above, the toast at the end just
  // gives the final verdict.
  $("#c-debug")?.addEventListener("click", async () => {
    if (!await confirmDialog(
      "Ce diagnostic va arrêter le serveur s'il tourne, désactiver temporairement tous les mods/plugins, " +
      "puis les tester un par un en redémarrant le serveur à chaque fois (ça peut prendre plusieurs minutes). " +
      "Tout sera remis dans l'état d'origine à la fin. Continuer ?"
    )) return;
    const btn = $("#c-debug");
    btn.disabled = true;
    btn.textContent = "Diagnostic en cours… (voir la console)";
    try {
      const report = await api(`/servers/${s.id}/debug/crash-diagnostic`, { method: "POST" });
      const isProblem = report.culprits.length || !report.baseline_ok || report.combo_suspect;
      toast(report.summary, isProblem ? "error" : "success");
    } catch (e) {
      toast(e.message || "Échec du diagnostic.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Diagnostiquer un crash";
    }
  });
  $("#c-clear")?.addEventListener("click", async () => {
    await api(`/servers/${s.id}/console/clear`, { method: "POST" });
    out.textContent = "";
  });
}

// ───────────────────────── files ─────────────────────────
//
// Explorateur complet : chemin cliquable, renommer / déplacer / copier / supprimer / télécharger (fichier ou dossier),
// création de dossiers et de fichiers, sélection multiple, aperçu des images, éditeur avec limite de taille réglable
// et lecture de la fin des très gros fichiers. Tout passe par l'API du serveur : ça fonctionne donc à l'identique
// sur un serveur Minecraft hébergé par une machine distante (où l'explorateur de fichiers du système est inutilisable).

const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"];
const extOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");
const isImageName = (n) => IMAGE_EXT.includes(extOf(n));
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
const rawUrl = (id, p, download) => `/api/servers/${id}/files/raw?path=${encodeURIComponent(p)}${download ? "&download=1" : ""}`;
const fmtMtime = (sec) => { try { return sec ? new Date(sec * 1000).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : ""; } catch { return ""; } };
function copyName(name, taken) {
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let candidate = `${base} - copie${ext}`, i = 2;
  while (taken.has(candidate)) candidate = `${base} - copie ${i++}${ext}`;
  return candidate;
}

async function renderFiles(path = "") {
  const s = currentServer();
  state.currentPath = path;
  const content = $("#content");
  let entries = [];
  try { entries = await api(`/servers/${s.id}/files?path=${encodeURIComponent(path)}`); } catch { /* le toast explique ; on affiche un dossier vide */ }
  const names = new Set(entries.map((e) => e.name));
  const sizes = Object.fromEntries(entries.map((e) => [e.name, e.size_bytes]));
  const selected = new Set();
  let dirty = false;

  const parts = path ? path.split("/") : [];
  const crumbs = `<button class="crumb" data-p="">${ico("folder")} serveur</button>` + parts.map((seg, i) => `<span class="sep">›</span><button class="crumb" data-p="${escapeHtml(parts.slice(0, i + 1).join("/"))}">${escapeHtml(seg)}</button>`).join("");
  const absolute = s.folder ? `${s.folder}${path ? (s.folder.includes("\\") ? "\\" : "/") + path.replace(/\//g, s.folder.includes("\\") ? "\\" : "/") : ""}` : "";

  content.innerHTML = `
    <h1>${t('view.files')} — ${escapeHtml(s.name)}</h1>
    <div class="pathbar-row">
      <div class="pathbar" id="f-path" aria-label="Chemin actuel">${crumbs}</div>
      <button class="btn-ghost btn-sm" id="f-copy-path" title="${dcT("Copy the path", "Copier le chemin")}">${ico("copy")}</button>
    </div>
    ${absolute ? `<div class="subtitle" style="font-family:var(--font-mono);font-size:12px;word-break:break-all">${dcT("On the machine", "Sur la machine")}${s.remote ? ` « ${escapeHtml(s.remote.label)} »` : ""} : ${escapeHtml(absolute)}</div>` : ""}
    <div class="toolbar">
      ${path ? `<button class="btn-ghost" id="f-up">${ico("arrow-up")} ${dcT("Parent folder", "Dossier parent")}</button>` : ""}
      <button class="btn-ghost" id="f-newfile">${ico("plus")} ${dcT("New file", "Nouveau fichier")}</button>
      <button class="btn-ghost" id="f-newdir">${ico("plus")} ${dcT("New folder", "Nouveau dossier")}</button>
      <label class="btn-ghost" style="cursor:pointer">${ico("upload")} ${dcT("Upload files", "Envoyer des fichiers")}<input type="file" id="f-upload" class="hidden" multiple></label>
      <label class="btn-ghost" style="cursor:pointer">${ico("package")} ${dcT("Import a .zip", "Importer une archive .zip")}<input type="file" id="f-import" accept=".zip" class="hidden"></label>
      <button class="btn-ghost" id="f-export">${ico("download")} ${dcT("Export", "Exporter")} ${path ? dcT("this folder", "ce dossier") : dcT("the whole server", "tout le serveur")} (.zip)</button>
      ${s.remote ? "" : `<button class="btn-ghost" id="f-explorer">${ico("folder-open")} ${t('files.openExplorer')}</button>`}
      <button class="btn-ghost" id="f-refresh" title="${dcT("Refresh", "Actualiser")}">${ico("refresh-cw")}</button>
    </div>
    <div class="toolbar hidden" id="f-bulk">
      <b id="f-bulk-count"></b>
      <button class="btn-ghost" data-bulk="move">${ico("move-horizontal")} ${dcT("Move", "Déplacer")}</button>
      <button class="btn-ghost" data-bulk="copy">${ico("copy")} ${dcT("Copy", "Copier")}</button>
      <button class="btn-red" data-bulk="del">${ico("trash-2")} ${t('common.delete')}</button>
      <button class="btn-ghost" data-bulk="none">${dcT("Clear selection", "Tout désélectionner")}</button>
    </div>
    <div class="file-browser">
      <div class="file-list" id="file-list"></div>
      <div class="file-editor hidden" id="file-editor"></div>
    </div>
  `;

  const list = $("#file-list");
  let thumbs = 0;
  list.innerHTML = entries.map((e) => {
    const p = joinPath(path, e.name);
    let lead = e.is_dir ? ico("folder") : ico("file-text");
    if (!e.is_dir && isImageName(e.name) && e.size_bytes <= 1_500_000 && thumbs++ < 60) lead = `<img class="f-thumb" loading="lazy" alt="" src="${rawUrl(s.id, p)}">`;
    else if (!e.is_dir && isImageName(e.name)) lead = ico("image");
    return `
    <div class="file-row" data-name="${escapeHtml(e.name)}" data-dir="${e.is_dir}">
      <input type="checkbox" class="f-sel" aria-label="${dcT("Select", "Sélectionner")} ${escapeHtml(e.name)}">
      <span class="f-main">${lead} <span class="f-name">${escapeHtml(e.name)}</span></span>
      <span class="f-size">${e.is_dir ? "" : humanSize(e.size_bytes)}</span>
      <span class="f-date">${fmtMtime(e.modified)}</span>
      <span class="f-actions">
        <button class="icon-btn" data-act="rename" title="${dcT("Rename", "Renommer")}">${ico("pencil")}</button>
        <button class="icon-btn" data-act="move" title="${dcT("Move", "Déplacer")}">${ico("move-horizontal")}</button>
        <button class="icon-btn" data-act="copy" title="${dcT("Copy", "Copier")}">${ico("copy")}</button>
        <button class="icon-btn" data-act="dl" title="${e.is_dir ? dcT("Download as .zip", "Télécharger en .zip") : dcT("Download", "Télécharger")}">${ico("download")}</button>
        <button class="icon-btn danger" data-act="del" title="${t('common.delete')}">${ico("trash-2")}</button>
      </span>
    </div>`;
  }).join("") || `<div class="empty-state">${dcT("Empty folder.", "Dossier vide.")}</div>`;

  const go = async (p) => { if (dirty && !await confirmDialog(dcT("Discard unsaved changes?", "Abandonner les modifications non enregistrées ?"))) return; renderFiles(p); };
  const refresh = () => { dirty = false; renderFiles(path); };

  $$(".crumb", $("#f-path")).forEach((b) => b.addEventListener("click", () => go(b.dataset.p)));
  $("#f-copy-path").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText("/" + path); toast(dcT("Path copied.", "Chemin copié."), "success"); } catch { toast("/" + path, "info"); }
  });
  $("#f-up")?.addEventListener("click", () => go(parts.slice(0, -1).join("/")));
  $("#f-refresh").addEventListener("click", refresh);

  // ── sélection multiple ──
  function updateBulk() {
    $("#f-bulk").classList.toggle("hidden", selected.size === 0);
    $("#f-bulk-count").textContent = dcT(`${selected.size} selected`, `${selected.size} sélectionné(s)`);
    $$(".file-row", list).forEach((r) => { const on = selected.has(r.dataset.name); r.classList.toggle("selected", on); const c = $(".f-sel", r); if (c) c.checked = on; });
  }
  list.addEventListener("change", (e) => {
    const row = e.target.closest(".file-row");
    if (!row || !e.target.classList.contains("f-sel")) return;
    e.target.checked ? selected.add(row.dataset.name) : selected.delete(row.dataset.name);
    updateBulk();
  });

  // ── actions sur un ou plusieurs éléments ──
  async function doMove(items, copy) {
    const verb = copy ? dcT("Copy", "Copier") : dcT("Move", "Déplacer");
    const title = items.length === 1 ? `${verb} « ${items[0]} » ${dcT("to…", "vers…")}` : `${verb} ${items.length} ${dcT("items to…", "éléments vers…")}`;
    const disabled = items.filter((n) => entries.find((e) => e.name === n)?.is_dir).map((n) => joinPath(path, n));
    const dest = await pickFolder(s.id, path, { title, confirmLabel: dcT(`${verb} here`, `${verb} ici`), disabledPaths: copy ? [] : disabled });
    if (dest === null) return;
    let ok = 0, failed = [];
    for (const name of items) {
      const from = joinPath(path, name);
      let target = name;
      if (dest === path) { if (!copy) continue; target = copyName(name, names); }
      try {
        await api(`/servers/${s.id}/files/${copy ? "copy" : "move"}`, { method: "POST", body: JSON.stringify({ from, to: joinPath(dest, target) }), quiet: true });
        ok++;
      } catch (err) { failed.push(`${name} : ${err.message}`); }
    }
    if (ok) toast(copy ? dcT(`${ok} item(s) copied.`, `${ok} élément(s) copié(s).`) : dcT(`${ok} item(s) moved.`, `${ok} élément(s) déplacé(s).`), "success");
    if (failed.length) toast(failed.join("\n"), "error");
    refresh();
  }
  async function doDelete(items) {
    const msg = items.length === 1 ? dcT(`Delete “${items[0]}” permanently?`, `Supprimer « ${items[0]} » définitivement ?`) : dcT(`Delete ${items.length} items permanently?`, `Supprimer ${items.length} éléments définitivement ?`);
    if (!await confirmDialog(msg + "\n" + dcT("This cannot be undone.", "Cette action est irréversible."), { confirmLabel: t('common.delete') })) return;
    let failed = [];
    for (const name of items) {
      try { await api(`/servers/${s.id}/files?path=${encodeURIComponent(joinPath(path, name))}`, { method: "DELETE", quiet: true }); }
      catch (err) { failed.push(`${name} : ${err.message}`); }
    }
    if (failed.length) toast(failed.join("\n"), "error"); else toast(dcT("Deleted.", "Supprimé."), "success");
    refresh();
  }
  async function doRename(name) {
    const nn = await promptDialog(dcT(`New name for “${name}”`, `Nouveau nom pour « ${name} »`), name, { confirmLabel: dcT("Rename", "Renommer") });
    if (nn === null || nn === name) return;
    try { await api(`/servers/${s.id}/files/rename`, { method: "POST", body: JSON.stringify({ path: joinPath(path, name), new_name: nn }) }); toast(dcT("Renamed.", "Renommé."), "success"); refresh(); } catch { /* toast */ }
  }

  list.addEventListener("click", async (e) => {
    const row = e.target.closest(".file-row");
    if (!row || e.target.classList.contains("f-sel")) return;
    const name = row.dataset.name, p = joinPath(path, name), isDir = row.dataset.dir === "true";
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "rename") return doRename(name);
    if (act === "move") return doMove([name], false);
    if (act === "copy") return doMove([name], true);
    if (act === "del") return doDelete([name]);
    if (act === "dl") { window.location.href = isDir ? `/api/servers/${s.id}/files/export?path=${encodeURIComponent(p)}` : rawUrl(s.id, p, true); return; }
    if (isDir) return go(p);
    openFile(p, name, sizes[name] || 0);
  });
  $("#f-bulk").addEventListener("click", (e) => {
    const k = e.target.closest("[data-bulk]")?.dataset.bulk;
    const items = [...selected];
    if (k === "none") { selected.clear(); updateBulk(); }
    else if (k === "move") doMove(items, false);
    else if (k === "copy") doMove(items, true);
    else if (k === "del") doDelete(items);
  });

  // ── barre d'outils ──
  $("#f-newdir").addEventListener("click", async () => {
    const n = await promptDialog(dcT("Name of the new folder", "Nom du nouveau dossier"), "", { confirmLabel: dcT("Create", "Créer") });
    if (!n) return;
    try { await api(`/servers/${s.id}/files/mkdir`, { method: "POST", body: JSON.stringify({ path: joinPath(path, n.trim()) }) }); refresh(); } catch { /* toast */ }
  });
  $("#f-newfile").addEventListener("click", async () => {
    const n = (await promptDialog(dcT("Name of the new file (e.g. notes.txt)", "Nom du nouveau fichier (ex. notes.txt)"), "", { confirmLabel: dcT("Create", "Créer") }))?.trim();
    if (!n) return;
    if (names.has(n)) { toast(dcT("This name already exists.", "Ce nom existe déjà."), "error"); return; }
    try {
      await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: joinPath(path, n), content: "" }) });
      names.add(n); sizes[n] = 0;
      toast(dcT("File created.", "Fichier créé."), "success");
      await renderFiles(path);
      openFile(joinPath(path, n), n, 0);
    } catch { /* toast */ }
  });
  $("#f-explorer")?.addEventListener("click", async () => {
    try { await api(`/servers/${s.id}/open-folder?path=${encodeURIComponent(path)}`, { method: "POST" }); }
    catch { toast(t('files.explorerFailed'), "error"); }
  });
  $("#f-upload").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    let ok = 0;
    for (const file of files) {
      const fd = new FormData();
      fd.append("path", path);
      fd.append("file", file);
      try {
        const res = await fetch(`/api/servers/${s.id}/files/upload`, { method: "POST", body: fd });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
        ok++;
      } catch (err) { toast(`${file.name} : ${err.message}`, "error"); }
    }
    if (ok) toast(dcT(`${ok} file(s) uploaded.`, `${ok} fichier(s) envoyé(s).`), "success");
    refresh();
  });
  $("#f-export").addEventListener("click", () => {
    // Navigation directe (pas fetch) : le navigateur gère le téléchargement et le nom du fichier.
    window.location.href = `/api/servers/${s.id}/files/export?path=${encodeURIComponent(path)}`;
  });
  $("#f-import").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!await confirmDialog(`Extraire "${file.name}" dans ${path ? "/" + path : "le dossier racine du serveur"} ? Les fichiers de même nom seront écrasés.`)) {
      e.target.value = "";
      return;
    }
    const fd = new FormData();
    fd.append("path", path);
    fd.append("file", file);
    try {
      const res = await fetch(`/api/servers/${s.id}/files/import`, { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Échec de l'import");
      toast(`${data.extracted} fichier(s) extrait(s).`, "success");
      refresh();
    } catch (err) {
      toast(err.message || "Échec de l'import.", "error");
    }
  });

  // ── panneau de droite : aperçu d'image ou éditeur ──
  const panel = $("#file-editor");
  const closePanel = () => { dirty = false; panel.classList.add("hidden"); panel.innerHTML = ""; };
  const bindClose = () => $("#ed-close", panel)?.addEventListener("click", async () => {
    if (dirty && !await confirmDialog(dcT("Discard unsaved changes?", "Abandonner les modifications non enregistrées ?"))) return;
    closePanel();
  });

  async function openFile(filePath, name, size) {
    if (dirty && !await confirmDialog(dcT("Discard unsaved changes?", "Abandonner les modifications non enregistrées ?"))) return;
    dirty = false;
    panel.classList.remove("hidden");
    if (isImageName(name)) return showImage(filePath, name, size);
    return showText(filePath, name, size);
  }

  function showImage(filePath, name, size) {
    panel.innerHTML = `
      <div class="toolbar"><b class="ed-title">${escapeHtml(filePath)}</b><span class="meta" id="img-meta">${humanSize(size)}</span>
        <a class="btn-ghost" style="text-decoration:none" href="${rawUrl(s.id, filePath, true)}">${ico("download")} ${dcT("Download", "Télécharger")}</a>
        <button class="btn-ghost" id="ed-close">${ico("x")} ${dcT("Close", "Fermer")}</button></div>
      <div class="img-preview"><img id="img-el" alt="${escapeHtml(name)}" src="${rawUrl(s.id, filePath)}"></div>
      ${name === "server-icon.png" ? `<p class="meta">${dcT("This is the icon shown in Minecraft's server list.", "C'est l'icône affichée dans la liste des serveurs de Minecraft.")}</p>` : ""}`;
    const img = $("#img-el", panel);
    img.addEventListener("load", () => { $("#img-meta", panel).textContent = `${img.naturalWidth}×${img.naturalHeight} px · ${humanSize(size)}`; });
    img.addEventListener("error", () => { img.replaceWith(Object.assign(document.createElement("div"), { className: "empty-state", textContent: dcT("This image cannot be displayed.", "Impossible d'afficher cette image.") })); });
    bindClose();
  }

  async function showText(filePath, name, size) {
    let data;
    try { data = await api(`/servers/${s.id}/files/content?path=${encodeURIComponent(filePath)}`, { quiet: true }); }
    catch (err) { return showUnopenable(filePath, name, size, err.message || ""); }
    panel.innerHTML = `
      <div class="toolbar"><b class="ed-title">${escapeHtml(filePath)}</b><span class="meta" id="ed-state">${humanSize(data.size ?? size)}</span>
        <button class="btn-green" id="editor-save">${ico("archive")} ${t('common.save') || "Enregistrer"}</button>
        <a class="btn-ghost" style="text-decoration:none" href="${rawUrl(s.id, filePath, true)}">${ico("download")}</a>
        <button class="btn-ghost" id="ed-close">${ico("x")}</button></div>
      <textarea id="editor-content" spellcheck="false"></textarea>`;
    const ta = $("#editor-content", panel);
    ta.value = data.content;
    ta.addEventListener("input", () => { dirty = true; $("#ed-state", panel).textContent = dcT("● unsaved changes", "● modifications non enregistrées"); });
    const save = async () => {
      try {
        await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: filePath, content: ta.value }) });
        dirty = false;
        $("#ed-state", panel).textContent = humanSize(new Blob([ta.value]).size);
        toast("Fichier enregistré.", "success");
      } catch { /* toast */ }
    };
    $("#editor-save", panel).addEventListener("click", save);
    ta.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); } });
    bindClose();
  }

  function showUnopenable(filePath, name, size, message) {
    const tooBig = /trop volumineux/i.test(message);
    panel.innerHTML = `
      <div class="toolbar"><b class="ed-title">${escapeHtml(filePath)}</b><span class="meta">${humanSize(size)}</span>
        <button class="btn-ghost" id="ed-close">${ico("x")} ${dcT("Close", "Fermer")}</button></div>
      <div class="card" style="margin:0">
        <p>${escapeHtml(message || dcT("This file cannot be opened.", "Ce fichier ne peut pas être ouvert."))}</p>
        <div class="toolbar" style="margin:10px 0 0">
          ${tooBig ? `<button class="btn-blue" id="ed-tail">${dcT("Show the end of the file (read-only)", "Afficher la fin du fichier (lecture seule)")}</button>` : ""}
          ${tooBig && isAdmin() ? `<button class="btn-ghost" id="ed-limit">${dcT("Raise the limit…", "Augmenter la limite…")}</button>` : ""}
          <a class="btn-ghost" style="text-decoration:none" href="${rawUrl(s.id, filePath, true)}">${ico("download")} ${dcT("Download", "Télécharger")}</a>
        </div>
      </div>`;
    bindClose();
    $("#ed-tail", panel)?.addEventListener("click", async () => {
      try {
        const d = await api(`/servers/${s.id}/files/content?path=${encodeURIComponent(filePath)}&tail=1`);
        panel.innerHTML = `
          <div class="toolbar"><b class="ed-title">${escapeHtml(filePath)}</b><span class="badge">${ico("eye")} ${dcT("read-only", "lecture seule")}</span>
            <span class="meta">${d.truncated ? dcT("End of the file only", "Fin du fichier seulement") : dcT("Whole file", "Fichier entier")}</span>
            <button class="btn-ghost" id="ed-close">${ico("x")}</button></div>
          <textarea id="editor-content" spellcheck="false" readonly></textarea>`;
        const ta = $("#editor-content", panel);
        ta.value = d.content;
        ta.scrollTop = ta.scrollHeight;
        bindClose();
      } catch { /* toast */ }
    });
    $("#ed-limit", panel)?.addEventListener("click", async () => {
      const cfg = await api("/settings");
      const v = await promptDialog(dcT("Maximum size of a file opened in the editor, in MB (1 to 256).", "Taille maximale d'un fichier ouvert dans l'éditeur, en Mo (1 à 256)."), String(cfg.editor_max_mb || 2), { confirmLabel: dcT("Save", "Enregistrer") });
      const n = Math.round(Number(v));
      if (v === null || !(n >= 1 && n <= 256)) { if (v !== null) toast(dcT("Enter a number between 1 and 256.", "Entrez un nombre entre 1 et 256."), "error"); return; }
      await api("/settings", { method: "PUT", body: JSON.stringify({ ...cfg, editor_max_mb: n }) });
      toast(dcT(`Limit set to ${n} MB.`, `Limite réglée à ${n} Mo.`), "success");
      showText(filePath, name, size);
    });
  }
}

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} Go`;
}

// ───────────────────────── addons (mods/plugins) ─────────────────────────

async function renderAddons() {
  const s = currentServer();
  const content = $("#content");
  const addons = await api(`/servers/${s.id}/addons`);
  const isModded = ["fabric", "quilt", "forge", "neoforge"].includes(s.loader);
  content.innerHTML = `
    <h1>${isModded ? t('view.mods') : t('view.plugins')} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">Activez, désactivez ou supprimez vos ${isModded ? "mods" : "plugins"} installés.</div>
    <div class="toolbar">
      <button class="btn-blue" id="check-updates">${ico("refresh-cw")} Vérifier les mises à jour</button>
      <button class="btn-mauve" id="boost-perf">${ico("zap")} Ajouter les mods/plugins de performance</button>
      <span id="updates-result"></span>
    </div>
    <div class="card">
      <h2>Installés (${addons.length})</h2>
      <div class="mod-list" id="mod-list"></div>
    </div>
    <div class="card">
      <h2>Mods/plugins gérés automatiquement</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">
        Définissez ici des mods/plugins Modrinth (par ID ou slug de projet, ex. "lithium") à garder dans la bonne
        version pour ce serveur. Rien ne se télécharge tout seul : cliquez sur "Synchroniser" quand vous le voulez.
      </p>
      <div class="form-row" style="display:flex;gap:8px;align-items:flex-end">
        <div style="flex:1"><label>ID ou slug du projet Modrinth</label><input id="ma-project" placeholder="ex. lithium, fabric-api…"></div>
        <div style="flex:1"><label>Nom (affichage)</label><input id="ma-label" placeholder="ex. Lithium"></div>
        <button class="btn-green" id="ma-add">+ Ajouter à la liste</button>
      </div>
      <div id="managed-list" style="margin-top:12px"></div>
      <button class="btn-blue" id="ma-sync" style="margin-top:10px">${ico("refresh-cw")} Synchroniser maintenant</button>
      <div id="ma-sync-result" style="margin-top:8px;font-size:13px"></div>
    </div>
  `;

  const addonDir = isModded ? "mods" : "plugins";
  const managedIds = new Set((s.managed_addons || []).map((m) => m.project_id));
  const modList = $("#mod-list");
  modList.innerHTML = addons.length ? addons.map((a) => `
    <div class="mod-row">
      <div>
        <div class="name">${escapeHtml(a.file_name)}</div>
        <div class="meta">${humanSize(a.size_bytes)} · ${a.enabled ? "Activé" : "Désactivé"}</div>
      </div>
      <div class="mod-actions">
        <button class="btn-ghost" data-config="${escapeHtml(a.file_name)}" title="${t('addons.configTip')}">${t('addons.config')}</button>
        <button class="btn-ghost" data-track-existing="${escapeHtml(a.file_name)}" title="Repérer ce fichier sur Modrinth et le suivre pour les mises à jour auto">${ico("eye")} Suivre</button>
        <button class="btn-ghost" data-toggle="${escapeHtml(a.file_name)}">${a.enabled ? t('addons.disable') : t('addons.enable')}</button>
        <button class="btn-red" data-remove="${escapeHtml(a.file_name)}">${t('common.delete')}</button>
      </div>
    </div>
  `).join("") : `<div class="empty-state">Aucun ${isModded ? "mod" : "plugin"} installé. Utilisez le Marketplace pour en ajouter.</div>`;

  $$("[data-toggle]", modList).forEach((b) => b.addEventListener("click", async () => {
    await api(`/servers/${s.id}/addons/${encodeURIComponent(b.dataset.toggle)}/toggle`, { method: "POST" });
    renderAddons();
  }));
  $$("[data-remove]", modList).forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog("Supprimer ce fichier ?")) return;
    await api(`/servers/${s.id}/addons/${encodeURIComponent(b.dataset.remove)}`, { method: "DELETE" });
    renderAddons();
  }));
  // "Suivre" identifies an already-installed file via Modrinth (by hash,
  // same mechanism as the update checker) and adds it to the "managed"
  // list below, so files installed by hand (or before that feature
  // existed) can still be kept up to date with "Synchroniser maintenant"
  // without the user needing to know its Modrinth slug/ID.
  $$("[data-track-existing]", modList).forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    const original = b.textContent;
    b.textContent = "Identification…";
    try {
      const updated = await api(`/servers/${s.id}/addons/${encodeURIComponent(b.dataset.trackExisting)}/track`, { method: "POST" });
      state.servers = state.servers.map((sv) => sv.id === updated.id ? updated : sv);
      toast(`${b.dataset.trackExisting} est maintenant suivi (voir "Mods/plugins gérés automatiquement" ci-dessous).`, "success");
      renderAddons();
    } catch (e) {
      toast(e.message || "Fichier non reconnu par Modrinth.", "error");
      b.disabled = false;
      b.textContent = original;
    }
  }));
  // Addons already tracked get the button hidden rather than left
  // clickable-but-redundant.
  $$("[data-track-existing]", modList).forEach((b) => {
    // We don't know an installed file's project_id without asking the
    // server, so this only hides for files whose name obviously matches an
    // already-managed label - a light best-effort dedupe, not exhaustive.
    const name = b.dataset.trackExisting.replace(/\.jar$/, "");
    if ([...managedIds].some((id) => name.toLowerCase().includes(id.toLowerCase()))) {
      b.style.display = "none";
    }
  });

  // "Config" jumps straight into the mods/plugins folder in the Files
  // browser (rather than guessing a per-plugin config path, which varies
  // wildly between plugins) so the user lands one click away from e.g.
  // plugins/EssentialsX/config.yml.
  $$("[data-config]", modList).forEach((b) => b.addEventListener("click", () => {
    state.view = "files";
    $$(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === "files"));
    renderFiles(addonDir);
  }));

  $("#check-updates").addEventListener("click", async () => {
    $("#updates-result").textContent = "Vérification en cours…";
    const updates = await api(`/servers/${s.id}/marketplace/updates`);
    $("#updates-result").textContent = updates.length ? `${updates.length} mise(s) à jour disponible(s).` : "Tout est à jour.";
  });

  $("#boost-perf").addEventListener("click", async () => {
    const btn = $("#boost-perf");
    btn.disabled = true;
    btn.textContent = "Installation en cours…";
    try {
      const results = await api(`/servers/${s.id}/presets/category/performance/install`, { method: "POST" });
      const ok = results.filter((r) => r.ok).length;
      const failed = results.filter((r) => !r.ok);
      toast(
        failed.length
          ? `${ok} installé(s), ${failed.length} échec(s) : ${failed.map((f) => f.label).join(", ")}`
          : `${ok} mod(s)/plugin(s) de performance installés.`,
        failed.length ? "error" : "success"
      );
      renderAddons();
    } catch (e) {
      toast(e.message || "Échec de l'installation.", "error");
      btn.disabled = false;
      btn.textContent = "Ajouter les mods/plugins de performance";
    }
  });

  renderManagedAddons(s);
}

function renderManagedAddons(s) {
  const list = $("#managed-list");
  const managed = s.managed_addons || [];
  list.innerHTML = managed.length ? managed.map((m) => `
    <div class="mod-row">
      <div class="name">${escapeHtml(m.label || m.project_id)} <span class="meta">(${escapeHtml(m.project_id)})</span></div>
      <button class="btn-red" data-ma-remove="${escapeHtml(m.project_id)}">${t('common.delete')}</button>
    </div>
  `).join("") : `<div class="empty-state">Aucun mod/plugin géré pour l'instant.</div>`;

  $$("[data-ma-remove]", list).forEach((b) => b.addEventListener("click", async () => {
    const updated = await api(`/servers/${s.id}/managed-addons/${encodeURIComponent(b.dataset.maRemove)}`, { method: "DELETE" });
    state.servers = state.servers.map((sv) => sv.id === updated.id ? updated : sv);
    renderManagedAddons(updated);
  }));

  $("#ma-add").addEventListener("click", async () => {
    const project_id = $("#ma-project").value.trim();
    if (!project_id) return;
    const label = $("#ma-label").value.trim() || project_id;
    const updated = await api(`/servers/${s.id}/managed-addons`, { method: "POST", body: JSON.stringify({ project_id, label }) });
    state.servers = state.servers.map((sv) => sv.id === updated.id ? updated : sv);
    $("#ma-project").value = "";
    $("#ma-label").value = "";
    renderManagedAddons(updated);
  });

  $("#ma-sync").addEventListener("click", async () => {
    const btn = $("#ma-sync");
    btn.disabled = true;
    btn.textContent = "Synchronisation…";
    try {
      const results = await api(`/servers/${s.id}/managed-addons/sync`, { method: "POST" });
      const ok = results.filter((r) => r.ok).length;
      const failed = results.filter((r) => !r.ok);
      $("#ma-sync-result").innerHTML = results.length
        ? `${ok} synchronisé(s)${failed.length ? `, ${failed.length} échec(s) : ` + failed.map((f) => `${escapeHtml(f.label)} (${escapeHtml(f.error)})`).join(", ") : "."}`
        : "Rien à synchroniser.";
    } finally {
      btn.disabled = false;
      btn.textContent = "Synchroniser maintenant";
    }
  });
}

// ───────────────────────── marketplace ─────────────────────────

async function renderMarketplace() {
  const s = currentServer();
  const content = $("#content");
  const projectType = ["fabric", "quilt", "forge", "neoforge"].includes(s.loader) ? "mod" : "plugin";
  let sources = { modrinth: true, curseforge: false };
  try { sources = await api("/marketplace/sources", { quiet: true }); } catch { /* ancienne instance */ }
  let source = state.mkSource === "curseforge" ? "curseforge" : "modrinth";
  const SRC_NAME = { modrinth: "Modrinth", curseforge: "CurseForge" };

  content.innerHTML = `
    <h1>${t('view.marketplace')}</h1>
    <div class="subtitle" id="mk-sub"></div>
    <div class="toolbar">
      <div class="seg" id="mk-source" role="tablist" aria-label="Source">
        <button role="tab" data-src="modrinth">Modrinth</button>
        <button role="tab" data-src="curseforge">CurseForge</button>
      </div>
      <input id="mk-query" placeholder="Rechercher un mod ou plugin…" style="flex:1;min-width:240px">
      <button class="btn-blue" id="mk-search">Rechercher</button>
    </div>
    <div id="mk-setup"></div>
    <div class="market-grid" id="mk-results"></div>
  `;

  function paintSource() {
    state.mkSource = source;
    $$("#mk-source button").forEach((b) => b.classList.toggle("active", b.dataset.src === source));
    $("#mk-sub").textContent = dcT(`${SRC_NAME[source]} search, filtered for ${s.loader} ${s.mc_version}.`, `Recherche ${SRC_NAME[source]}, filtrée pour ${s.loader} ${s.mc_version}.`);
    const setup = $("#mk-setup");
    const needKey = source === "curseforge" && !sources.curseforge;
    $("#mk-results").innerHTML = needKey ? "" : `<div class="empty-state">${dcT("Start a search, or press Search for the most popular.", "Lancez une recherche, ou appuyez sur Rechercher pour voir les plus populaires.")}</div>`;
    if (source === "curseforge" && sources.curseforge && isAdmin()) { paintKeyManager(setup); return; }
    if (!needKey) { setup.innerHTML = ""; return; }
    setup.innerHTML = `<div class="card">
      <h2>${dcT("Connect CurseForge", "Connecter CurseForge")}</h2>
      <p style="color:var(--text-dim);font-size:13px;line-height:1.55">${dcT(
        "CurseForge requires a free API key (MCManager cannot ship one for everybody). Create it at <a href=\"https://console.curseforge.com\" target=\"_blank\" rel=\"noopener\">console.curseforge.com</a>, then paste it here. It is stored encrypted on the machine running MCManager and never shown again. Some authors forbid downloads outside CurseForge: those files cannot be installed automatically.",
        "CurseForge exige une clé API gratuite (MCManager ne peut pas en fournir une à tout le monde). Créez-la sur <a href=\"https://console.curseforge.com\" target=\"_blank\" rel=\"noopener\">console.curseforge.com</a>, puis collez-la ici. Elle est stockée chiffrée sur la machine qui fait tourner MCManager et n'est plus jamais affichée. Certains auteurs interdisent le téléchargement hors de CurseForge : ces fichiers ne peuvent pas être installés automatiquement.")}</p>
      ${isAdmin() ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><input id="cf-key" type="password" autocomplete="off" placeholder="${dcT("CurseForge API key", "Clé API CurseForge")}" style="flex:1;min-width:240px"><button class="btn-green" id="cf-save">${t('common.save')}</button></div>`
        : `<p class="meta">${dcT("Ask an administrator to add the key.", "Demandez à un administrateur d'ajouter la clé.")}</p>`}
    </div>`;
    $("#cf-save")?.addEventListener("click", async () => {
      const key = $("#cf-key").value.trim();
      if (!key) return;
      try {
        await api("/curseforge/config", { method: "PUT", body: JSON.stringify({ api_key: key }) });
        sources.curseforge = true;
        toast(dcT("CurseForge connected.", "CurseForge connecté."), "success");
        paintSource();
      } catch { /* toast */ }
    });
  }

  // Clé déjà enregistrée : permet de la changer ou de la révoquer (supprime le fichier chiffré côté serveur).
  async function paintKeyManager(setup) {
    const cfg = await api("/curseforge/config", { quiet: true }).catch(() => ({ configured: true, from_env: false }));
    setup.innerHTML = `<div class="card" style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap">
      <div><b>${dcT("CurseForge connected", "CurseForge connecté")}</b><div class="meta">${cfg.from_env ? dcT("The key comes from the CURSEFORGE_API_KEY environment variable: unset it on the server to revoke it here.", "La clé vient de la variable d'environnement CURSEFORGE_API_KEY : retirez-la sur le serveur pour la révoquer ici.") : dcT("The key is stored encrypted and never shown.", "La clé est stockée chiffrée et n'est jamais affichée.")}</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn-ghost" id="cf-change">${dcT("Change the key", "Changer la clé")}</button><button class="btn-red" id="cf-revoke">${dcT("Revoke the key", "Révoquer la clé")}</button></div>
      <div id="cf-change-row" class="hidden" style="flex-basis:100%;display:none;gap:8px;flex-wrap:wrap"><input id="cf-newkey" type="password" autocomplete="off" placeholder="${dcT("New CurseForge API key", "Nouvelle clé API CurseForge")}" style="flex:1;min-width:240px"><button class="btn-green" id="cf-newsave">${t('common.save')}</button></div>
    </div>`;
    $("#cf-change").addEventListener("click", () => { const r = $("#cf-change-row"); r.classList.remove("hidden"); r.style.display = "flex"; $("#cf-newkey").focus(); });
    $("#cf-newsave").addEventListener("click", async () => {
      const key = $("#cf-newkey").value.trim();
      if (!key) return;
      try {
        await api("/curseforge/config", { method: "PUT", body: JSON.stringify({ api_key: key }) });
        toast(dcT("Key replaced.", "Clé remplacée."), "success");
        paintSource();
      } catch { /* toast */ }
    });
    $("#cf-revoke").addEventListener("click", async () => {
      if (!confirm(dcT("Revoke the CurseForge key? CurseForge search stops working until a new key is added. (Also revoke it on console.curseforge.com if it leaked.)", "Révoquer la clé CurseForge ? La recherche CurseForge s'arrête jusqu'à l'ajout d'une nouvelle clé. (Révoquez-la aussi sur console.curseforge.com si elle a fuité.)"))) return;
      try {
        await api("/curseforge/config", { method: "PUT", body: JSON.stringify({ api_key: null }) });
        const c = await api("/curseforge/config", { quiet: true }).catch(() => ({ configured: false }));
        sources.curseforge = !!c.configured;
        toast(dcT("Key revoked.", "Clé révoquée."), "success");
        paintSource();
      } catch { /* toast */ }
    });
  }

  async function search() {
    if (source === "curseforge" && !sources.curseforge) { paintSource(); return; }
    const q = $("#mk-query").value;
    const results = $("#mk-results");
    results.innerHTML = '<div class="empty-state">Recherche…</div>';
    let hits = [];
    try {
      hits = await api(`/marketplace/search?q=${encodeURIComponent(q)}&type=${projectType}&loader=${s.loader === "vanilla" ? "" : encodeURIComponent(s.loader)}&version=${encodeURIComponent(s.mc_version)}&source=${source}`, { quiet: true });
    } catch (err) { results.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`; return; }
    const safeUrl = (u) => (typeof u === "string" && /^https:\/\//.test(u) ? escapeHtml(u) : "");
    results.innerHTML = hits.length ? hits.map((h) => `
      <div class="market-card">
        <div style="display:flex;gap:8px;align-items:center">
          ${safeUrl(h.icon_url) ? `<img src="${safeUrl(h.icon_url)}" alt="" referrerpolicy="no-referrer">` : ""}
          <div class="title">${escapeHtml(h.title)}</div>
        </div>
        <div class="desc">${escapeHtml(h.description)}</div>
        <div class="meta" style="font-size:11px;color:var(--overlay0)">${h.downloads.toLocaleString()} téléchargements${safeUrl(h.page_url) ? ` · <a href="${safeUrl(h.page_url)}" target="_blank" rel="noopener">${dcT("page", "page")} ${SRC_NAME[h.source] || ""}</a>` : ""}</div>
        <button class="btn-green" data-install="${escapeHtml(h.project_id)}">+ Installer</button>
        ${h.source === "curseforge" ? "" : `<button class="btn-ghost" data-track="${escapeHtml(h.project_id)}" data-label="${escapeHtml(h.title)}">${ico("plus")} Suivi auto</button>`}
      </div>
    `).join("") : '<div class="empty-state">Aucun résultat.</div>';

    $$("[data-install]", results).forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      b.textContent = "Installation…";
      try {
        await api(`/servers/${s.id}/marketplace/install`, { method: "POST", body: JSON.stringify({ project_id: b.dataset.install, source }) });
        toast("Installé avec succès. Redémarrez le serveur pour l'activer.", "success");
        b.textContent = "Installé";
      } catch {
        b.disabled = false;
        b.textContent = "+ Installer";
      }
    }));
    // "Suivi auto" adds the project to this server's managed-addons list
    // (see the Addons tab) so it can be kept up to date with one click
    // later, without re-searching for it.
    $$("[data-track]", results).forEach((b) => b.addEventListener("click", async () => {
      const updated = await api(`/servers/${s.id}/managed-addons`, {
        method: "POST",
        body: JSON.stringify({ project_id: b.dataset.track, label: b.dataset.label }),
      });
      state.servers = state.servers.map((sv) => sv.id === updated.id ? updated : sv);
      b.textContent = "Suivi";
      b.disabled = true;
    }));
  }
  $$("#mk-source button").forEach((b) => b.addEventListener("click", () => { source = b.dataset.src; paintSource(); }));
  $("#mk-search").addEventListener("click", search);
  $("#mk-query").addEventListener("keydown", (e) => { if (e.key === "Enter") search(); });
  paintSource();
}

// ───────────────────────── schematics ─────────────────────────

async function renderSchematics() {
  const s = currentServer();
  const content = $("#content");
  const list = await api(`/servers/${s.id}/schematics`);
  content.innerHTML = `
    <h1>Schematics (WorldEdit / FAWE)</h1>
    <div class="subtitle">Déposez vos fichiers <code>.schem</code> / <code>.schematic</code> — ils seront disponibles côté serveur avec <code>//schem load &lt;nom&gt;</code>.</div>
    <div class="toolbar">
      <label class="btn-blue" style="cursor:pointer">${ico("upload")} Envoyer un schematic<input type="file" id="sc-upload" class="hidden" accept=".schem,.schematic" multiple></label>
    </div>
    <div class="mod-list" id="sc-list"></div>
  `;
  $("#sc-list").innerHTML = list.length ? list.map((f) => `
    <div class="mod-row">
      <div class="name">${escapeHtml(f.name)}</div>
      <div class="mod-actions">
        <span class="meta">${humanSize(f.size_bytes)}</span>
        <button class="btn-red" data-del-sc="${escapeHtml(f.name)}">${t('common.delete')}</button>
      </div>
    </div>`).join("") : '<div class="empty-state">Aucun schematic pour le moment.</div>';

  $$("[data-del-sc]").forEach((b) => b.addEventListener("click", async () => {
    await api(`/servers/${s.id}/schematics/${encodeURIComponent(b.dataset.delSc)}`, { method: "DELETE" });
    renderSchematics();
  }));

  $("#sc-upload").addEventListener("change", async (e) => {
    const fd = new FormData();
    for (const file of e.target.files) fd.append("file", file);
    await fetch(`/api/servers/${s.id}/schematics`, { method: "POST", body: fd });
    toast("Schematic(s) envoyé(s).", "success");
    renderSchematics();
  });
}

// ───────────────────────── backups ─────────────────────────

async function pollBackupProgress(serverId) {
  const label = $("#bk-progress");
  while (true) {
    let p;
    try { p = await api(`/servers/${serverId}/backups/progress`); } catch { break; }
    if (!p.running) {
      if (label) label.textContent = "";
      break;
    }
    const pct = p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
    if (label) label.textContent = `Sauvegarde en cours… ${pct}% (${p.done}/${p.total} éléments)`;
    await new Promise((r) => setTimeout(r, 600));
  }
}

async function renderBackups() {
  const s = currentServer();
  const content = $("#content");
  const backups = await api(`/servers/${s.id}/backups`);
  content.innerHTML = `
    <h1>${t('view.backups')} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">Sauvegardes complètes (mondes, configs, mods/plugins) au format .zip.</div>
    <div class="toolbar">
      <button class="btn-blue" id="bk-create">${ico("archive")} Créer une sauvegarde maintenant</button>
      <span id="bk-progress" style="font-size:12px;color:var(--subtext1)"></span>
    </div>
    <table>
      <thead><tr><th>Nom</th><th>Date</th><th>Taille</th><th></th></tr></thead>
      <tbody id="bk-rows"></tbody>
    </table>
  `;
  const rows = $("#bk-rows");
  rows.innerHTML = backups.length ? backups.map((b) => `
    <tr>
      <td>${escapeHtml(b.name)}</td>
      <td>${new Date(b.created_at).toLocaleString("fr-FR")}</td>
      <td>${humanSize(b.size_bytes)}</td>
      <td>
        <button class="btn-yellow" data-restore="${escapeHtml(b.name)}">Restaurer</button>
        <button class="btn-red" data-delbk="${escapeHtml(b.name)}">${t('common.delete')}</button>
      </td>
    </tr>`).join("") : '<tr><td colspan="4" class="empty-state">Aucune sauvegarde.</td></tr>';

  $("#bk-create").addEventListener("click", async () => {
    $("#bk-create").disabled = true;
    const status = await api(`/servers/${s.id}/backups`, { method: "POST" });
    toast("Création de la sauvegarde…", "success");
    await pollBackupProgress(s.id);
    $("#bk-create").disabled = false;
    renderBackups();
  });
  $$("[data-restore]", rows).forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog("Restaurer cette sauvegarde ? Le contenu actuel du serveur sera remplacé. Le serveur doit être arrêté.")) return;
    await api(`/servers/${s.id}/backups/${encodeURIComponent(b.dataset.restore)}/restore`, { method: "POST" });
    toast("Sauvegarde restaurée.", "success");
  }));
  $$("[data-delbk]", rows).forEach((b) => b.addEventListener("click", async () => {
    await api(`/servers/${s.id}/backups/${encodeURIComponent(b.dataset.delbk)}`, { method: "DELETE" });
    renderBackups();
  }));
}

// ───────────────────────── statistiques ─────────────────────────

function formatDuration(totalSeconds) {
  const d = Math.floor(totalSeconds / 86400);
  const h = Math.floor((totalSeconds % 86400) / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const parts = [];
  if (d) parts.push(`${d} j`);
  if (h) parts.push(`${h} h`);
  if (!d && m) parts.push(`${m} min`);
  return parts.length ? parts.join(" ") : "< 1 min";
}

async function renderStats() {
  const s = currentServer();
  const content = $("#content");
  const hist = await api(`/servers/${s.id}/history`);
  content.innerHTML = `
    <h1>${ico("chart-line")} ${t('view.stats')} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">Historique de fonctionnement de ce serveur (conservé localement par MCManager).</div>
    <div class="grid">
      <div class="stat-card"><div class="label">Démarrages</div><div class="value">${hist.total_boots}</div></div>
      <div class="stat-card"><div class="label">Temps de fonctionnement total</div><div class="value">${formatDuration(hist.total_uptime_secs)}</div></div>
      <div class="stat-card"><div class="label">Crashs détectés</div><div class="value" style="${hist.total_crashes ? 'color:var(--red)' : ''}">${hist.total_crashes}</div></div>
    </div>
    <div class="card">
      <h2>Sessions récentes</h2>
      <table>
        <thead><tr><th>Démarré</th><th>Arrêté</th><th>Durée</th><th>État</th></tr></thead>
        <tbody>
          ${hist.records.length ? hist.records.map((r) => {
            const start = new Date(r.started_at);
            const end = r.stopped_at ? new Date(r.stopped_at) : null;
            const durationSecs = end ? Math.max(0, Math.round((end - start) / 1000)) : null;
            return `<tr>
              <td>${start.toLocaleString("fr-FR")}</td>
              <td>${end ? end.toLocaleString("fr-FR") : '<span class="meta">en cours</span>'}</td>
              <td>${durationSecs !== null ? formatDuration(durationSecs) : "—"}</td>
              <td>${r.crashed ? '<span class="badge badge-red">Crash</span>' : (end ? '<span class="badge badge-green">Arrêt propre</span>' : '<span class="badge badge-green">Actif</span>')}</td>
            </tr>`;
          }).join("") : '<tr><td colspan="4" class="empty-state">Aucune session enregistrée pour l\'instant.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ───────────────────────── liste blanche (whitelist) ─────────────────────────

async function renderWhitelist() {
  const s = currentServer();
  const content = $("#content");
  const status = await api(`/servers/${s.id}/status`);

  let whitelistNames = [];
  try {
    const raw = await api(`/servers/${s.id}/files/content?path=${encodeURIComponent("whitelist.json")}`);
    whitelistNames = JSON.parse(raw.content || "[]").map((e) => e.name).filter(Boolean);
  } catch { /* fichier absent = liste vide, tant pis */ }

  let enforced = false;
  let propsContent = "";
  try {
    const raw = await api(`/servers/${s.id}/files/content?path=${encodeURIComponent("server.properties")}`);
    propsContent = raw.content || "";
    enforced = /^white-list=true/m.test(propsContent);
  } catch { /* pas encore de server.properties */ }

  content.innerHTML = `
    <h1>${ico("shield-check")} ${t('view.whitelist')} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">Seuls les joueurs listés ici pourront rejoindre si la liste blanche est activée.</div>
    <div class="card">
      <label style="display:flex;align-items:center;gap:8px">
        <input type="checkbox" id="wl-enforce" style="width:auto" ${enforced ? "checked" : ""}>
        Activer la liste blanche sur ce serveur
      </label>
      <p style="color:var(--overlay0);font-size:12px;margin-top:6px">${status.running ? "Le serveur est en cours d'exécution : le changement est appliqué immédiatement." : "Le serveur est arrêté : le changement sera actif au prochain démarrage."}</p>
    </div>
    <div class="card">
      <h2>Ajouter un joueur</h2>
      <div style="display:flex;gap:8px">
        <input id="wl-add-name" placeholder="Pseudo Minecraft" ${status.running ? "" : "disabled"}>
        <button class="btn-green" id="wl-add" ${status.running ? "" : "disabled"}>+ Ajouter</button>
      </div>
      ${status.running ? "" : '<p style="color:var(--overlay0);font-size:12px;margin-top:6px">Démarrez le serveur pour ajouter un joueur (la résolution du pseudo en UUID se fait via le serveur lui-même).</p>'}
    </div>
    <div class="card">
      <h2>Joueurs autorisés (${whitelistNames.length})</h2>
      <div id="wl-list">
        ${whitelistNames.length ? whitelistNames.map((n) => `
          <div class="mod-row">
            <div class="name">${escapeHtml(n)}</div>
            <button class="btn-red" data-wl-remove="${escapeHtml(n)}">${t('common.delete')}</button>
          </div>
        `).join("") : '<div class="empty-state">Aucun joueur dans la liste blanche.</div>'}
      </div>
    </div>
  `;

  $("#wl-enforce").addEventListener("change", async (e) => {
    const on = e.target.checked;
    if (status.running) {
      await api(`/servers/${s.id}/command`, { method: "POST", body: JSON.stringify({ cmd: `whitelist ${on ? "on" : "off"}` }) });
    } else {
      const lines = propsContent.split("\n").filter((l) => !l.startsWith("white-list="));
      lines.push(`white-list=${on}`);
      await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: "server.properties", content: lines.join("\n") }) });
    }
    toast(on ? "Liste blanche activée." : "Liste blanche désactivée.", "success");
  });

  $("#wl-add").addEventListener("click", async () => {
    const name = $("#wl-add-name").value.trim();
    if (!name) return;
    await api(`/servers/${s.id}/command`, { method: "POST", body: JSON.stringify({ cmd: `whitelist add ${name}` }) });
    toast(`${name} ajouté à la liste blanche.`, "success");
    setTimeout(renderWhitelist, 500); // laisse le serveur écrire whitelist.json avant de relire
  });

  $$("[data-wl-remove]").forEach((b) => b.addEventListener("click", async () => {
    const name = b.dataset.wlRemove;
    if (status.running) {
      await api(`/servers/${s.id}/command`, { method: "POST", body: JSON.stringify({ cmd: `whitelist remove ${name}` }) });
      setTimeout(renderWhitelist, 500);
    } else {
      try {
        const raw = await api(`/servers/${s.id}/files/content?path=${encodeURIComponent("whitelist.json")}`);
        const list = JSON.parse(raw.content || "[]").filter((e) => e.name !== name);
        await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: "whitelist.json", content: JSON.stringify(list, null, 2) }) });
        renderWhitelist();
      } catch {
        toast("Impossible de modifier whitelist.json.", "error");
      }
    }
  }));
}

// ───────────────────────── propriétés du serveur (server.properties) ─────────────────────────

// Champs connus avec un contrôle adapté ; tout le reste du fichier
// (commentaires, clés non listées ici) est préservé tel quel à l'enregistrement.
const KNOWN_PROPERTIES = [
  { key: "difficulty", label: "Difficulté", type: "select", options: ["peaceful", "easy", "normal", "hard"] },
  { key: "gamemode", label: "Mode de jeu", type: "select", options: ["survival", "creative", "adventure", "spectator"] },
  { key: "max-players", label: "Joueurs maximum", type: "number" },
  { key: "view-distance", label: "Distance de vue (chunks)", type: "number" },
  { key: "simulation-distance", label: "Distance de simulation (chunks)", type: "number" },
  { key: "spawn-protection", label: "Rayon de protection du spawn", type: "number" },
  { key: "pvp", label: "PvP activé", type: "bool" },
  { key: "hardcore", label: "Mode hardcore", type: "bool" },
  { key: "online-mode", label: "Mode en ligne (vérification Mojang)", type: "bool" },
  { key: "allow-flight", label: "Autoriser le vol", type: "bool" },
  { key: "enable-command-block", label: "Activer les blocs de commande", type: "bool" },
  { key: "allow-nether", label: "Autoriser le Nether", type: "bool" },
  { key: "spawn-monsters", label: "Faire apparaître des monstres", type: "bool" },
  { key: "level-seed", label: "Seed du monde (à la création uniquement)", type: "text" },
];

function parseProperties(content) {
  const map = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    map[trimmed.slice(0, idx)] = trimmed.slice(idx + 1);
  }
  return map;
}

function applyPropertiesChanges(content, changes) {
  const lines = content.split("\n");
  const seen = new Set();
  const updated = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const idx = trimmed.indexOf("=");
    if (idx === -1) return line;
    const key = trimmed.slice(0, idx);
    if (Object.prototype.hasOwnProperty.call(changes, key)) {
      seen.add(key);
      return `${key}=${changes[key]}`;
    }
    return line;
  });
  for (const [key, value] of Object.entries(changes)) {
    if (!seen.has(key)) updated.push(`${key}=${value}`);
  }
  return updated.join("\n");
}

async function renderProperties() {
  const s = currentServer();
  const content = $("#content");
  let raw = "";
  try {
    const res = await api(`/servers/${s.id}/files/content?path=${encodeURIComponent("server.properties")}`);
    raw = res.content || "";
  } catch {
    content.innerHTML = `<h1>${ico("sliders-horizontal")} ${t('view.properties')} — ${escapeHtml(s.name)}</h1><div class="empty-state">${t('view.propertiesMissing')}</div>`;
    return;
  }
  const props = parseProperties(raw);
  const status = await api(`/servers/${s.id}/status`);

  content.innerHTML = `
    <h1>${ico("sliders-horizontal")} ${t('view.properties')} — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">Réglages les plus courants de server.properties, avec des contrôles adaptés plutôt que du texte brut. ${status.running ? "Un redémarrage est nécessaire pour appliquer les changements." : ""}</div>
    <div class="card" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap">
      <div><b>${dcT("Welcome message (MOTD)", "Message d'accueil (MOTD)")}</b><div class="meta">${dcT("Colors, formats, special characters and gradients, with a live preview.", "Couleurs, formats, caractères spéciaux et dégradés, avec aperçu en direct.")}</div></div>
      <button class="btn-blue" id="props-open-motd">${ico("wand-sparkles")} ${dcT("Open the MOTD editor", "Ouvrir l'éditeur de MOTD")}</button>
    </div>
    <div class="card">
      <div class="form-grid">
        ${KNOWN_PROPERTIES.map((p) => {
          const val = props[p.key] ?? "";
          if (p.type === "bool") {
            return `<div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" class="prop-field" data-key="${p.key}" data-type="bool" style="width:auto" ${val === "true" ? "checked" : ""}> ${p.label}</label></div>`;
          }
          if (p.type === "select") {
            return `<div class="form-row"><label>${p.label}</label><select class="prop-field" data-key="${p.key}" data-type="select">${p.options.map((o) => `<option value="${o}" ${val === o ? "selected" : ""}>${o}</option>`).join("")}</select></div>`;
          }
          return `<div class="form-row"><label>${p.label}</label><input class="prop-field" data-key="${p.key}" data-type="${p.type}" type="${p.type === "number" ? "number" : "text"}" value="${escapeHtml(val)}"></div>`;
        }).join("")}
      </div>
      <button class="btn-green" id="props-save">${t('common.save')}</button>
    </div>
    <div class="card">
      <h2>Fichier complet (avancé)</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:8px">Pour les clés non listées ci-dessus. Modifier ici écrase les valeurs saisies plus haut si elles se chevauchent — préférez le formulaire pour les réglages courants.</p>
      <textarea id="props-raw" style="width:100%;min-height:260px;font-family:Consolas,monospace;font-size:12.5px">${escapeHtml(raw)}</textarea>
      <button class="btn-blue" id="props-save-raw" style="margin-top:8px">Enregistrer le fichier complet</button>
    </div>
  `;

  $("#props-open-motd").addEventListener("click", () => {
    state.view = "motd";
    $$(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === "motd"));
    render();
  });
  $("#props-save").addEventListener("click", async () => {
    const changes = {};
    $$(".prop-field").forEach((el) => {
      const key = el.dataset.key;
      if (el.dataset.type === "bool") changes[key] = el.checked ? "true" : "false";
      else changes[key] = el.value;
    });
    const updated = applyPropertiesChanges(raw, changes);
    await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: "server.properties", content: updated }) });
    toast("Propriétés enregistrées.", "success");
    renderProperties();
  });

  $("#props-save-raw").addEventListener("click", async () => {
    await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: "server.properties", content: $("#props-raw").value }) });
    toast("Fichier server.properties enregistré.", "success");
    renderProperties();
  });
}

// ───────────────────────── MOTD (message d'accueil) ─────────────────────────
//
// Éditeur visuel : on tape du texte avec des codes simples (&a vert, &l gras, &#ff8800 couleur libre) ou on clique sur
// les boutons ; l'aperçu reproduit la liste des serveurs de Minecraft. À l'enregistrement, le texte est converti au
// format que le jeu lit (§) et écrit en ASCII échappé dans server.properties (§...), ce qui évite tout problème
// d'encodage. Toute la logique pure est dans motd.js (testée par scripts/test-motd.js).

async function renderMotd() {
  const s = currentServer();
  const content = $("#content");
  const bed = isBedrock(s);
  const key = bed ? "server-name" : "motd";
  let raw = "";
  try { raw = (await api(`/servers/${s.id}/files/content?path=server.properties`, { quiet: true })).content || ""; }
  catch {
    content.innerHTML = `<h1>${ico("wand-sparkles")} MOTD — ${escapeHtml(s.name)}</h1><div class="empty-state">${t('view.propertiesMissing')}</div>`;
    return;
  }
  const props = parseProperties(raw);
  const stored = props[key];
  const section = stored == null ? (bed ? "" : "A Minecraft Server") : (bed ? stored : MOTD.propsUnescape(stored));
  const [first = "", second = ""] = section.split("\n");
  const status = await api(`/servers/${s.id}/status`, { quiet: true }).catch(() => ({ running: false }));
  const L = (en, fr) => dcT(en, fr);

  content.innerHTML = `
    <h1>${ico("wand-sparkles")} MOTD — ${escapeHtml(s.name)}</h1>
    <div class="subtitle">${bed ? L("The server name shown in the Bedrock server list (one line).", "Le nom du serveur affiché dans la liste Bedrock (une seule ligne).") : L("The two lines shown under your server's name in Minecraft's server list.", "Les deux lignes affichées sous le nom de votre serveur dans la liste de Minecraft.")}${status.running ? " " + L("Restart the server to apply the change.", "Redémarrez le serveur pour appliquer le changement.") : ""}</div>

    <div class="card">
      <h2>${L("Preview", "Aperçu")}</h2>
      <div class="mc-entry">
        <span class="srv-icon big">${serverIconImg(s)}</span>
        <div class="mc-entry-main">
          <div class="mc-entry-top"><span class="mc-name">${escapeHtml(s.name)}</span><span class="mc-count">0/20</span></div>
          <div class="mc-motd" id="mo-prev"></div>
        </div>
      </div>
      <div class="meta" id="mo-width"></div>
    </div>

    <div class="card">
      <h2>${L("Text", "Texte")}</h2>
      <div class="form-row"><label>${bed ? L("Server name", "Nom du serveur") : L("Line 1", "Ligne 1")}</label>
        <div class="motd-line"><input id="mo-l1" spellcheck="false" autocomplete="off" value="${escapeHtml(MOTD.sectionToAmp(first))}"><button class="btn-ghost btn-sm" data-center="mo-l1" title="${L("Center (approximate)", "Centrer (approximatif)")}">${L("Center", "Centrer")}</button></div></div>
      ${bed ? "" : `<div class="form-row"><label>${L("Line 2", "Ligne 2")}</label>
        <div class="motd-line"><input id="mo-l2" spellcheck="false" autocomplete="off" value="${escapeHtml(MOTD.sectionToAmp(second))}"><button class="btn-ghost btn-sm" data-center="mo-l2" title="${L("Center (approximate)", "Centrer (approximatif)")}">${L("Center", "Centrer")}</button></div></div>`}
      <p class="meta">${L("Type codes directly (<code>&amp;a</code> green, <code>&amp;l</code> bold, <code>&amp;#ff8800</code> any color, <code>&amp;&amp;</code> a real &amp;) or use the buttons: they insert at the cursor in the line you last clicked.", "Tapez des codes directement (<code>&amp;a</code> vert, <code>&amp;l</code> gras, <code>&amp;#ff8800</code> couleur libre, <code>&amp;&amp;</code> un vrai &amp;) ou utilisez les boutons : ils s'insèrent au curseur, dans la ligne où vous avez cliqué en dernier.")}</p>

      <div class="motd-group"><b>${L("Colors", "Couleurs")}</b>
        <div class="motd-swatches">${MOTD.COLORS.map(([c, hex, fr, en]) => `<button class="motd-sw" data-ins="&${c}" style="background:${hex}" title="&${c} — ${L(en, fr)}" aria-label="${L(en, fr)}"></button>`).join("")}</div></div>
      <div class="motd-group"><b>${L("Formats", "Formats")}</b>
        <div class="motd-fmts">${MOTD.FORMATS.map(([c, fr, en]) => `<button class="btn-ghost btn-sm motd-fmt-${c}" data-ins="&${c}" title="&${c}">${L(en, fr)}</button>`).join("")}</div></div>
      <div class="motd-group"><b>${L("Any color", "Couleur libre")}</b>
        <div class="motd-fmts"><input type="color" id="mo-hex" value="#ff8800" aria-label="${L("Custom color", "Couleur personnalisée")}"><button class="btn-ghost btn-sm" id="mo-hex-ins">${L("Insert", "Insérer")}</button>
        <span class="meta">${L("Minecraft 1.16+ clients only (older ones show the nearest color).", "Clients Minecraft 1.16+ seulement (les plus anciens affichent la couleur la plus proche).")}</span></div></div>

      <details class="motd-group"><summary><b>${L("Special characters", "Caractères spéciaux")}</b></summary>
        <div class="motd-chars">${MOTD.SPECIAL_CHARS.map((c) => `<button class="motd-ch" data-ins="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div>
        <p class="meta">${L("Written safely (escaped) in server.properties. A few rare symbols may not exist in a player's font.", "Écrits de façon sûre (échappés) dans server.properties. Quelques symboles rares peuvent manquer dans la police d'un joueur.")}</p></details>

      <details class="motd-group" open><summary><b>${L("Gradient generator", "Générateur de dégradé")}</b></summary>
        <div class="form-grid">
          <div class="form-row"><label>${L("Text (empty = the active line's text)", "Texte (vide = le texte de la ligne active)")}</label><input id="mo-g-text" placeholder="Mon Serveur"></div>
          <div class="form-row"><label>${L("Colors", "Couleurs")}</label>
            <div class="motd-fmts"><input type="color" id="mo-g-1" value="#ff5555"><input type="color" id="mo-g-2" value="#5555ff"><label style="display:flex;gap:4px;align-items:center"><input type="checkbox" id="mo-g-3on" style="width:auto"> 3<input type="color" id="mo-g-3" value="#55ff55"></label></div></div>
          <div class="form-row"><label>${L("Mode", "Mode")}</label><select id="mo-g-mode"><option value="hex">${L("Smooth (1.16+)", "Fondu (1.16+)")}</option><option value="legacy">${L("16 colors (all versions)", "16 couleurs (toutes versions)")}</option></select></div>
          <div class="form-row"><label>${L("Style", "Style")}</label><div class="motd-fmts">
            <label><input type="checkbox" id="mo-g-b" style="width:auto"> ${L("Bold", "Gras")}</label>
            <label><input type="checkbox" id="mo-g-i" style="width:auto"> ${L("Italic", "Italique")}</label>
            <label><input type="checkbox" id="mo-g-u" style="width:auto"> ${L("Underline", "Souligné")}</label></div></div>
        </div>
        <button class="btn-blue btn-sm" id="mo-g-go">${ico("wand-sparkles")} ${L("Generate", "Générer")}</button>
        <span class="meta">${L("Inserts at the cursor, or replaces the active line when the text field is empty.", "S'insère au curseur, ou remplace la ligne active quand le champ texte est vide.")}</span></details>

      <details class="motd-group"><summary><b>${L("Examples", "Exemples")}</b></summary>
        <div class="motd-fmts">
          <button class="btn-ghost btn-sm" data-example="0">★ ${L("Survival", "Survie")}</button>
          <button class="btn-ghost btn-sm" data-example="1">${L("Minimal", "Minimal")}</button>
          <button class="btn-ghost btn-sm" data-example="2">${L("Event", "Événement")}</button></div></details>
    </div>

    <div class="card">
      <div class="toolbar" style="margin:0">
        <button class="btn-green" id="mo-save">${ico("archive")} ${L("Save in server.properties", "Enregistrer dans server.properties")}</button>
        <button class="btn-ghost" id="mo-reload">${ico("refresh-cw")} ${L("Reload", "Recharger")}</button>
        <button class="btn-ghost" id="mo-copy">${ico("copy")} ${L("Copy the codes", "Copier les codes")}</button>
      </div>
    </div>`;

  const inputs = ["mo-l1", "mo-l2"].map((id) => $("#" + id)).filter(Boolean);
  let active = inputs[0];
  inputs.forEach((el) => el.addEventListener("focus", () => { active = el; }));
  const valueOf = () => (bed ? MOTD.ampToSection(inputs[0].value) : [inputs[0].value, inputs[1].value].map((v) => MOTD.ampToSection(v)).join("\n").replace(/\n$/, ""));

  const prev = $("#mo-prev");
  function update() {
    prev.innerHTML = MOTD.toHtml(valueOf()) || '<span class="mc-seg">&nbsp;</span>';
    const widths = inputs.map((el) => MOTD.lineWidth(MOTD.ampToSection(el.value)));
    $("#mo-width").textContent = widths.map((w, i) => `${bed ? "" : L("Line", "Ligne") + " " + (i + 1) + " : "}${w}px`).join("   ·   ") + "  " + L("(the list shows about 270 px per line; beyond that the text is cut)", "(la liste affiche environ 270 px par ligne ; au-delà, le texte est coupé)");
    $("#mo-width").classList.toggle("warn", widths.some((w) => w > 290));
  }
  inputs.forEach((el) => el.addEventListener("input", update));

  function insert(text, replaceAll = false) {
    const el = active;
    if (replaceAll) el.value = text;
    else {
      const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
      el.value = el.value.slice(0, a) + text + el.value.slice(b);
      const pos = a + text.length;
      el.setSelectionRange(pos, pos);
    }
    el.focus();
    update();
  }
  content.addEventListener("mousedown", (e) => { if (e.target.closest("[data-ins],[data-center],#mo-hex-ins,#mo-g-go")) e.preventDefault(); }); // garde le curseur dans la ligne
  content.addEventListener("click", (e) => {
    const ins = e.target.closest("[data-ins]");
    if (ins) { insert(ins.dataset.ins); return; }
    const c = e.target.closest("[data-center]");
    if (c) { const el = $("#" + c.dataset.center); el.value = MOTD.sectionToAmp(MOTD.centerLine(MOTD.ampToSection(el.value))); update(); return; }
    const ex = e.target.closest("[data-example]");
    if (ex) {
      const E = [["&6&l★ &e&lMon Serveur &6&l★", "&7Survie · Entre amis · Bonne ambiance"], ["&f&lMon Serveur", "&7Bienvenue !"], [MOTD.gradient("ÉVÉNEMENT EN COURS", ["#ff5555", "#ffaa00", "#ffff55"], { mode: "hex", bold: true }), "&bRejoignez-nous &7» &fplay.exemple.fr"]][+ex.dataset.example];
      inputs[0].value = E[0];
      if (inputs[1]) inputs[1].value = E[1];
      update();
    }
  });
  $("#mo-hex-ins").addEventListener("click", () => insert("&" + $("#mo-hex").value.toLowerCase()));
  $("#mo-g-go").addEventListener("click", () => {
    const stops = [$("#mo-g-1").value, $("#mo-g-2").value];
    if ($("#mo-g-3on").checked) stops.push($("#mo-g-3").value);
    const typed = $("#mo-g-text").value;
    const text = typed || MOTD.plain(MOTD.ampToSection(active.value));
    if (!text) { toast(L("Type some text first.", "Tapez d'abord un texte."), "error"); return; }
    const out = MOTD.gradient(text, stops, { mode: $("#mo-g-mode").value, bold: $("#mo-g-b").checked, italic: $("#mo-g-i").checked, underline: $("#mo-g-u").checked });
    insert(out, !typed);
  });

  $("#mo-reload").addEventListener("click", renderMotd);
  $("#mo-copy").addEventListener("click", async () => {
    const codes = inputs.map((el) => el.value).join("\n").replace(/\n$/, "");
    try { await navigator.clipboard.writeText(codes); toast(L("Codes copied.", "Codes copiés."), "success"); } catch { toast(codes, "info"); }
  });
  $("#mo-save").addEventListener("click", async () => {
    const value = valueOf();
    if (bed && value.includes(";")) { toast(L("A Bedrock server name cannot contain “;”.", "Un nom de serveur Bedrock ne peut pas contenir « ; »."), "error"); return; }
    const encoded = bed ? value : MOTD.propsEscape(value);
    try {
      await api(`/servers/${s.id}/files/content`, { method: "PUT", body: JSON.stringify({ path: "server.properties", content: applyPropertiesChanges(raw, { [key]: encoded }) }) });
      toast(L("MOTD saved.", "MOTD enregistré.") + (status.running ? " " + L("Restart the server to apply it.", "Redémarrez le serveur pour l'appliquer.") : ""), "success");
      raw = applyPropertiesChanges(raw, { [key]: encoded });
    } catch { /* toast */ }
  });

  update();
  // « §k » : le texte obfusqué change en permanence dans le jeu ; l'aperçu fait de même tant qu'il est affiché.
  const glyphs = "!#$%&?@ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
  const timer = setInterval(() => {
    if (!document.body.contains(prev)) { clearInterval(timer); return; }
    $$(".mc-seg.k[data-t]", prev).forEach((el) => { el.textContent = [...el.dataset.t].map((ch) => (ch === " " ? " " : glyphs[Math.floor(Math.random() * glyphs.length)])).join(""); });
  }, 90);
}

// ───────────────────────── network (playit.gg) ─────────────────────────

// Retire les séquences d'échappement ANSI : la console web affiche du texte, pas un terminal.
const stripAnsi = (str) => String(str).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)?/g, "").replace(/\x1b./g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
const isPlayitUrl = (u) => typeof u === "string" && /^https:\/\/playit\.gg\//.test(u);

async function renderNetwork() {
  const content = $("#content");
  const status = await api("/playit/status");
  content.innerHTML = `
    <h1>${t('view.network')} — playit.gg</h1>
    <div class="subtitle">Exposez votre serveur sur Internet sans configurer votre routeur (pas d'ouverture de ports nécessaire).</div>
    <div class="card">
      <h2>Statut de l'agent</h2>
      <p id="pl-badge"></p>
      <p style="color:var(--subtext1);font-size:12px">${status.path ? "Binaire : " + escapeHtml(status.path) : "playit-agent n'est pas encore installé."}</p>
      <div class="toolbar">
        <button class="btn-blue" id="pl-download">${ico("arrow-down")} Installer / mettre à jour l'agent (téléchargé par MCManager)</button>
        <button class="btn-ghost" id="pl-local">${ico("search")} Utiliser mon installation locale de playit</button>
        <button class="btn-green" id="pl-start" ${status.running ? "disabled" : ""}>${ico("play")} Démarrer</button>
        <button class="btn-red" id="pl-stop" ${status.running ? "" : "disabled"}>${ico("square")} Arrêter</button>
      </div>
      <div id="pl-info"></div>
      <h3 style="margin:14px 0 6px;font-size:.9rem">${dcT("Agent output", "Sortie de l'agent")}</h3>
      <div class="console plain" id="pl-console" style="height:220px"></div>
    </div>
    <div class="card doc-block">
      <h3>Mini-tuto : connecter votre serveur avec playit.gg</h3>
      <ol>
        <li>Cliquez sur <b>Installer / mettre à jour l'agent</b> (télécharge le binaire officiel depuis GitHub).</li>
        <li>Cliquez sur <b>Démarrer</b> — un bouton <b>Réclamer l'agent</b> apparaît ci-dessus (lien du type <code>https://playit.gg/claim/XXXXX</code>).</li>
        <li>Ouvrez ce lien dans votre navigateur et connectez-vous (ou créez un compte gratuit) pour "réclamer" l'agent.</li>
        <li>Sur le site playit.gg, créez un tunnel de type <b>Minecraft Java</b> pointant vers le port local de votre serveur (visible dans l'onglet Serveurs).</li>
        <li>playit.gg vous donne une adresse publique (ex: <code>votre-nom.playit.gg</code>) : elle s'affiche ci-dessus, prête à copier, à partager à vos amis.</li>
      </ol>
      <p>Astuce : gardez l'agent démarré tant que vous voulez que le serveur reste joignable depuis l'extérieur.</p>
    </div>
  `;

  function paintStatus(st) {
    $("#pl-badge").innerHTML = st.running ? '<span class="badge badge-green">En cours d’exécution</span>' : '<span class="badge badge-red">Arrêté</span>';
    const parts = [];
    if (st.running && isPlayitUrl(st.claim_url) && !(st.addresses || []).length) {
      parts.push(`<div class="playit-claim"><div><b>${dcT("One step left: claim the agent", "Dernière étape : réclamer l'agent")}</b><div class="meta">${dcT("Open the link, sign in to playit.gg, then create a Minecraft Java tunnel.", "Ouvrez le lien, connectez-vous à playit.gg, puis créez un tunnel Minecraft Java.")}</div></div>
        <a class="btn-blue" style="text-decoration:none" href="${escapeHtml(st.claim_url)}" target="_blank" rel="noopener">${ico("external-link")} ${dcT("Claim the agent", "Réclamer l'agent")}</a></div>`);
    }
    if ((st.addresses || []).length) {
      parts.push(`<div class="playit-addrs"><b>${dcT("Public address", "Adresse publique")}</b>${st.addresses.map((a) => `<div class="playit-addr"><code>${escapeHtml(a)}</code><button class="btn-ghost btn-sm" data-copy="${escapeHtml(a)}">${ico("copy")} ${dcT("Copy", "Copier")}</button></div>`).join("")}</div>`);
    }
    $("#pl-info").innerHTML = parts.join("");
    $$("#pl-info [data-copy]").forEach((b) => b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); toast(dcT("Address copied.", "Adresse copiée."), "success"); } catch { toast(b.dataset.copy, "info"); }
    }));
  }
  paintStatus(status);

  // Une seule connexion ouverte à la fois, fermée quand on quitte l'onglet.
  try { window.__playitWs?.close(); } catch {}
  const pw = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/playit/ws`);
  window.__playitWs = pw;
  const out = $("#pl-console");
  pw.onmessage = (ev) => {
    const line = stripAnsi(ev.data);
    if (!line.trim()) return;
    const atBottom = out.scrollTop + out.clientHeight >= out.scrollHeight - 30;
    out.textContent += line + "\n";
    if (atBottom) out.scrollTop = out.scrollHeight;
  };
  const poll = setInterval(async () => {
    if (state.view !== "network" || !document.body.contains(out)) { clearInterval(poll); try { pw.close(); } catch {} return; }
    try { paintStatus(await api("/playit/status", { quiet: true })); } catch { /* connexion perdue : on réessaie */ }
  }, 2500);

  $("#pl-download").addEventListener("click", async () => {
    toast("Téléchargement de playit-agent…", "success");
    await api("/playit/download", { method: "POST" });
    toast("playit-agent installé.", "success");
    renderNetwork();
  });
  $("#pl-local").addEventListener("click", async () => {
    const result = await api("/playit/detect-local", { method: "POST" });
    if (result.found) {
      toast(`Installation locale trouvée : ${result.path}`, "success");
      renderNetwork();
    } else {
      toast("Aucune installation locale de playit trouvée (essayez d'abord curl -SsL https://playit.gg/install.sh | bash).", "error");
    }
  });
  $("#pl-start").addEventListener("click", async () => { await api("/playit/start", { method: "POST" }); renderNetwork(); });
  $("#pl-stop").addEventListener("click", async () => { await api("/playit/stop", { method: "POST" }); renderNetwork(); });
}

// ───────────────────────── controle a distance ─────────────────────────
//
// The browser only ever talks plain HTTP to this app's own backend - all
// the RSA/AES encryption to reach a remote instance happens server-side
// (see src/remote.rs, src/hub.rs). Once paired, an instance's servers show
// up in the normal dashboard / server list with a "distant" tag and work
// like local ones: this tab is only for pairing and for the health of the links.

function fmtDate(iso) {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString(); } catch { return iso; }
}

async function renderRemote() {
  const content = $("#content");
  const hub = await api("/remote/hub");
  const net = await api("/network", { quiet: true }).catch(() => null);
  let info = null;
  try { info = await api("/server/info", { quiet: true }); } catch {}

  content.innerHTML = `
    <h1>${ico("network")} ${t('view.remote')}</h1>
    <div class="subtitle">Ajoutez d'autres machines MCManager (VPS, serveur maison, Raspberry Pi...) : leurs serveurs apparaissent ici <b>comme les vôtres</b>, avec une étiquette « distant ». Console, fichiers, mods/plugins, schematics, sauvegardes : tout fonctionne à l'identique, les actions sont exécutées sur la machine distante. Connexion chiffrée et authentifiée par échange de clés RSA.</div>
    ${net ? '<div id="remote-map"></div>' : ""}

    <div class="card">
      <h2>Instances jumelées</h2>
      ${hub.length ? `<table><thead><tr><th>Nom</th><th>Adresse</th><th>État</th><th>Serveurs</th><th>Latence</th><th></th></tr></thead><tbody>
        ${hub.map((h) => `<tr>
          <td><b>${escapeHtml(h.label)}</b></td>
          <td>${escapeHtml(h.host)}</td>
          <td>${h.online ? '<span class="badge badge-green">En ligne</span>' : `<span class="badge badge-red" title="${escapeHtml(h.last_error || "")}">Injoignable</span>`}${h.online ? "" : `<div style="font-size:11px;color:var(--overlay0);max-width:320px">${escapeHtml(h.last_error || "")}</div>`}</td>
          <td>${h.server_count}</td>
          <td>${h.latency_ms != null ? h.latency_ms + " ms" : "—"}</td>
          <td style="white-space:nowrap">${h.online ? `<button class="btn-ghost btn-sm" data-rm-update="${escapeHtml(h.label)}" title="${dcT("Check and install the latest MCManager on this machine", "Vérifier et installer la dernière version de MCManager sur cette machine")}">${ico("download")} ${dcT("Update", "Mettre à jour")}</button> ` : ""}<button class="btn-red" data-rm-forget="${escapeHtml(h.label)}">Oublier</button></td>
        </tr>`).join("")}</tbody></table>
        <p style="color:var(--overlay0);font-size:12px;margin-top:10px">Leurs serveurs sont dans le <b>Tableau de bord</b> et la liste des <b>Serveurs</b> (étiquette ${ico("network")} distant). Pour en créer un directement sur une instance, choisissez « Héberger sur » dans l'assistant de création.</p>`
        : '<div class="empty-state">Aucune instance jumelée pour l\'instant.</div>'}
    </div>

    <div class="card">
      <h2>Jumeler une nouvelle instance</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">
        Sur la machine distante (<code>mcmanager-server</code>) : ouvrez son interface web → onglet <i>Contrôle à distance</i> → <b>Générer un code de jumelage</b> (ou, en SSH : <code>remote pairing-code</code>). L'adresse est celle de son interface web (ex. <code>mon-vps:7777</code>) ; en mode <code>remote enable</code> c'est le port dédié (7778 par défaut). Comparez l'empreinte affichée après le jumelage avec celle de la machine distante.
      </p>
      <div class="form-grid">
        <div class="form-row"><label>Adresse (hôte:port)</label><input id="rm-host" placeholder="192.168.1.42:7777"></div>
        <div class="form-row"><label>Nom pour cette instance</label><input id="rm-label" placeholder="mon-vps"></div>
        <div class="form-row"><label>Code de jumelage</label><input id="rm-code" placeholder="03847680"></div>
      </div>
      <button class="btn-green" id="rm-pair">${ico("link")} Jumeler</button>
      <span id="rm-pair-status" style="margin-left:10px;font-size:12px;color:var(--subtext1)"></span>
    </div>

    ${hub.length ? transfersCard(hub) : ""}
    <div class="card" id="incoming-card"></div>

    ${info ? `
    <div class="card">
      <h2>Cette instance accepte le contrôle à distance</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">Empreinte (à comparer côté client) : <code>${escapeHtml(info.fingerprint)}</code></p>
      <button class="btn-blue" id="rm-gen-code">${ico("key-round")} Générer un code de jumelage (10 min, usage unique)</button>
      <div id="rm-code-out" style="margin-top:10px;font-size:15px"></div>
      <h2 style="margin-top:18px">Machines autorisées</h2>
      ${info.clients.length ? `<table><thead><tr><th>Nom</th><th>Jumelée le</th><th>Dernière activité</th><th>Connectée</th><th></th></tr></thead><tbody>
        ${info.clients.map((c) => `<tr><td><b>${escapeHtml(c.label)}</b><div style="font-size:11px;color:var(--overlay0)">${escapeHtml(c.id.slice(0, 23))}…</div></td><td>${fmtDate(c.paired_at)}</td><td>${fmtDate(c.last_used_at)}</td><td>${c.live_sessions > 0 ? `<span class="badge badge-green">${c.live_sessions} session(s)</span>` : "—"}</td><td><button class="btn-red" data-rm-revoke="${escapeHtml(c.id)}">Révoquer</button></td></tr>`).join("")}</tbody></table>`
        : '<div class="empty-state">Aucune machine jumelée à cette instance.</div>'}
    </div>` : ""}
  `;

  if (net) WorldMap.mount($("#remote-map"), { markers: mapMarkers(net, hub), arcs: hub.map((h) => ["local", h.label, h.online]), legendOnline: dcT("Online", "En ligne"), legendOffline: dcT("Offline", "Hors ligne") });
  $("#rm-pair").addEventListener("click", async () => {
    const host = $("#rm-host").value.trim();
    const label = $("#rm-label").value.trim();
    const code = $("#rm-code").value.trim();
    if (!host || !label || !code) { toast("Renseignez l'adresse, le nom et le code.", "error"); return; }
    $("#rm-pair-status").textContent = "Jumelage…";
    try {
      await api("/remote/targets", { method: "POST", body: JSON.stringify({ host, label, code }) });
      toast(`Jumelé avec "${label}" : ses serveurs apparaissent dans le tableau de bord.`, "success");
      renderRemote();
    } catch (e) {
      $("#rm-pair-status").textContent = e.message || "Échec du jumelage.";
    }
  });

  $$("[data-rm-forget]").forEach((b) => b.addEventListener("click", async () => {
    const label = b.dataset.rmForget;
    if (!await confirmDialog(`Oublier l'instance "${label}" ? Ses serveurs disparaissent d'ici (ils ne sont pas supprimés là-bas).`)) return;
    await api(`/remote/targets/${encodeURIComponent(label)}`, { method: "DELETE" });
    renderRemote();
  }));

  $("#rm-gen-code")?.addEventListener("click", async () => {
    const r = await api("/server/pairing-code", { method: "POST", body: JSON.stringify({}) });
    $("#rm-code-out").innerHTML = `Code : <b style="font-size:20px;letter-spacing:2px">${escapeHtml(r.code)}</b> <span style="color:var(--overlay0);font-size:12px">(valide ${r.minutes} min, usage unique — ne le partagez que par un canal sûr)</span>`;
  });
  $$("[data-rm-revoke]").forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog("Révoquer cette machine ? Elle perdra immédiatement l'accès.")) return;
    await api(`/server/clients/${encodeURIComponent(b.dataset.rmRevoke)}`, { method: "DELETE" });
    renderRemote();
  }));

  bindTransfers(hub);
}

// ───────────────────────── transferts entre machines ─────────────────────────
// Déplacer / copier un serveur, rapatrier un serveur distant, envoyer ou récupérer des sauvegardes, miroir automatique.
// Les transferts se font en flux, sont vérifiés (SHA-256) et reprenables ; la suite du suivi est affichée en direct.

function transfersCard(hub) {
  const locals = state.servers.filter((s) => !s.remote);
  const remotes = state.servers.filter((s) => s.remote);
  const machines = hub.map((h) => `<option value="${escapeHtml(h.label)}">${escapeHtml(h.label)}</option>`).join("");
  const localOpts = locals.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${s.loader} ${s.mc_version})</option>`).join("");
  const remoteOpts = remotes.map((s) => `<option value="${escapeHtml(s.remote.label)}|${s.id}">${escapeHtml(s.name)} — ${escapeHtml(s.remote.label)}</option>`).join("");
  return `<div class="card" id="transfers-card">
    <h2>${ico("upload")} ${dcT("Transfers between machines", "Transferts entre machines")}</h2>
    <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">${dcT("Streamed (large worlds are fine), verified with a SHA-256 checksum and resumable: if the connection drops, press Resume and it continues where it stopped. The server must be stopped. “Move” deletes the original only after the copy has been found on the other machine.", "En flux (les gros mondes passent), vérifiés par empreinte SHA-256 et reprenables : si la connexion coupe, « Reprendre » continue là où ça s'est arrêté. Le serveur doit être arrêté. « Déplacer » ne supprime l'original qu'après avoir retrouvé la copie sur l'autre machine.")}</p>

    <h3 style="margin:8px 0 6px">${dcT("Send a local server", "Envoyer un serveur local")}</h3>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <select id="tf-local">${localOpts}</select><span>→</span><select id="tf-machine">${machines}</select>
      <button class="btn-mauve" id="tf-copy" type="button">${dcT("Copy", "Copier")}</button>
      <button class="btn-red" id="tf-move" type="button">${dcT("Move (delete here)", "Déplacer (supprimer ici)")}</button>
    </div>

    ${remotes.length ? `<h3 style="margin:14px 0 6px">${dcT("Bring a remote server here", "Rapatrier un serveur distant")}</h3>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <select id="tf-remote">${remoteOpts}</select>
      <button class="btn-mauve" id="tf-pull-copy" type="button">${dcT("Copy here", "Copier ici")}</button>
      <button class="btn-red" id="tf-pull-move" type="button">${dcT("Move here (delete there)", "Déplacer ici (supprimer là-bas)")}</button>
    </div>` : ""}

    <h3 style="margin:14px 0 6px">${dcT("Backups to another machine", "Sauvegardes vers une autre machine")}</h3>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <select id="tf-bk-server">${localOpts}</select>
      <select id="tf-bk-file"><option value="">${dcT("(choose a server)", "(choisissez un serveur)")}</option></select>
      <span>→</span><select id="tf-bk-machine">${machines}</select>
      <button class="btn-blue" id="tf-bk-send" type="button">${dcT("Send backup", "Envoyer la sauvegarde")}</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">
      <label style="font-size:13px">${dcT("Automatic mirror: copy every new backup of", "Miroir automatique : copier chaque nouvelle sauvegarde de")}</label>
      <select id="tf-mirror-server">${localOpts}</select><span>→</span>
      <select id="tf-mirror-machine"><option value="">${dcT("(no mirror)", "(aucun miroir)")}</option>${machines}</select>
      <button class="btn-ghost" id="tf-mirror-save" type="button">${dcT("Apply", "Appliquer")}</button>
    </div>

    <h3 style="margin:14px 0 6px">${dcT("Progress", "Suivi")}</h3>
    <div id="tf-jobs"></div>
  </div>`;
}

let transferPoll = null;
function jobRow(j) {
  const pct = j.total ? Math.min(100, Math.round((j.sent * 100) / j.total)) : 0;
  const kind = { move: dcT("Move", "Déplacement"), copy: dcT("Copy", "Copie"), backup: dcT("Backup", "Sauvegarde"), restore: dcT("Restore", "Récupération") }[j.kind] || j.kind;
  const mb = (n) => (n / 1048576).toFixed(n > 1e8 ? 0 : 1);
  const bar = j.state === "running" ? `<div style="height:6px;background:var(--bg-sunken);border-radius:3px;margin-top:4px"><div style="height:6px;width:${pct}%;background:var(--accent);border-radius:3px"></div></div><span style="font-size:11px;color:var(--text-dim)">${mb(j.sent)} / ${mb(j.total)} Mo (${pct} %)</span>` : "";
  const badge = j.state === "running" ? `<span class="badge badge-blue">${dcT("Running", "En cours")}</span>` : j.state === "done" ? `<span class="badge badge-green">${dcT("Done", "Terminé")}</span>` : `<span class="badge badge-red">${dcT("Error", "Erreur")}</span>`;
  const retry = j.state === "error" ? ` <button class="btn-ghost btn-sm" data-tf-retry="${j.id}">${dcT("Resume", "Reprendre")}</button>` : "";
  return `<tr><td>${kind}</td><td>${escapeHtml(j.title)} → ${escapeHtml(j.target)}${bar}${j.message ? `<div style="font-size:12px;color:${j.state === "error" ? "var(--red)" : "var(--text-dim)"};overflow-wrap:anywhere">${escapeHtml(j.message)}</div>` : ""}</td><td style="white-space:nowrap">${badge}${retry}</td></tr>`;
}

async function refreshJobs() {
  const box = $("#tf-jobs");
  if (!box) { clearInterval(transferPoll); transferPoll = null; return; }
  const jobs = await api("/transfers", { quiet: true }).catch(() => []);
  box.innerHTML = jobs.length ? `<table><tbody>${jobs.slice(0, 12).map(jobRow).join("")}</tbody></table>` : `<div style="color:var(--overlay0);font-size:12px">${dcT("No transfer yet.", "Aucun transfert pour l'instant.")}</div>`;
  $$("[data-tf-retry]", box).forEach((b) => b.addEventListener("click", async () => {
    await api(`/transfers/${b.dataset.tfRetry}/retry`, { method: "POST" });
    refreshJobs();
  }));
  if (jobs.some((j) => j.state === "running") && !transferPoll) transferPoll = setInterval(refreshJobs, 1500);
  if (!jobs.some((j) => j.state === "running") && transferPoll) { clearInterval(transferPoll); transferPoll = null; refreshIncoming(); }
}

async function refreshIncoming() {
  const card = $("#incoming-card");
  if (!card) return;
  const list = await api("/incoming-backups", { quiet: true }).catch(() => []);
  card.innerHTML = `<h2>${ico("archive")} ${dcT("Backups received from other machines", "Sauvegardes reçues d'autres machines")}</h2>` + (list.length
    ? `<table><thead><tr><th>${dcT("From", "De")}</th><th>${dcT("File", "Fichier")}</th><th>${dcT("Size", "Taille")}</th><th>${dcT("Date", "Date")}</th><th></th></tr></thead><tbody>${list.map((b) => `<tr><td>${escapeHtml(b.source)}</td><td>${escapeHtml(b.name)}</td><td>${humanSize(b.size_bytes)}</td><td>${b.modified ? fmtDate(b.modified) : "—"}</td><td><button class="btn-red btn-sm" data-in-del="${escapeHtml(b.source)}/${escapeHtml(b.name)}">${dcT("Delete", "Supprimer")}</button></td></tr>`).join("")}</tbody></table>`
    : `<div class="empty-state">${dcT("Nothing received yet. Other machines can send their backups here (Transfers → Backups to another machine).", "Rien reçu pour l'instant. Les autres machines peuvent envoyer leurs sauvegardes ici (Transferts → Sauvegardes vers une autre machine).")}</div>`);
  $$("[data-in-del]", card).forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog(dcT("Delete this received backup?", "Supprimer cette sauvegarde reçue ?"))) return;
    const [src, ...rest] = b.dataset.inDel.split("/");
    await api(`/incoming-backups/${encodeURIComponent(src)}/${encodeURIComponent(rest.join("/"))}`, { method: "DELETE" });
    refreshIncoming();
  }));
}

function bindTransfers(hub) {
  refreshIncoming();
  refreshJobs();
  const start = async (spec, confirmText) => {
    if (confirmText && !await confirmDialog(confirmText)) return;
    try {
      await api("/transfers/start", { method: "POST", body: JSON.stringify(spec) });
      toast(dcT("Transfer started.", "Transfert démarré."), "success");
      refreshJobs();
    } catch (e) { toast(e.message, "error"); }
  };
  const machine = () => $("#tf-machine")?.value;
  $("#tf-copy")?.addEventListener("click", () => $("#tf-local").value && start({ op: "move_server", server_id: $("#tf-local").value, label: machine(), delete_source: false }));
  $("#tf-move")?.addEventListener("click", () => $("#tf-local").value && start({ op: "move_server", server_id: $("#tf-local").value, label: machine(), delete_source: true },
    dcT("Move this server? It is copied, checked on the other machine, then DELETED from this one.", "Déplacer ce serveur ? Il est copié, vérifié sur l'autre machine, puis SUPPRIMÉ de celle-ci.")));
  const pull = (del) => { const [label, id] = $("#tf-remote").value.split("|"); return label && start({ op: "pull_server", label, remote_id: id, delete_source: del }, del ? dcT("Move here? The original will be DELETED from the other machine once the copy is verified.", "Déplacer ici ? L'original sera SUPPRIMÉ de l'autre machine une fois la copie vérifiée.") : null); };
  $("#tf-pull-copy")?.addEventListener("click", () => pull(false));
  $("#tf-pull-move")?.addEventListener("click", () => pull(true));
  const loadBackups = async () => {
    const sel = $("#tf-bk-file"), id = $("#tf-bk-server")?.value;
    if (!sel || !id) return;
    const list = await api(`/servers/${id}/backups`).catch(() => []);
    sel.innerHTML = list.length ? list.map((b) => `<option value="${escapeHtml(b.name)}">${escapeHtml(b.name)} (${humanSize(b.size_bytes)})</option>`).join("") : `<option value="">${dcT("(no backup)", "(aucune sauvegarde)")}</option>`;
  };
  $("#tf-bk-server")?.addEventListener("change", loadBackups);
  loadBackups();
  $("#tf-bk-send")?.addEventListener("click", () => $("#tf-bk-file").value && start({ op: "send_backup", server_id: $("#tf-bk-server").value, name: $("#tf-bk-file").value, label: $("#tf-bk-machine").value }));
  (async () => {
    const mirrors = await api("/mirrors", { quiet: true }).catch(() => ({}));
    const sync = () => { const m = mirrors[$("#tf-mirror-server")?.value]; if ($("#tf-mirror-machine")) $("#tf-mirror-machine").value = m || ""; };
    $("#tf-mirror-server")?.addEventListener("change", sync);
    sync();
    $("#tf-mirror-save")?.addEventListener("click", async () => {
      const id = $("#tf-mirror-server").value, target = $("#tf-mirror-machine").value || null;
      await api(`/mirrors/${id}`, { method: "PUT", body: JSON.stringify({ target }) });
      mirrors[id] = target;
      toast(target ? dcT("Backups of this server are now copied to ", "Les sauvegardes de ce serveur sont maintenant copiées vers ") + target : dcT("Mirror disabled.", "Miroir désactivé."), "success");
    });
  })();
  // Mise à jour d'une machine distante : vérification, confirmation, puis installation + redémarrage là-bas.
  $$("[data-rm-update]").forEach((b) => b.addEventListener("click", async () => {
    const label = b.dataset.rmUpdate;
    b.disabled = true;
    try {
      const info = await api(`/remote/${encodeURIComponent(label)}/call`, { method: "POST", body: JSON.stringify({ action: "update_check" }) });
      if (info.error) throw new Error(info.error);
      if (!info.update_available) { toast(dcT(`“${label}” is up to date (v${info.current_version}).`, `« ${label} » est à jour (v${info.current_version}).`), "success"); return; }
      if (!info.self_update_supported) { toast(`${label} : ${info.self_update_note || dcT("manual update required", "mise à jour manuelle requise")}`, "error"); return; }
      if (!await confirmDialog(dcT(`Update “${label}” from v${info.current_version} to v${info.latest_version}? It restarts; its running servers stop cleanly and start again.`, `Mettre à jour « ${label} » de v${info.current_version} vers v${info.latest_version} ? Elle redémarre ; ses serveurs en marche s'arrêtent proprement puis repartent.`))) return;
      const r = await api(`/remote/${encodeURIComponent(label)}/call`, { method: "POST", body: JSON.stringify({ action: "update_apply" }) });
      if (r.error) throw new Error(r.error);
      toast(dcT(`“${label}” is restarting on v${r.to}.`, `« ${label} » redémarre en v${r.to}.`), "success");
    } catch (e) { toast(e.message, "error"); } finally { b.disabled = false; }
  }));
}

// ───────────────────────── réseau : domaines, DNS, nginx ─────────────────────────
//
// MCManager ne modifie jamais nginx ni le DNS : il génère la configuration à
// relire et appliquer soi-même (voir src/network.rs pour le pourquoi de chaque mode).

// ───────────────────────── carte du monde : machines, domaines, flux ─────────────────────────

function mapMarkers(net, hub) {
  const L = net.config.locations || {};
  const domains = {};
  for (const sv of net.servers) {
    const d = (net.config.servers || {})[sv.id];
    if (d && d.domain) (domains[sv.remote || "local"] = domains[sv.remote || "local"] || []).push(d.domain);
  }
  const sub = (key, base) => [base, L[key] && L[key].name, domains[key] && domains[key].join(", ")].filter(Boolean).join(" · ");
  const at = (key) => (L[key] ? { lat: L[key].lat, lon: L[key].lon } : {});
  return [
    { id: "local", kind: "local", label: dcT("This machine", "Cette machine"), online: true, sub: sub("local", ""), ...at("local") },
    ...hub.map((h) => ({ id: h.label, kind: "instance", label: h.label, online: h.online, sub: sub(h.label, `${h.host} · ${h.server_count} ${dcT("server(s)", "serveur(s)")}`), ...at(h.label) })),
  ];
}

// Éditeur d'emplacement : ville dans une liste, ou détection par l'IP publique (sur clic uniquement).
function placementEditorHtml(net, hub) {
  const L = net.config.locations || {};
  const rows = [{ key: "local", label: dcT("This machine", "Cette machine"), host: "" }, ...hub.map((h) => ({ key: h.label, label: h.label, host: h.host }))];
  return `<table><thead><tr><th>${dcT("Machine", "Machine")}</th><th>${dcT("Location on the map", "Emplacement sur la carte")}</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><b>${escapeHtml(r.label)}</b></td>
      <td><select data-loc="${escapeHtml(r.key)}"><option value="">${dcT("— not placed —", "— non placée —")}</option>${L[r.key] && !WorldMap.CITIES.some((c) => c[0] === L[r.key].name) ? `<option value="__custom" selected>${escapeHtml(L[r.key].name)}</option>` : ""}${WorldMap.CITIES.map((c) => `<option value="${escapeHtml(c[0])}" ${L[r.key] && L[r.key].name === c[0] ? "selected" : ""}>${escapeHtml(c[0])}</option>`).join("")}</select></td>
      <td><button class="btn-ghost btn-sm" data-geo="${escapeHtml(r.key)}" data-host="${escapeHtml(r.host)}" title="${dcT("Looks up the public IP of this machine (the IP is sent to ipwho.is)", "Recherche l'IP publique de cette machine (l'IP est envoyée à ipwho.is)")}">${ico("map-pin")} ${dcT("Detect", "Détecter")}</button></td></tr>`).join("")}
  </tbody></table>`;
}

function bindPlacementEditor(net, rerender) {
  const save = async (locations) => {
    await api("/network", { method: "PUT", body: JSON.stringify({ ...net.config, locations }) });
    rerender();
  };
  $$("[data-loc]").forEach((sel) => sel.addEventListener("change", async () => {
    const locations = { ...(net.config.locations || {}) };
    const city = WorldMap.CITIES.find((c) => c[0] === sel.value);
    if (city) locations[sel.dataset.loc] = { name: city[0], lat: city[1], lon: city[2] };
    else if (!sel.value) delete locations[sel.dataset.loc];
    else return;
    await save(locations);
  }));
  $$("[data-geo]").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      const g = await api("/network/geolocate", { method: "POST", body: JSON.stringify({ host: b.dataset.host }) });
      await save({ ...(net.config.locations || {}), [b.dataset.geo]: { name: g.name || g.ip, lat: g.lat, lon: g.lon } });
    } catch { b.disabled = false; }
  }));
}

async function renderDomains() {
  const content = $("#content");
  const data = await api("/network");
  const hub = await api("/remote/hub").catch(() => []);
  const cfg = data.config;
  const g = data.generated;

  const block = (id, title, text) => text ? `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0">${title}</h2><button class="btn-ghost" data-copy="${id}">${ico("clipboard-copy")} Copier</button></div>
      <pre id="${id}" style="margin-top:10px;white-space:pre-wrap;word-break:break-all;background:var(--crust);padding:12px;border-radius:8px;font-size:12px;max-height:340px;overflow:auto">${escapeHtml(text)}</pre>
    </div>` : "";

  content.innerHTML = `
    <h1>${ico("link")} Domaines et redirections</h1>
    <div class="subtitle">Donnez un nom à vos serveurs (<code>play.exemple.fr</code>) et à l'interface web (<code>mc.exemple.fr</code>). MCManager <b>génère</b> les enregistrements DNS et les configurations nginx / Caddy ; vous les relisez et les appliquez vous-même (rien n'est modifié automatiquement).</div>

    <div id="net-map"></div>
    <div class="card"><h2>${ico("map-pin")} ${dcT("Where are your machines?", "Où sont vos machines ?")}</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">${dcT("Purely visual: place each machine to see the data flows between them. Nothing is sent anywhere unless you click Detect.", "Purement visuel : placez chaque machine pour voir les flux entre elles. Rien n'est envoyé nulle part tant que vous ne cliquez pas sur Détecter.")}</p>
      ${placementEditorHtml(data, hub)}</div>

    <div class="card">
      <h2>Interface web</h2>
      <div class="form-grid">
        <div class="form-row"><label>Domaine de l'interface (facultatif)</label><input id="nw-web" placeholder="mc.exemple.fr" value="${escapeHtml(cfg.web_domain)}"></div>
        <div class="form-row"><label>Port de l'interface</label><input id="nw-webport" type="number" value="${cfg.web_port}"></div>
        <div class="form-row"><label>IP publique (pour pré-remplir le DNS)</label>
          <div style="display:flex;gap:6px"><input id="nw-ip" placeholder="203.0.113.7" value="${escapeHtml(cfg.public_ip)}"><button class="btn-ghost" id="nw-detect" title="Interroge api.ipify.org">Détecter</button></div></div>
      </div>
    </div>

    <div class="card">
      <h2>Domaine de chaque serveur</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">
        <b>DNS seul (SRV)</b> — recommandé : les joueurs tapent le domaine sans port, même si le serveur écoute sur un autre port. Aucune machine intermédiaire.<br>
        <b>Proxy nginx</b> — pour un port public différent, ou cacher la machine qui héberge réellement le serveur (serveur d'une instance distante, VPS en façade). Un port public par serveur : nginx ne lit pas l'adresse du handshake Minecraft.
      </p>
      ${data.servers.length ? `<table><thead><tr><th>Serveur</th><th>Port</th><th>Domaine</th><th>Mode</th><th>Port public</th></tr></thead><tbody>
        ${data.servers.map((sv) => {
          const sd = cfg.servers[sv.id] || {};
          return `<tr data-nw-row="${sv.id}">
            <td><b>${escapeHtml(sv.name)}</b> ${sv.remote ? `<span class="badge badge-mauve">${ico("network")} ${escapeHtml(sv.remote)}</span>` : ""}</td>
            <td>${sv.port}</td>
            <td><input data-nw="domain" placeholder="play.exemple.fr" value="${escapeHtml(sd.domain || "")}"></td>
            <td><select data-nw="mode"><option value="srv" ${sd.mode !== "proxy" ? "selected" : ""}>DNS seul (SRV)</option><option value="proxy" ${sd.mode === "proxy" ? "selected" : ""}>Proxy nginx</option></select></td>
            <td><input data-nw="public_port" type="number" style="width:90px" value="${sd.public_port || 25565}"></td>
          </tr>`;
        }).join("")}</tbody></table>` : '<div class="empty-state">Aucun serveur.</div>'}
      <div style="margin-top:12px"><button class="btn-green" id="nw-save">Enregistrer et générer</button><span id="nw-msg" style="margin-left:10px;font-size:12px;color:var(--subtext1)"></span></div>
    </div>

    ${block("nw-dns", "Enregistrements DNS (chez votre registrar)", g.dns)}
    ${block("nw-stream", "nginx — proxy TCP des serveurs Minecraft", g.nginx_stream)}
    ${block("nw-web-conf", "nginx — interface web (HTTP + WebSocket)", g.nginx_web)}
    ${block("nw-caddy", "Caddy — interface web (HTTPS automatique, plus simple)", g.caddy)}
    ${g.notes.length ? `<div class="card"><h2>À savoir</h2><ul style="margin:0;padding-left:18px;color:var(--subtext1);font-size:13px;line-height:1.6">${g.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul></div>` : ""}
  `;

  WorldMap.mount($("#net-map"), { markers: mapMarkers(data, hub), arcs: hub.map((h) => ["local", h.label, h.online]), legendOnline: dcT("Online", "En ligne"), legendOffline: dcT("Offline", "Hors ligne") });
  bindPlacementEditor(data, renderDomains);
  $$("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#" + b.dataset.copy).textContent); toast("Copié.", "success"); }
    catch { toast("Copie impossible : sélectionnez le texte à la main.", "error"); }
  }));
  $("#nw-detect").addEventListener("click", async () => {
    try { $("#nw-ip").value = (await api("/network/detect-ip", { method: "POST" })).ip; } catch {}
  });
  $("#nw-save").addEventListener("click", async () => {
    const servers = {};
    $$("[data-nw-row]").forEach((row) => {
      const domain = row.querySelector('[data-nw="domain"]').value.trim().toLowerCase();
      if (!domain) return;
      servers[row.dataset.nwRow] = { domain, mode: row.querySelector('[data-nw="mode"]').value, public_port: parseInt(row.querySelector('[data-nw="public_port"]').value, 10) || 25565 };
    });
    await api("/network", { method: "PUT", body: JSON.stringify({
      web_domain: $("#nw-web").value.trim().toLowerCase(),
      web_port: parseInt($("#nw-webport").value, 10) || 7777,
      public_ip: $("#nw-ip").value.trim(),
      servers,
      locations: cfg.locations || {},
    }) });
    toast("Réseau enregistré.", "success");
    await refreshServerList();
    renderDomains();
  });
}

// ───────────────────────── utilisateurs & connexions (mode serveur) ─────────────────────────

async function renderUsers() {
  const content = $("#content");
  const sessions = await (await fetch("/auth/sessions")).json().catch(() => []);
  const amAdmin = !!state.me?.admin;
  const users = amAdmin ? await (await fetch("/auth/users")).json().catch(() => []) : [];

  content.innerHTML = `
    <h1>${ico("users")} ${t('view.users')}</h1>
    <div class="subtitle">Plusieurs personnes peuvent être connectées en même temps, chacune avec son compte et autant d'appareils qu'elle veut. Les modifications de fichiers sont « dernier enregistrement gagnant » : évitez d'éditer le même fichier à deux.</div>

    <div class="card">
      <h2>Connexions actives</h2>
      <table><thead><tr><th>Utilisateur</th><th>Adresse</th><th>Navigateur</th><th>Dernière activité</th><th></th></tr></thead><tbody>
        ${sessions.map((s) => `<tr>
          <td><b>${escapeHtml(s.username)}</b> ${s.current ? '<span class="badge badge-blue">vous</span>' : ""}</td>
          <td>${escapeHtml(s.ip)}</td>
          <td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(s.user_agent)}">${escapeHtml(s.user_agent || "—")}</td>
          <td>${fmtDate(s.last_seen)}</td>
          <td>${s.current ? "" : `<button class="btn-red" data-kick="${escapeHtml(s.id)}">Déconnecter</button>`}</td>
        </tr>`).join("")}
      </tbody></table>
    </div>

    <div class="card">
      <h2>Mon mot de passe</h2>
      <div class="form-grid">
        <div class="form-row"><label>Mot de passe actuel</label><input id="pw-cur" type="password" autocomplete="current-password"></div>
        <div class="form-row"><label>Nouveau (8 caractères min.)</label><input id="pw-new" type="password" autocomplete="new-password"></div>
      </div>
      <button class="btn-blue" id="pw-save">Changer (déconnecte tous mes appareils)</button>
    </div>

    ${state.me ? `<div class="card" id="totp-card">
      <h2>${ico("shield-check")} ${dcT("Two-factor authentication", "Double authentification")}</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:8px">${dcT("A 6-digit code from an authenticator app (Aegis, 2FAS, Google Authenticator...) is asked after your password. Recommended for administrators, especially when MCManager is reachable from the Internet.", "Un code à 6 chiffres d'une application d'authentification (Aegis, 2FAS, Google Authenticator...) est demandé après votre mot de passe. Recommandé pour les administrateurs, surtout si MCManager est joignable depuis Internet.")}</p>
      ${state.me.totp_enabled ? `
        <div style="margin-bottom:8px"><span class="badge badge-green">${dcT("Enabled", "Activée")}</span></div>
        <div class="form-grid">
          <div class="form-row"><label>${dcT("Password", "Mot de passe")}</label><input id="totp-off-pass" type="password" autocomplete="current-password"></div>
          <div class="form-row"><label>${dcT("Current code or recovery code", "Code actuel ou code de secours")}</label><input id="totp-off-code" autocomplete="off"></div>
        </div>
        <button class="btn-red" id="totp-off">${dcT("Disable", "Désactiver")}</button>` : `
        <div id="totp-setup-area"><button class="btn-blue" id="totp-start">${dcT("Set up", "Configurer")}</button></div>`}
    </div>` : ""}

    ${amAdmin ? `
    <div class="card">
      <h2>Comptes</h2>
      <table><thead><tr><th>Utilisateur</th><th>Rôle</th><th>Créé le</th><th></th></tr></thead><tbody>
        ${users.map((u) => `<tr><td><b>${escapeHtml(u.username)}</b></td><td>${u.admin ? "administrateur" : "utilisateur"}</td><td>${fmtDate(u.created_at)}</td><td style="white-space:nowrap">${u.totp_enabled ? `<button class="btn-ghost" data-reset-totp="${escapeHtml(u.username)}" title="${dcT("Reset two-factor authentication", "Réinitialiser la double authentification")}">${ico("shield-check")} 2FA ↺</button> ` : ""}${u.admin ? "" : `<button class="btn-ghost" data-access="${escapeHtml(u.username)}">${ico("key-round")} ${dcT("Access", "Accès")}</button> `}<button class="btn-red" data-deluser="${escapeHtml(u.username)}">Supprimer</button></td></tr>`).join("")}
      </tbody></table>
      <div id="access-editor"></div>
      <h2 style="margin-top:16px">Ajouter un compte</h2>
      <div class="form-grid">
        <div class="form-row"><label>Nom</label><input id="nu-name" autocomplete="off"></div>
        <div class="form-row"><label>Mot de passe</label><input id="nu-pass" type="password" autocomplete="new-password"></div>
        <div class="form-row"><label><input type="checkbox" id="nu-admin"> Administrateur (comptes, jumelage de machines)</label></div>
        <div class="form-row"><label>${dcT("Access to all servers", "Accès à tous les serveurs")}</label><select id="nu-level">${levelOptions("")}</select></div>
      </div>
      <button class="btn-green" id="nu-add">Créer</button>
    </div>` : ""}
  `;

  const post = async (url, body, method = "POST") => {
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.error || `Erreur ${r.status}`, "error"); throw new Error(d.error); }
    return d;
  };
  $$("[data-kick]").forEach((b) => b.addEventListener("click", async () => { await post(`/auth/sessions/${b.dataset.kick}`, null, "DELETE"); renderUsers(); }));
  $("#pw-save").addEventListener("click", async () => {
    await post("/auth/password", { current: $("#pw-cur").value, new: $("#pw-new").value });
    location.reload();
  });
  $("#totp-start")?.addEventListener("click", async () => {
    const d = await post("/auth/totp/setup", {});
    const spaced = d.secret.replace(/(.{4})/g, "$1 ").trim();
    $("#totp-setup-area").innerHTML = `
      <p style="font-size:13px">${dcT("1. In your authenticator app choose “enter a setup key” (or open the link on your phone) and use:", "1. Dans votre application d'authentification, choisissez « saisir une clé » (ou ouvrez le lien sur votre téléphone) :")}</p>
      <p><code style="font-size:15px;user-select:all">${escapeHtml(spaced)}</code> — <a href="${escapeHtml(d.otpauth_uri)}">${dcT("open in app", "ouvrir dans l'application")}</a></p>
      <p style="font-size:13px">${dcT("2. Type the 6-digit code it shows:", "2. Saisissez le code à 6 chiffres affiché :")}</p>
      <div style="display:flex;gap:8px"><input id="totp-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" style="width:140px"><button class="btn-green" id="totp-confirm">${dcT("Enable", "Activer")}</button></div>`;
    $("#totp-confirm").addEventListener("click", async () => {
      const r = await post("/auth/totp/enable", { code: $("#totp-code").value });
      $("#totp-setup-area").innerHTML = `
        <div class="badge badge-red" style="display:block;white-space:normal;margin-bottom:8px">${dcT("Save these recovery codes now: each works once and they will not be shown again.", "Notez ces codes de secours maintenant : chacun ne sert qu'une fois et ils ne seront plus affichés.")}</div>
        <pre style="user-select:all;font-size:15px;line-height:1.6">${r.recovery_codes.map(escapeHtml).join("\n")}</pre>
        <button class="btn-blue" id="totp-done">${dcT("I saved them", "C'est noté")}</button>`;
      $("#totp-done").addEventListener("click", () => { state.me.totp_enabled = true; renderUsers(); });
    });
  });
  $("#totp-off")?.addEventListener("click", async () => {
    await post("/auth/totp/disable", { password: $("#totp-off-pass").value, code: $("#totp-off-code").value });
    state.me.totp_enabled = false;
    toast(dcT("Two-factor authentication disabled", "Double authentification désactivée"), "success");
    renderUsers();
  });
  $$("[data-reset-totp]").forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog(dcT(`Reset two-factor authentication of “${b.dataset.resetTotp}”?`, `Réinitialiser la double authentification de « ${b.dataset.resetTotp} » ?`))) return;
    await post(`/auth/users/${encodeURIComponent(b.dataset.resetTotp)}/totp`, null, "DELETE");
    renderUsers();
  }));
  $("#nu-add")?.addEventListener("click", async () => {
    await post("/auth/users", { username: $("#nu-name").value.trim(), password: $("#nu-pass").value, admin: $("#nu-admin").checked, default_level: $("#nu-level").value || null });
    toast("Compte créé.", "success");
    renderUsers();
  });
  $$("[data-deluser]").forEach((b) => b.addEventListener("click", async () => {
    if (!await confirmDialog(`Supprimer le compte « ${b.dataset.deluser} » ?`)) return;
    await post(`/auth/users/${encodeURIComponent(b.dataset.deluser)}`, null, "DELETE");
    renderUsers();
  }));
  $$("[data-access]").forEach((b) => b.addEventListener("click", () => openAccessEditor(users.find((u) => u.username === b.dataset.access), post)));
  if (amAdmin) loadAudit();
}

// `withNone` : propose « Aucun accès » (niveau par défaut) ; sinon la liste des 4 niveaux seule (exceptions par serveur).
const levelOptions = (cur, withNone = true) => [...(withNone ? [["", dcT("No access", "Aucun accès")]] : []), ["view", dcT("View (read-only)", "Voir (lecture seule)")], ["console", dcT("Console (+ commands)", "Console (+ commandes)")], ["control", dcT("Control (+ start/stop)", "Contrôle (+ démarrer/arrêter)")], ["manage", dcT("Manage (+ files, mods, backups…)", "Gérer (+ fichiers, mods, sauvegardes…)")]]
  .map(([v, l]) => `<option value="${v}" ${v === (cur || "") ? "selected" : ""}>${l}</option>`).join("");

// Droits d'un compte : un niveau pour tous les serveurs + des exceptions par serveur (monter ou descendre).
function openAccessEditor(user, post) {
  const box = $("#access-editor");
  box.innerHTML = `<div class="card" style="margin-top:12px;border:1px solid var(--blue)">
    <h2>${ico("key-round")} ${dcT("Access of", "Accès de")} « ${escapeHtml(user.username)} »</h2>
    <p style="color:var(--overlay0);font-size:12px;margin-bottom:8px">${dcT("Level on all servers (including ones created later), then optional exceptions per server. Only administrators can create/delete servers, change settings, Discord, domains, remote machines and accounts.", "Niveau sur tous les serveurs (y compris ceux créés plus tard), puis des exceptions par serveur. Seuls les administrateurs créent/suppriment des serveurs et gèrent réglages, Discord, domaines, machines distantes et comptes.")}</p>
    <div class="form-row"><label>${dcT("All servers", "Tous les serveurs")}</label><select id="ax-default">${levelOptions(user.default_level)}</select></div>
    <table><thead><tr><th>${dcT("Server", "Serveur")}</th><th>${dcT("Level (overrides the above)", "Niveau (remplace le précédent)")}</th></tr></thead><tbody>
      ${state.servers.map((sv) => `<tr><td>${escapeHtml(sv.name)}</td><td><select data-ax="${sv.id}"><option value="">${dcT("— same as above —", "— comme ci-dessus —")}</option>${levelOptions((user.servers || {})[sv.id], false)}</select></td></tr>`).join("")}
    </tbody></table>
    <div style="margin-top:10px"><button class="btn-green" id="ax-save">${t('common.save')}</button> <button class="btn-ghost" id="ax-cancel">${dcT("Cancel", "Annuler")}</button></div></div>`;
  $("#ax-cancel").addEventListener("click", () => { box.innerHTML = ""; });
  $("#ax-save").addEventListener("click", async () => {
    const servers = {};
    $$("[data-ax]").forEach((sel) => { if (sel.value) servers[sel.dataset.ax] = sel.value; });
    await post(`/auth/users/${encodeURIComponent(user.username)}/access`, { default_level: $("#ax-default").value || null, servers }, "PUT");
    toast(dcT("Access updated (effective immediately).", "Droits mis à jour (effet immédiat)."), "success");
    renderUsers();
  });
}

// Journal d'audit : qui a fait quoi, quand, depuis où (voir src/audit.rs : jamais de contenu ni de secret).
async function loadAudit(params = {}) {
  const qs = new URLSearchParams({ limit: "200", ...params }).toString();
  let entries = [];
  try { entries = await (await fetch(`/api/audit?${qs}`)).json(); } catch {}
  const box = $("#audit-card") || (() => { const d = document.createElement("div"); d.id = "audit-card"; d.className = "card"; $("#content").appendChild(d); return d; })();
  box.innerHTML = `<h2>${ico("scroll-text")} ${dcT("Audit log", "Journal d'audit")}</h2>
    <p style="color:var(--overlay0);font-size:12px;margin-bottom:8px">${dcT("Every change, every refused access, every sign-in, plus actions of paired machines and the Discord bot. Contents of commands, files and passwords are never recorded.", "Toute modification, tout accès refusé, toute connexion, ainsi que les actions des machines jumelées et du bot Discord. Le contenu des commandes, des fichiers et les mots de passe ne sont jamais enregistrés.")}</p>
    <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap">
      <input id="au-q" placeholder="${dcT("Search…", "Rechercher…")}" value="${escapeHtml(params.q || "")}" style="max-width:240px">
      <input id="au-user" placeholder="${dcT("User", "Utilisateur")}" value="${escapeHtml(params.user || "")}" style="max-width:160px">
      <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="au-denied" style="width:auto" ${params.only_denied ? "checked" : ""}> ${dcT("Denied only", "Refus seulement")}</label>
      <button class="btn-ghost" id="au-go">${dcT("Filter", "Filtrer")}</button>
    </div>
    <div style="max-height:380px;overflow:auto"><table><thead><tr><th>${dcT("When", "Quand")}</th><th>${dcT("Who", "Qui")}</th><th>IP</th><th>${dcT("What", "Quoi")}</th><th></th></tr></thead><tbody>
      ${entries.map((e) => `<tr><td style="white-space:nowrap">${fmtDate(e.ts)}</td><td>${escapeHtml(e.user)}</td><td>${escapeHtml(e.ip || "")}</td>
        <td style="font-size:12px;word-break:break-all">${e.method ? `<code>${escapeHtml(e.method)} ${escapeHtml(e.path || "")}</code> ` : ""}${escapeHtml(e.detail || "")}</td>
        <td>${e.status ? `<span class="badge ${e.status >= 400 ? "badge-red" : "badge-green"}">${e.status}</span>` : ""}</td></tr>`).join("") || `<tr><td colspan="5" class="empty-state">${dcT("Nothing yet.", "Rien pour l'instant.")}</td></tr>`}
    </tbody></table></div>`;
  $("#au-go").addEventListener("click", () => loadAudit({ q: $("#au-q").value.trim(), user: $("#au-user").value.trim(), ...($("#au-denied").checked ? { only_denied: "true" } : {}) }));
}

// ───────────────────────── docs ─────────────────────────

// ───────────────────────── assistant IA ─────────────────────────

state.aiChatHistory = state.aiChatHistory || [];

async function renderAssistant() {
  const content = $("#content");
  const s = currentServer();
  let cfg;
  try {
    cfg = await api("/ai/config");
  } catch {
    cfg = { provider: "anthropic", model: "", ollama_base_url: "", omniroute_base_url: "", tools_mode: "ask", has_key: false, masked_key: "" };
  }

  content.innerHTML = `
    <h1>${ico("bot")} ${t('view.assistant')}</h1>
    <p class="subtitle">Suggestions personnalisées sur quoi ajouter, modifier ou réparer sur votre serveur. Votre clé API reste stockée localement et est envoyée uniquement au fournisseur choisi — jamais à un serveur MCManager.</p>
    <div class="card">
      <h2>Fournisseur</h2>
      <div class="form-grid">
        <div class="form-row">
          <label>Fournisseur</label>
          <select id="ai-provider">
            <option value="anthropic" ${cfg.provider === "anthropic" ? "selected" : ""}>Anthropic (Claude)</option>
            <option value="openai" ${cfg.provider === "openai" ? "selected" : ""}>OpenAI (GPT)</option>
            <option value="gemini" ${cfg.provider === "gemini" ? "selected" : ""}>Google Gemini</option>
            <option value="ollama" ${cfg.provider === "ollama" ? "selected" : ""}>Ollama (local)</option>
            <option value="omniroute" ${cfg.provider === "omniroute" ? "selected" : ""}>OmniRoute (passerelle multi-fournisseurs)</option>
          </select>
        </div>
        <div class="form-row" id="ai-key-row">
          <label>Clé API ${cfg.has_key ? `<span class="meta">(actuelle : ${escapeHtml(cfg.masked_key)})</span>` : ""}</label>
          <input id="ai-key" type="password" placeholder="${cfg.has_key ? "Laisser vide pour conserver la clé actuelle" : "Collez votre clé API ici"}">
        </div>
        <div class="form-row" id="ai-ollama-row" style="${cfg.provider === "ollama" ? "" : "display:none"}">
          <label>URL Ollama local</label>
          <input id="ai-ollama-url" placeholder="http://127.0.0.1:11434" value="${escapeHtml(cfg.ollama_base_url || "")}">
        </div>
        <div class="form-row" id="ai-omniroute-row" style="${cfg.provider === "omniroute" ? "" : "display:none"}">
          <label>URL OmniRoute</label>
          <input id="ai-omniroute-url" placeholder="http://127.0.0.1:20128/v1" value="${escapeHtml(cfg.omniroute_base_url || "")}">
          <p style="color:var(--overlay0);font-size:12px;margin-top:4px">
            Auto-hébergé (<a href="https://github.com/diegosouzapw/OmniRoute" target="_blank" rel="noopener">github.com/diegosouzapw/OmniRoute</a>,
            <a href="https://omniroute.online/" target="_blank" rel="noopener">omniroute.online</a>) — passerelle vers 300+ fournisseurs (Claude, GPT, Gemini, Kimi, DeepSeek...)
            derrière une seule clé. Par défaut sur l'adresse locale du tableau de bord ; changez l'URL si vous faites tourner OmniRoute ailleurs. La clé API se récupère dans son Dashboard → Endpoints.
          </p>
        </div>
        <div class="form-row">
          <label>${dcT("Tools mode", "Mode des outils")}</label>
          <select id="ai-tools-mode">
            ${[["off", "Désactivés — réponses en texte seulement", "Off — text answers only"], ["read", "Lecture — consulter l'état, la console, les mods, le web", "Read — inspect status, console, mods, the web"], ["ask", "Confirmer — chaque modification demande votre accord (recommandé)", "Ask — every change needs your approval (recommended)"], ["auto", "Automatique — modifie sans demander (à vos risques)", "Auto — changes without asking (at your own risk)"]]
              .map(([v, fr, en]) => `<option value="${v}" ${(cfg.tools_mode || "ask") === v ? "selected" : ""}>${dcT(en, fr)}</option>`).join("")}
          </select>
        </div>
        <div class="form-row">
          <label>Modèle</label>
          <div style="display:flex;gap:8px">
            <select id="ai-model" style="flex:1"><option value="${escapeHtml(cfg.model || "")}">${escapeHtml(cfg.model || "(par défaut)")}</option></select>
            <button class="btn-ghost" id="ai-load-models" type="button">${ico("refresh-cw")} Détecter les modèles</button>
          </div>
        </div>
      </div>
      <button class="btn-green" id="ai-save">${t('common.save')}</button>
      <p style="color:var(--overlay0);font-size:12px;margin-top:8px">
        La clé est chiffrée sur disque (AES-256-GCM) avec une clé de chiffrement générée localement et stockée séparément, accès restreint au propriétaire du compte. C'est une vraie protection contre une copie/sauvegarde accidentelle du seul fichier de config, mais pas l'équivalent d'un trousseau système : la clé de déchiffrement reste sur la même machine.
        Pour Ollama local, aucune clé n'est nécessaire ; l'assistant peut, avec tous les fournisseurs, consulter l'état du serveur, chercher sur le web et — selon le mode des outils — modifier le serveur après votre accord. Le contenu des pages web et de la console est traité comme une donnée, jamais comme une instruction.
      </p>
    </div>
    <div class="card" style="display:flex;flex-direction:column;flex:1;min-height:360px">
      <h2>Discussion ${s ? `— <span class="meta">${escapeHtml(s.name)}</span>` : '<span class="meta">(aucun serveur sélectionné — conseils génériques)</span>'}</h2>
      <div id="ai-chat-log" class="console" style="flex:1"></div>
      <div class="console-input-row">
        <input id="ai-chat-input" placeholder="Ex : Comment réduire le lag ? Quel plugin pour la protection anti-grief ?">
        <button class="btn-blue" id="ai-chat-send">Envoyer</button>
        <button class="btn-ghost hidden" id="ai-chat-stop" type="button">${ico("square")} ${dcT("Stop", "Arrêter")}</button>
      </div>
    </div>
  `;

  $("#ai-provider").addEventListener("change", (e) => {
    $("#ai-ollama-row").style.display = e.target.value === "ollama" ? "" : "none";
    $("#ai-omniroute-row").style.display = e.target.value === "omniroute" ? "" : "none";
    $("#ai-key-row").style.display = e.target.value === "ollama" ? "none" : "";
  });

  // Auto-detect provider from the shape of a pasted key (sk-ant-... /
  // sk-... / AIza...), mirroring the same heuristic the backend uses.
  // OmniRoute keys have no fixed public prefix, so they aren't auto-detected
  // this way - pick "OmniRoute" from the dropdown manually.
  $("#ai-key").addEventListener("input", (e) => {
    const k = e.target.value.trim();
    let detected = null;
    if (k.startsWith("sk-ant-")) detected = "anthropic";
    else if (k.startsWith("sk-")) detected = "openai";
    else if (k.startsWith("AIza")) detected = "gemini";
    if (detected) {
      $("#ai-provider").value = detected;
      $("#ai-provider").dispatchEvent(new Event("change"));
    }
  });

  $("#ai-load-models").addEventListener("click", async () => {
    const btn = $("#ai-load-models");
    btn.disabled = true;
    btn.textContent = "Détection…";
    try {
      // Save current provider/key/url first so the backend can use them to query models.
      await api("/ai/config", { method: "POST", body: JSON.stringify({
        provider: $("#ai-provider").value,
        api_key: $("#ai-key").value,
        model: $("#ai-model").value || "",
        ollama_base_url: $("#ai-ollama-url").value || "",
        omniroute_base_url: $("#ai-omniroute-url").value || "",
        tools_mode: $("#ai-tools-mode").value,
      }) });
      const models = await api("/ai/models");
      const sel = $("#ai-model");
      const current = sel.value;
      sel.innerHTML = models.length
        ? models.map((m) => `<option value="${escapeHtml(m)}" ${m === current ? "selected" : ""}>${escapeHtml(m)}</option>`).join("")
        : `<option value="">(aucun modèle détecté)</option>`;
      toast(models.length ? `${models.length} modèle(s) trouvé(s).` : "Aucun modèle détecté.", models.length ? "success" : "error");
    } catch (e) {
      toast(e.message || "Échec de la détection des modèles.", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Détecter les modèles";
    }
  });

  $("#ai-save").addEventListener("click", async () => {
    try {
      await api("/ai/config", { method: "POST", body: JSON.stringify({
        provider: $("#ai-provider").value,
        api_key: $("#ai-key").value,
        model: $("#ai-model").value || "",
        ollama_base_url: $("#ai-ollama-url").value || "",
        omniroute_base_url: $("#ai-omniroute-url").value || "",
        tools_mode: $("#ai-tools-mode").value,
      }) });
      toast("Configuration de l'assistant enregistrée.", "success");
      renderAssistant();
    } catch (e) {
      toast(e.message || "Échec de l'enregistrement.", "error");
    }
  });

  renderAiChatLog();
  $("#ai-chat-log").addEventListener("click", onAiLogClick);
  $("#ai-chat-send").addEventListener("click", sendAiChat);
  $("#ai-chat-stop").addEventListener("click", stopAiChat);
  $("#ai-chat-input").addEventListener("keydown", (e) => { if (e.key === "Enter") sendAiChat(); });
  setAiBusy(!!aiAbort);
}

// ───────────────────────── markdown minimal (chat IA) ─────────────────────────

/// Small, self-contained Markdown → HTML converter for the AI chat bubbles -
/// no CDN dependency, just the subset an LLM actually uses in practice:
/// fenced code blocks, inline code, bold/italic, headers, bullet/numbered
/// lists, links. Input is escaped first, so nothing in a response (however
/// the provider phrases it) can inject markup.
function renderMarkdownLite(text) {
  const codeBlocks = [];
  // Pull fenced code blocks out first so their content isn't mangled by
  // the later inline-formatting passes (a `**` inside a code sample
  // shouldn't turn into bold).
  let working = escapeHtml(text).replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    codeBlocks.push(`<pre class="md-code"><code>${code.replace(/\n$/, "")}</code></pre>`);
    return `\u0000CODEBLOCK${codeBlocks.length - 1}\u0000`;
  });

  working = working
    .replace(/^### (.*)$/gm, "<h4>$1</h4>")
    .replace(/^## (.*)$/gm, "<h4>$1</h4>")
    .replace(/^# (.*)$/gm, "<h4>$1</h4>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<i>$1</i>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  // Bullet/numbered lists: group consecutive matching lines into one
  // <ul>/<ol> rather than wrapping each line individually.
  const lines = working.split("\n");
  const out = [];
  let listType = null;
  for (const line of lines) {
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const type = bullet ? "ul" : "ol";
      if (listType !== type) {
        if (listType) out.push(`</${listType}>`);
        out.push(`<${type}>`);
        listType = type;
      }
      out.push(`<li>${(bullet || numbered)[1]}</li>`);
    } else {
      if (listType) { out.push(`</${listType}>`); listType = null; }
      out.push(line);
    }
  }
  if (listType) out.push(`</${listType}>`);

  let html = out.join("\n").replace(/\n/g, "<br>").replace(/(<\/(ul|ol|li|h4)>)<br>/g, "$1");
  html = html.replace(/\u0000CODEBLOCK(\d+)\u0000/g, (_, i) => codeBlocks[Number(i)]);
  return html;
}

// Chaque message de l'assistant est une suite de « parts » : texte, pastille d'outil ou erreur.
// Les pastilles affichent l'état (en cours / en attente / fait / erreur / refusé) ; les demandes de
// confirmation portent les boutons Approuver / Refuser.
let aiAbort = null;
let aiRenderQueued = false;

function aiAssistantText(m) {
  return (m.parts || []).filter((p) => p.type === "text").map((p) => p.text).join("");
}

function aiToolPill(p) {
  const st = { pending: ["shield-check", dcT("Waiting for your approval", "En attente de votre accord")], running: ["square", dcT("Running", "En cours")], ok: ["check", dcT("Done", "Fait")], error: ["triangle-alert", dcT("Error", "Erreur")], denied: ["x", dcT("Refused", "Refusé")] }[p.status] || ["square", ""];
  const spin = p.status === "running" ? '<span class="ai-spin" aria-hidden="true"></span>' : ico(st[0]);
  const detail = p.summary && p.status !== "pending" ? ` — ${escapeHtml(p.summary)}` : "";
  const actions = p.status === "pending"
    ? `<span class="ai-tool-actions"><button class="btn-green btn-sm" data-ai-approve="${escapeHtml(p.id)}">${dcT("Approve", "Approuver")}</button> <button class="btn-ghost btn-sm" data-ai-deny="${escapeHtml(p.id)}">${dcT("Refuse", "Refuser")}</button></span>`
    : "";
  return `<div class="ai-tool ai-tool-${p.status}" title="${escapeHtml(st[1])}">${spin}<span class="ai-tool-label">${escapeHtml(p.label)}${detail}</span>${actions}</div>`;
}

function aiMessageHtml(m) {
  const who = m.role === "user" ? dcT("You", "Vous") : "Assistant";
  if (m.role === "user") return `<div class="ai-msg ai-msg-user"><b>${who} :</b> ${escapeHtml(m.content).replace(/\n/g, "<br>")}</div>`;
  const body = (m.parts || []).map((p) => {
    if (p.type === "text") return p.text ? `<div class="ai-text">${renderMarkdownLite(p.text)}</div>` : "";
    if (p.type === "tool") return aiToolPill(p);
    return `<div class="ai-error">${ico("triangle-alert")} ${escapeHtml(p.text)}</div>`;
  }).join("");
  const wait = m.streaming && !(m.parts || []).length ? `<span class="ai-spin" aria-hidden="true"></span> ${dcT("Thinking…", "L'assistant réfléchit…")}` : "";
  return `<div class="ai-msg ai-msg-assistant"><b>${who} :</b> ${body}${wait}</div>`;
}

function renderAiChatLog() {
  const log = $("#ai-chat-log");
  if (!log) return;
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.innerHTML = state.aiChatHistory.length
    ? state.aiChatHistory.map(aiMessageHtml).join("")
    : `<div class="empty-state">${dcT("Ask about your server — mods to install, performance settings, why it lags...", "Posez une question sur votre serveur — mods à installer, réglages de perf, pourquoi ça lag...")}</div>`;
  if (nearBottom) log.scrollTop = log.scrollHeight;
}

// Le rendu Markdown progressif est limité à une image d'écran : des dizaines de fragments par seconde ne coûtent qu'un rendu.
function scheduleAiRender() {
  if (aiRenderQueued) return;
  aiRenderQueued = true;
  requestAnimationFrame(() => { aiRenderQueued = false; renderAiChatLog(); });
}

function setAiBusy(busy) {
  const send = $("#ai-chat-send"), stop = $("#ai-chat-stop");
  if (send) send.disabled = busy;
  if (stop) stop.classList.toggle("hidden", !busy);
}

// Décodage SSE : blocs séparés par une ligne vide, champs « event: » et « data: ».
async function readAiStream(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
      if (!data) continue;
      try { onEvent(JSON.parse(data)); } catch { /* fragment illisible : ignoré */ }
    }
  }
}

function applyAiEvent(asst, ev) {
  const parts = asst.parts;
  if (ev.type === "delta") {
    const last = parts[parts.length - 1];
    if (last && last.type === "text") last.text += ev.text; else parts.push({ type: "text", text: ev.text });
  } else if (ev.type === "tool_start") {
    parts.push({ type: "tool", id: ev.id, name: ev.name, label: state.lang === "fr" ? ev.label_fr : ev.label_en, status: ev.needs_approval ? "pending" : "running", summary: "" });
  } else if (ev.type === "tool_end") {
    const p = parts.find((x) => x.type === "tool" && x.id === ev.id);
    if (p) { p.status = ev.denied ? "denied" : ev.ok ? "ok" : "error"; p.summary = ev.summary || ""; }
  } else if (ev.type === "error") {
    parts.push({ type: "error", text: ev.message });
  }
}

async function sendAiChat() {
  if (aiAbort) return;
  const input = $("#ai-chat-input");
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  // Historique envoyé au serveur : texte seulement (les pastilles d'outils n'en font pas partie).
  const history = state.aiChatHistory.map((m) => ({ role: m.role, content: m.role === "user" ? m.content : aiAssistantText(m) })).filter((m) => m.content);
  const asst = { role: "assistant", parts: [], streaming: true };
  state.aiChatHistory.push({ role: "user", content: message }, asst);
  renderAiChatLog();
  const s = currentServer();
  aiAbort = new AbortController();
  setAiBusy(true);
  try {
    const res = await fetch("/api/ai/chat/stream", {
      method: "POST", signal: aiAbort.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, history, server_id: s ? s.id : null }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && state.authRequired) showLogin();
      throw new Error(data.error || `Erreur ${res.status}`);
    }
    await readAiStream(res, (ev) => { applyAiEvent(asst, ev); scheduleAiRender(); });
  } catch (e) {
    if (e.name !== "AbortError") asst.parts.push({ type: "error", text: e.message || "Erreur lors de la requête à l'assistant." });
    else asst.parts.push({ type: "error", text: dcT("Stopped.", "Arrêté.") });
  } finally {
    asst.streaming = false;
    // Une pastille restée « en cours » ou « en attente » après l'arrêt ne l'est plus.
    for (const p of asst.parts) if (p.type === "tool" && (p.status === "running" || p.status === "pending")) { p.status = "denied"; p.summary = dcT("interrupted", "interrompu"); }
    aiAbort = null;
    setAiBusy(false);
    renderAiChatLog();
  }
}

function stopAiChat() { if (aiAbort) aiAbort.abort(); }

// Boutons Approuver / Refuser (délégation : le journal est redessiné à chaque fragment).
async function onAiLogClick(e) {
  const yes = e.target.closest("[data-ai-approve]"), no = e.target.closest("[data-ai-deny]");
  const btn = yes || no;
  if (!btn) return;
  const id = btn.dataset.aiApprove || btn.dataset.aiDeny;
  for (const m of state.aiChatHistory) for (const p of m.parts || []) if (p.type === "tool" && p.id === id) p.status = yes ? "running" : "denied";
  renderAiChatLog();
  try { await api("/ai/approve", { method: "POST", body: JSON.stringify({ id, approve: !!yes }) }); } catch { /* demande expirée : l'événement de fin le dira */ }
}

// Détection des Java installés (JAVA_HOME, Homebrew, /usr/lib/jvm, Program Files...). Un clic sur un résultat remplit le champ.
function bindJavaDetect(buttonSel, inputSel, foundSel, mcVersion) {
  const btn = $(buttonSel);
  if (!btn) return;
  btn.addEventListener("click", async () => {
    const box = $(foundSel);
    box.textContent = "Recherche…";
    try {
      const res = await api(`/java/detect${mcVersion ? `?mc_version=${encodeURIComponent(mcVersion)}` : ""}`);
      if (!res.installs.length) { box.textContent = "Aucun Java trouvé : installez-en un (voir Docs & tutos)."; return; }
      box.innerHTML = (res.required_major ? `<div style="color:var(--overlay0)">Minecraft ${escapeHtml(mcVersion)} demande Java ${res.required_major} ou plus.</div>` : "")
        + res.installs.map((j) => `<div><a href="#" data-java="${escapeHtml(j.path)}" style="color:var(--accent)">${escapeHtml(j.path)}</a> — Java ${j.major}${j.compatible === false ? ` <span style="color:var(--red)">(trop ancien)</span>` : j.compatible ? ` <span style="color:var(--green)">(convient)</span>` : ""}</div>`).join("");
      box.querySelectorAll("[data-java]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); $(inputSel).value = a.dataset.java; }));
    } catch (e) {
      box.textContent = e.message || "Détection impossible.";
    }
  });
}

function renderDocs() {
  const content = $("#content");
  const sections = [1, 2, 3, 4, 5, 6].map((n) => `
      <h3>${t(`docs.s${n}_h`)}</h3>
      <p>${t(`docs.s${n}_p`)}</p>`).join("");
  content.innerHTML = `
    <h1>${t('docs.title')}</h1>
    <div class="card doc-block">${sections}
    </div>
  `;
}

// ───────────────────────── settings ─────────────────────────

let dcDetect = { guilds: [], roles: [], channels: [], invite_url: "" };
const dcT = (en, fr) => (state.lang === "fr" ? fr : en);

// Choix de rôles : cases à cocher colorées si les rôles ont été détectés, sinon saisie d'identifiants.
function dcPicker(name, selected, roles, compact = false) {
  selected = selected || [];
  if (!roles.length) return `<input id="${name}" placeholder="123456789012345678, …" value="${escapeHtml(selected.join(", "))}">`;
  return `<div style="display:flex;flex-wrap:wrap;gap:${compact ? 4 : 8}px 12px;max-height:${compact ? 90 : 130}px;overflow:auto">${roles.map((r) => `<label style="display:flex;align-items:center;gap:5px;font-size:12px"><input type="checkbox" data-picker="${name}" value="${escapeHtml(r.id)}" style="width:auto" ${selected.includes(r.id) ? "checked" : ""}><span style="width:9px;height:9px;border-radius:50%;background:${r.color === "#000000" ? "var(--overlay0)" : escapeHtml(r.color)};display:inline-block"></span>${escapeHtml(r.name)}</label>`).join("")}</div>`;
}

// ───────────────────────── apparence personnalisable ─────────────────────────
//
// Tout s'applique instantanément (aucun bouton « enregistrer ») et reste dans ce navigateur (voir ui.js).

const THEME_TOKEN_LABELS = {
  bg: ["Background", "Fond"], elev: ["Cards", "Cartes"], sunken: ["Recessed areas", "Zones en creux"], hover: ["Hover", "Survol"],
  border: ["Border", "Bordure"], borderStrong: ["Strong border", "Bordure forte"], text: ["Text", "Texte"], dim: ["Secondary text", "Texte secondaire"],
  faint: ["Faint text", "Texte discret"], ok: ["Success", "Succès"], warn: ["Warning", "Avertissement"], danger: ["Danger", "Danger"], info: ["Info", "Information"], violet: ["Violet", "Violet"],
};

// Carte « Personnalisé » : un sélecteur par jeton, plus la dérivation automatique depuis fond + texte.
function customThemeBlock(a) {
  const c = a.custom || Appearance.snapshot("graphite");
  return `<div class="form-row" id="ap-custom"><label>${dcT("Custom colors", "Couleurs personnalisées")}</label>
    <div class="form-grid">${Appearance.TOKENS.map(([k]) => `<label style="display:flex;align-items:center;gap:8px;font-size:12px"><input type="color" data-ctoken="${k}" value="${c[k]}" style="width:44px"> ${dcT(...THEME_TOKEN_LABELS[k])}</label>`).join("")}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
      <button class="btn-ghost btn-sm" id="ap-derive" type="button">${ico("wand-sparkles")} ${dcT("Derive from background + text", "Dériver depuis fond + texte")}</button>
      <button class="btn-ghost btn-sm" id="ap-copy-theme" type="button">${ico("copy")} ${dcT("Copy theme", "Copier un thème")}</button>
    </div></div>`;
}

// Section « Avancé » : export / import d'un thème (JSON validé) et CSS libre.
function advancedAppearanceBlock(a) {
  return `<details id="ap-adv" style="margin:10px 0"><summary style="cursor:pointer;font-weight:600">${dcT("Advanced", "Avancé")}</summary>
    <div class="form-row" style="margin-top:10px"><label>${dcT("Import / export a theme (JSON)", "Importer / exporter un thème (JSON)")}</label>
      <textarea id="ap-json" rows="4" spellcheck="false" style="font-family:var(--font-mono);font-size:12px" placeholder='{"mcmanagerTheme":1,...}'></textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
        <button class="btn-ghost btn-sm" id="ap-export" type="button">${dcT("Show current theme", "Afficher le thème actuel")}</button>
        <button class="btn-ghost btn-sm" id="ap-import" type="button">${dcT("Import", "Importer")}</button>
      </div>
      <p style="color:var(--overlay0);font-size:12px;margin-top:6px">${dcT("Imports are validated: only #rrggbb colors are kept and external resources in CSS are removed.", "Les imports sont validés : seules les couleurs #rrggbb sont conservées et les ressources externes du CSS sont retirées.")}</p></div>
    <div class="form-row"><label>${dcT("Custom CSS", "CSS libre")}</label>
      <textarea id="ap-css" rows="5" spellcheck="false" style="font-family:var(--font-mono);font-size:12px" placeholder=".card { border-radius: 4px; }">${escapeHtml(a.customCss || "")}</textarea>
      <button class="btn-ghost btn-sm" id="ap-css-apply" type="button" style="margin-top:6px">${dcT("Apply CSS", "Appliquer le CSS")}</button></div>
  </details>`;
}

function appearanceCard() {
  const a = Appearance.get();
  const seg = (id, options, cur) => `<div class="seg" data-seg="${id}">${options.map(([v, l]) => `<button class="${String(v) === String(cur) ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>`;
  return `<div class="card" id="appearance-card">
    <h2>${ico("palette")} ${dcT("Appearance", "Apparence")}</h2>
    <p style="color:var(--overlay0);font-size:12px;margin-bottom:12px">${dcT("Changes apply instantly and are stored in this browser.", "Les changements s'appliquent immédiatement et sont conservés dans ce navigateur.")}</p>

    <div class="form-row"><label>${dcT("Theme", "Thème")}</label>
      <div class="theme-cards">${Appearance.THEMES.map(([id, name, desc, cols]) => `<div class="theme-card ${a.theme === id ? "on" : ""}" data-theme="${id}" title="${desc}"><div class="prev" style="background:${cols[0]}">${cols.map((c) => `<i style="background:${c}"></i>`).join("")}</div>${name}</div>`).join("")}</div></div>

    <div class="form-row"><label>${dcT("Accent color", "Couleur d'accent")}</label>
      <div class="swatches">${Appearance.ACCENTS.map(([n, c]) => `<button class="swatch ${a.accent.toLowerCase() === c ? "on" : ""}" data-accent="${c}" title="${n}" style="background:${c}"></button>`).join("")}
        <input type="color" id="ap-accent" value="${a.accent}" style="width:44px" title="${dcT("Custom color", "Couleur personnalisée")}">
        <input type="text" id="ap-accent-hex" value="${a.accent}" maxlength="7" spellcheck="false" style="width:92px;font-family:var(--font-mono)" title="${dcT("Hexadecimal (#rrggbb)", "Hexadécimal (#rrggbb)")}"></div></div>

    ${a.theme === "custom" ? customThemeBlock(a) : ""}

    <div class="form-grid">
      <div class="form-row"><label>${dcT("Corner radius", "Arrondi des coins")} <span class="meta" id="ap-radius-v">${a.radius}px</span></label><input type="range" id="ap-radius" min="0" max="20" value="${a.radius}"></div>
      <div class="form-row"><label>${dcT("Text size", "Taille du texte")} <span class="meta" id="ap-fs-v">${Math.round(a.fontScale * 100)}%</span></label><input type="range" id="ap-fs" min="85" max="125" step="5" value="${Math.round(a.fontScale * 100)}"></div>
      <div class="form-row"><label>${dcT("Density", "Densité")}</label>${seg("density", [[0.85, dcT("Compact", "Compacte")], [1, dcT("Normal", "Normale")], [1.15, dcT("Airy", "Aérée")]], a.density)}</div>
      <div class="form-row"><label>${dcT("Menu width", "Largeur du menu")}</label>${seg("sidebar", [[208, dcT("Narrow", "Étroit")], [248, dcT("Normal", "Normal")], [288, dcT("Wide", "Large")]], a.sidebar)}</div>
      <div class="form-row"><label>${dcT("Font", "Police")}</label>${seg("font", [["inter", "Inter"], ["system", dcT("System", "Système")], ["mono", "Mono"], ["serif", "Serif"]], a.font)}</div>
    </div>

    <h3 style="margin-top:6px">${dcT("Animated background", "Fond animé")}</h3>
    <div class="form-grid">
      <div class="form-row"><label>${dcT("Style", "Style")}</label>${seg("bg", [["dots", dcT("Dot grid", "Grille de points")], ["world", dcT("World map", "Planisphère")], ["none", dcT("None", "Aucun")]], a.bg)}</div>
      <div class="form-row"><label>${dcT("Quality", "Qualité")}</label>${seg("bgQuality", [["high", dcT("High", "Élevée")], ["balanced", dcT("Balanced", "Équilibrée")], ["eco", dcT("Eco", "Économe")]], a.bgQuality)}</div>
      <div class="form-row"><label>${dcT("Intensity", "Intensité")} <span class="meta" id="ap-int-v">${a.bgIntensity}%</span></label><input type="range" id="ap-int" min="10" max="100" step="5" value="${a.bgIntensity}"></div>
      <div class="form-row"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="ap-inter" ${a.bgInteractive ? "checked" : ""}> ${dcT("Dots react to the mouse (and ripple on click)", "Les points réagissent à la souris (onde au clic)")}</label></div>
    </div>
    ${advancedAppearanceBlock(a)}
    <button class="btn-ghost" id="ap-reset">${ico("rotate-ccw")} ${dcT("Reset appearance", "Réinitialiser l'apparence")}</button>
  </div>`;
}

function bindAppearance() {
  const card = $("#appearance-card"); if (!card) return;
  const redraw = () => { const next = document.createElement("div"); next.innerHTML = appearanceCard(); card.replaceWith(next.firstElementChild); bindAppearance(); };
  $$(".theme-card", card).forEach((el) => el.addEventListener("click", () => { Appearance.set({ theme: el.dataset.theme }); redraw(); }));
  $$(".swatch", card).forEach((el) => el.addEventListener("click", () => { Appearance.set({ accent: el.dataset.accent }); redraw(); }));
  $("#ap-accent", card).addEventListener("input", (e) => Appearance.set({ accent: e.target.value }));
  $("#ap-accent", card).addEventListener("change", redraw);
  $("#ap-accent-hex", card).addEventListener("change", (e) => { const v = e.target.value.trim(); if (Appearance.isHex(v)) Appearance.set({ accent: v.toLowerCase() }); redraw(); });
  $$("[data-ctoken]", card).forEach((el) => el.addEventListener("input", () => Appearance.setColor(el.dataset.ctoken, el.value)));
  $("#ap-derive", card)?.addEventListener("click", () => { const c = Appearance.get().custom; Appearance.deriveFrom(c.bg, c.text); redraw(); });
  $("#ap-copy-theme", card)?.addEventListener("click", async () => { try { await navigator.clipboard.writeText(Appearance.exportJson()); toast(dcT("Theme copied", "Thème copié"), "success"); } catch { $("#ap-adv", card).open = true; $("#ap-json", card).value = Appearance.exportJson(); } });
  $("#ap-export", card).addEventListener("click", () => { $("#ap-json", card).value = Appearance.exportJson(); });
  $("#ap-import", card).addEventListener("click", () => {
    const r = Appearance.importJson($("#ap-json", card).value);
    if (r.ok) { toast(dcT("Theme imported", "Thème importé"), "success"); redraw(); } else toast(r.error, "error");
  });
  $("#ap-css-apply", card).addEventListener("click", () => { Appearance.set({ customCss: $("#ap-css", card).value }); toast(dcT("CSS applied", "CSS appliqué"), "success"); });
  $("#ap-radius", card).addEventListener("input", (e) => { Appearance.set({ radius: +e.target.value }); $("#ap-radius-v").textContent = e.target.value + "px"; });
  $("#ap-fs", card).addEventListener("input", (e) => { Appearance.set({ fontScale: +e.target.value / 100 }); $("#ap-fs-v").textContent = e.target.value + "%"; });
  $("#ap-int", card).addEventListener("input", (e) => { Appearance.set({ bgIntensity: +e.target.value }); $("#ap-int-v").textContent = e.target.value + "%"; });
  $("#ap-inter", card).addEventListener("change", (e) => Appearance.set({ bgInteractive: e.target.checked }));
  $$("[data-seg]", card).forEach((seg) => seg.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const id = seg.dataset.seg, raw = b.dataset.v;
    Appearance.set({ [id]: ["density", "sidebar"].includes(id) ? +raw : raw });
    redraw();
  }));
  $("#ap-reset", card).addEventListener("click", () => { Appearance.reset(); redraw(); });
}

// Vue « Discord » (menu, à côté de Console, Fichiers...) : bot, statut, webhook, invitation, salons par serveur Minecraft.
async function renderDiscord(keepDetect = false) {
  const content = $("#content");
  let discordCfg, discordStatus = { state: "disabled", detail: "" };
  try { discordCfg = await api("/discord/config"); discordStatus = await api("/discord/status"); } catch { discordCfg = { enabled: false, language: "fr", has_token: false, has_webhook: false, guild_id: "", channel_id: "", operator_user_ids: [], operator_role_ids: [], viewer_role_ids: [], console_view_role_ids: [], chat_role_ids: [], servers: {}, notify_started: true, notify_ready: true, notify_stopped: true, notify_crash: true, notify_backup: true, notify_scheduled_restart: true, notify_auto_stop: true, notify_player_join_leave: false }; }
  // Rôles/salons Discord détectés (menus plutôt que des identifiants à recopier) : rechargés si le bot est déjà configuré.
  if (!keepDetect) { dcDetect = { guilds: [], roles: [], channels: [], invite_url: "" }; }
  if (!dcDetect.roles.length && discordCfg.has_token && discordCfg.guild_id) {
    try { const g = await api(`/discord/guild/${discordCfg.guild_id}`); dcDetect.roles = g.roles; dcDetect.channels = g.channels; } catch {}
  }
  content.innerHTML = `
    <h1>${ico("bot")} Discord</h1>
    <div class="subtitle">${dcT("Bot, webhook, status and channels for your Minecraft servers.", "Bot, webhook, statut et salons pour vos serveurs Minecraft.")}</div>
    <div class="card">
      <h2>${ico("bot")} ${dcT("Discord bot", "Bot Discord")}</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">
        ${dcT(
          "Notifications, <code>/mc</code> commands, and for each Minecraft server a dedicated <b>category</b> with a <b>status</b> channel, a live <b>console</b> channel (type commands there if your role allows it) and a <b>chat</b> channel linked to the in-game chat. The bot connects <i>out</i> to Discord: no port to open, no domain needed.",
          "Notifications, commandes <code>/mc</code> et, pour chaque serveur Minecraft, une <b>catégorie</b> dédiée avec un salon de <b>statut</b>, une <b>console</b> en direct (tapez des commandes si votre rôle le permet) et un salon de <b>chat</b> relié au chat du jeu. Le bot se connecte <i>vers</i> Discord : aucun port à ouvrir, aucun domaine nécessaire."
        )}
      </p>
      <div style="margin-bottom:10px">${dcT("State", "État")} : ${discordStatus.state === "connected" ? `<span class="badge badge-green">${dcT("Connected", "Connecté")}</span> ${escapeHtml(discordStatus.detail || "")}${discordStatus.commands_registered ? " · " + dcT("commands registered", "commandes enregistrées") : " · " + dcT("registering commands…", "enregistrement des commandes…")}` : discordStatus.state === "connecting" ? `<span class="badge badge-mauve">${dcT("Connecting…", "Connexion…")}</span>` : discordStatus.state === "error" ? `<span class="badge badge-red">${dcT("Error", "Erreur")}</span> ${escapeHtml(discordStatus.detail || "")}` : `<span class="badge">${dcT("Inactive", "Inactif")}</span>`}</div>
      ${discordStatus.message_content_missing ? `<div class="badge badge-red" style="display:block;margin-bottom:10px;white-space:normal">${ico("triangle-alert")} ${dcT("Console and chat in Discord are unavailable: enable <b>Message Content Intent</b> in the Discord developer portal (Bot → Privileged Gateway Intents), then save again. Notifications and slash commands already work.", "Console et chat dans Discord indisponibles : activez <b>Message Content Intent</b> dans le portail développeur Discord (Bot → Privileged Gateway Intents), puis enregistrez à nouveau. Les notifications et commandes slash fonctionnent déjà.")}</div>` : ""}

      <h3 style="margin:14px 0 6px">1. ${dcT("Connection", "Connexion")}</h3>
      <div class="form-grid">
        <div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="dc-enabled" style="width:auto" ${discordCfg.enabled ? "checked" : ""}> ${dcT("Enable", "Activer")}</label></div>
        <div class="form-row"><label>${dcT("Language of the bot", "Langue du bot")}</label><select id="dc-lang"><option value="fr" ${discordCfg.language !== "en" ? "selected" : ""}>Français</option><option value="en" ${discordCfg.language === "en" ? "selected" : ""}>English</option></select></div>
        <div class="form-row"><label>${dcT("Bot token", "Token du bot")} ${discordCfg.has_token ? `<span class="meta">(${dcT("configured", "configuré")})</span>` : ""}</label>
          <div style="display:flex;gap:6px"><input id="dc-token" type="password" autocomplete="off" placeholder="${discordCfg.has_token ? dcT("Leave empty to keep", "Laisser vide pour conserver") : "MTE2…"}"><button class="btn-ghost" id="dc-detect" title="${dcT("Find the Discord servers where the bot is", "Trouver les serveurs Discord où se trouve le bot")}">${ico("search")} ${dcT("Detect", "Détecter")}</button></div></div>
        <div class="form-row"><label>${dcT("Discord server", "Serveur Discord")}</label>
          ${dcDetect.guilds.length ? `<select id="dc-guild">${dcDetect.guilds.map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === discordCfg.guild_id ? "selected" : ""}>${escapeHtml(g.name)}</option>`).join("")}</select>` : `<input id="dc-guild" placeholder="${dcT("Click Detect, or paste the server ID", "Cliquez sur Détecter, ou collez l'identifiant")}" value="${escapeHtml(discordCfg.guild_id)}">`}</div>
        <div class="form-row"><label>${dcT("General notifications channel", "Salon des notifications générales")}</label>
          ${dcDetect.channels.length ? `<select id="dc-channel"><option value="">—</option>${dcDetect.channels.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === discordCfg.channel_id ? "selected" : ""}>#${escapeHtml(c.name)}</option>`).join("")}</select>` : `<input id="dc-channel" placeholder="123456789012345678" value="${escapeHtml(discordCfg.channel_id)}">`}</div>
        <div class="form-row"><label>${dcT("…or webhook URL (no bot)", "…ou URL de webhook (sans bot)")} ${discordCfg.has_webhook ? `<span class="meta">(${dcT("configured, “-” to remove", "configuré, « - » pour supprimer")})</span>` : ""}</label><input id="dc-webhook" type="password" autocomplete="off" placeholder="${discordCfg.has_webhook ? dcT("Leave empty to keep", "Laisser vide pour conserver") : "https://discord.com/api/webhooks/…"}"></div>
      </div>
      ${dcDetect.invite_url ? `<p style="font-size:12px;margin:8px 0">${ico("plus")} <a href="${escapeHtml(dcDetect.invite_url)}" target="_blank" rel="noopener">${dcT("Invite the bot to a Discord server (with the permissions needed to create channels)", "Inviter le bot sur un serveur Discord (avec les permissions pour créer les salons)")}</a></p>` : `<p style="color:var(--overlay0);font-size:12px;margin:6px 0">${dcT("Create the bot at", "Créez le bot sur")} <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">discord.com/developers</a> (New Application → Bot → copy the token), ${dcT("paste the token, click Detect: the invite link and your servers appear.", "collez le token puis cliquez sur Détecter : le lien d'invitation et vos serveurs apparaissent.")}</p>`}

      <h3 style="margin:14px 0 6px">${dcT("Bot status", "Statut du bot")}</h3>
      <div class="form-grid">
        <div class="form-row"><label>${dcT("Presence", "Présence")}</label><select id="dc-presence">${[["online", "En ligne", "Online"], ["idle", "Absent", "Idle"], ["dnd", "Ne pas déranger", "Do not disturb"], ["invisible", "Invisible", "Invisible"]].map(([v, fr, en]) => `<option value="${v}" ${discordCfg.bot_presence === v ? "selected" : ""}>${dcT(en, fr)}</option>`).join("")}</select></div>
        <div class="form-row"><label>${dcT("Activity", "Activité")}</label><select id="dc-activity-type">${[["none", "Aucune", "None"], ["playing", "Joue à", "Playing"], ["watching", "Regarde", "Watching"], ["listening", "Écoute", "Listening"], ["competing", "Participe à", "Competing in"], ["custom", "Statut personnalisé", "Custom status"]].map(([v, fr, en]) => `<option value="${v}" ${discordCfg.activity_type === v ? "selected" : ""}>${dcT(en, fr)}</option>`).join("")}</select></div>
        <div class="form-row" style="grid-column:1/-1"><label>${dcT("Activity text", "Texte de l'activité")} <span class="meta">{online} = ${dcT("running servers", "serveurs en marche")}, {servers} = ${dcT("all servers", "tous les serveurs")}</span></label><input id="dc-activity-text" maxlength="128" placeholder="${dcT("e.g. {online}/{servers} servers online", "ex : {online}/{servers} serveurs en ligne")}" value="${escapeHtml(discordCfg.activity_text || "")}"></div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0 4px">
        <button class="btn-blue" id="dc-presence-apply" type="button">${ico("check")} ${dcT("Apply status", "Appliquer le statut")}</button>
        <span style="font-size:12px;color:var(--overlay0)">${dcT("Applied instantly, without reconnecting the bot.", "Appliqué immédiatement, sans reconnecter le bot.")}</span>
      </div>

      <h3 style="margin:14px 0 6px">${dcT("Joining", "Rejoindre")}</h3>
      <div class="form-grid">
        <div class="form-row"><label>${dcT("Add the bot to your Discord server", "Ajouter le bot à votre serveur Discord")}</label>
          ${(discordCfg.invite_url || dcDetect.invite_url) ? `<a class="btn-blue" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none" href="${escapeHtml(discordCfg.invite_url || dcDetect.invite_url)}" target="_blank" rel="noopener">${ico("plus")} ${dcT("Invite the bot", "Inviter le bot")}</a>` : `<span style="color:var(--overlay0);font-size:12px">${dcT("Save the bot token first: the invitation link appears here.", "Enregistrez d'abord le token : le lien d'invitation apparaît ici.")}</span>`}</div>
        <div class="form-row"><label>${dcT("Public address shown by /mc join", "Adresse publique affichée par /mc join")} <span class="meta">${dcT("domain or IP, no port", "domaine ou IP, sans port")}</span></label><input id="dc-join-host" placeholder="play.example.com" value="${escapeHtml(discordCfg.join_host || "")}"></div>
      </div>
      <p style="color:var(--overlay0);font-size:12px;margin:2px 0 8px">${dcT("Players type /mc join in Discord to get the address to paste into Minecraft (Multiplayer → Add Server).", "Les joueurs tapent /mc rejoindre dans Discord pour obtenir l'adresse à coller dans Minecraft (Multijoueur → Ajouter un serveur).")}</p>

      <h3 style="margin:14px 0 6px">2. ${dcT("Who can do what?", "Qui peut faire quoi ?")}</h3>
      <div class="form-grid">
        <div class="form-row"><label>${dcT("Operators — roles", "Opérateurs — rôles")} <span class="meta">${dcT("start/stop, console commands", "démarrer/arrêter, commandes console")}</span></label>${dcPicker("dc-op-roles", discordCfg.operator_role_ids, dcDetect.roles)}</div>
        <div class="form-row"><label>${dcT("Console & status viewers — roles", "Lecteurs console et statut — rôles")} <span class="meta">${dcT("read-only", "lecture seule")}</span></label>${dcPicker("dc-console-view-roles", discordCfg.console_view_role_ids, dcDetect.roles)}</div>
        <div class="form-row"><label>${dcT("Chat — roles", "Chat — rôles")} <span class="meta">${dcT("see and write in the chat channel", "voient et écrivent dans le salon chat")}</span></label>${dcPicker("dc-chat-roles", discordCfg.chat_role_ids, dcDetect.roles)}</div>
        <div class="form-row"><label>${dcT("Read-only /mc commands — roles", "Commandes /mc de lecture — rôles")} <span class="meta">${dcT("empty = everyone", "vide = tout le monde")}</span></label>${dcPicker("dc-view-roles", discordCfg.viewer_role_ids, dcDetect.roles)}</div>
        <div class="form-row"><label>${dcT("Operators — individual users (IDs)", "Opérateurs — utilisateurs précis (identifiants)")}</label><input id="dc-op-users" placeholder="123456789012345678, …" value="${escapeHtml((discordCfg.operator_user_ids || []).join(", "))}"></div>
      </div>
      <p style="color:var(--overlay0);font-size:12px">${dcT("<b>By default nobody</b> can start, stop or send commands: pick at least one operator role (or user). Channels created below are hidden from everyone except these roles.", "<b>Par défaut personne</b> ne peut démarrer, arrêter ni envoyer de commandes : choisissez au moins un rôle (ou utilisateur) opérateur. Les salons créés plus bas sont cachés à tous sauf à ces rôles.")}</p>

      <h3 style="margin:14px 0 6px">3. ${dcT("Channels per Minecraft server", "Salons par serveur Minecraft")}</h3>
      ${state.servers.length ? `<table><thead><tr><th>${dcT("Server", "Serveur")}</th><th>${dcT("Channels", "Salons")}</th><th>${dcT("Live console", "Console en direct")}</th><th>${dcT("Chat bridge", "Pont de chat")}</th><th>${dcT("Roles allowed to type commands", "Rôles pouvant taper des commandes")}</th><th></th></tr></thead><tbody>
        ${state.servers.map((sv) => {
          const sc = (discordCfg.servers || {})[sv.id];
          return `<tr data-dc-row="${sv.id}">
            <td><b>${escapeHtml(sv.name)}</b> ${sv.remote ? `<span class="badge badge-mauve">${ico("network")} ${escapeHtml(sv.remote.label)}</span>` : ""}</td>
            <td>${sc && sc.console_channel_id ? `<span class="badge badge-green">${ico("check")} ${dcT("created", "créés")}</span>` : "—"}</td>
            <td><input type="checkbox" data-dc="stream" style="width:auto" ${!sc || sc.stream_console ? "checked" : ""}></td>
            <td><input type="checkbox" data-dc="chat" style="width:auto" ${!sc || sc.bridge_chat ? "checked" : ""}></td>
            <td>${dcPicker("dc-cmd-" + sv.id, sc ? sc.console_command_role_ids : [], dcDetect.roles, true)}</td>
            <td style="white-space:nowrap"><button class="btn-green" data-dc-setup="${sv.id}">${sc && sc.console_channel_id ? "" + ico("refresh-cw") + " " + dcT("Update", "Mettre à jour") : "" + ico("sparkles") + " " + dcT("Create channels", "Créer les salons")}</button>${sc ? ` <button class="btn-red" data-dc-remove="${sv.id}">${dcT("Remove", "Retirer")}</button>` : ""}</td>
          </tr>`;
        }).join("")}</tbody></table>
        <p style="color:var(--overlay0);font-size:12px;margin-top:6px">${dcT("Needs the bot to have <i>Manage Channels</i> and <i>Manage Roles</i> (included in the invite link). “Update” re-applies the roles chosen above to existing channels; channels deleted by hand are recreated. “Remove” unlinks them (you will be asked whether to delete them on Discord too).", "Le bot doit avoir <i>Gérer les salons</i> et <i>Gérer les rôles</i> (inclus dans le lien d'invitation). « Mettre à jour » réapplique les rôles choisis ci-dessus aux salons existants ; un salon supprimé à la main est recréé. « Retirer » les délie (on vous demandera s'il faut aussi les supprimer sur Discord).")}</p>`
        : `<div class="empty-state">${dcT("No servers.", "Aucun serveur.")}</div>`}

      <h3 style="margin:14px 0 6px">4. ${dcT("Notifications", "Notifications")}</h3>
      <div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:12px">
        ${[["started", dcT("Starting", "Démarrage")], ["ready", dcT("Server ready", "Serveur prêt")], ["stopped", dcT("Stopped", "Arrêt")], ["crash", "Crash"], ["backup", dcT("Backup", "Sauvegarde")], ["scheduled_restart", dcT("Scheduled restart", "Redémarrage programmé")], ["auto_stop", dcT("Auto-stop (idle)", "Arrêt auto (inactif)")], ["player_join_leave", dcT("Player join/leave", "Connexion/déconnexion joueur")]].map(([k, label]) => `<label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="dc-n-${k}" style="width:auto" ${discordCfg["notify_" + k] ? "checked" : ""}> ${label}</label>`).join("")}
      </div>
      <button class="btn-green" id="dc-save">${t('common.save')}</button>
      <button class="btn-ghost" id="dc-test">${ico("send")} ${dcT("Send a test", "Envoyer un test")}</button>
      <span id="dc-msg" style="margin-left:10px;font-size:12px;color:var(--subtext1)"></span>
    </div>
  `;
  const dcPickerValue = (name) => {
    const boxes = $$(`[data-picker="${name}"]`);
    if (boxes.length) return boxes.filter((b) => b.checked).map((b) => b.value);
    return ($("#" + name)?.value || "").split(/[\s,;]+/).filter(Boolean);
  };
  const discordBody = () => ({
    enabled: $("#dc-enabled").checked,
    language: $("#dc-lang").value,
    bot_token: $("#dc-token").value,
    webhook_url: $("#dc-webhook").value,
    guild_id: $("#dc-guild").value,
    channel_id: $("#dc-channel").value,
    join_host: $("#dc-join-host").value.trim(),
    operator_user_ids: ($("#dc-op-users").value || "").split(/[\s,;]+/).filter(Boolean),
    operator_role_ids: dcPickerValue("dc-op-roles"),
    viewer_role_ids: dcPickerValue("dc-view-roles"),
    console_view_role_ids: dcPickerValue("dc-console-view-roles"),
    chat_role_ids: dcPickerValue("dc-chat-roles"),
    ...Object.fromEntries(["started", "ready", "stopped", "crash", "backup", "scheduled_restart", "auto_stop", "player_join_leave"].map((k) => ["notify_" + k, $("#dc-n-" + k).checked])),
  });
  const dcSave = () => api("/discord/config", { method: "POST", body: JSON.stringify(discordBody()) });
  $("#dc-presence-apply").addEventListener("click", async () => {
    try {
      await api("/discord/presence", { method: "POST", body: JSON.stringify({ presence: $("#dc-presence").value, activity_type: $("#dc-activity-type").value, activity_text: $("#dc-activity-text").value }) });
      toast(dcT("Bot status updated", "Statut du bot mis à jour"), "success");
    } catch (e) { toast(e.message, "error"); }
  });
  $("#dc-save").addEventListener("click", async () => {
    await dcSave();
    toast(dcT("Discord settings saved.", "Réglages Discord enregistrés."), "success");
    // Le bot se (re)connecte en quelques secondes : on relit l'état avant de réafficher.
    setTimeout(renderDiscord, 2500);
  });
  $("#dc-detect").addEventListener("click", async () => {
    $("#dc-msg").textContent = dcT("Detecting…", "Détection…");
    try {
      const typed = $("#dc-token").value;
      const d = await api("/discord/detect", { method: "POST", body: JSON.stringify({ bot_token: typed }) });
      dcDetect.guilds = d.guilds || [];
      dcDetect.invite_url = d.invite_url || "";
      const keep = discordBody();
      // On enregistre le token saisi tout de suite : les menus de rôles/salons en ont besoin.
      await dcSave();
      const guildId = keep.guild_id && dcDetect.guilds.some((g) => g.id === keep.guild_id) ? keep.guild_id : (dcDetect.guilds[0] || {}).id;
      if (guildId) {
        const g = await api(`/discord/guild/${guildId}`);
        dcDetect.roles = g.roles; dcDetect.channels = g.channels;
        await api("/discord/config", { method: "POST", body: JSON.stringify({ ...keep, bot_token: "", guild_id: guildId }) });
      }
      toast(dcT(`${dcDetect.guilds.length} Discord server(s) found.`, `${dcDetect.guilds.length} serveur(s) Discord trouvé(s).`), dcDetect.guilds.length ? "success" : "error");
      renderDiscord(true);
    } catch { $("#dc-msg").textContent = ""; }
  });
  $("#dc-guild").addEventListener("change", async () => {
    // Autre serveur Discord choisi : on enregistre puis on recharge ses rôles et salons.
    try {
      const gid = $("#dc-guild").value;
      await api("/discord/config", { method: "POST", body: JSON.stringify({ ...discordBody(), bot_token: "", guild_id: gid, operator_role_ids: [], viewer_role_ids: [], console_view_role_ids: [], chat_role_ids: [], channel_id: "" }) });
      const g = await api(`/discord/guild/${gid}`);
      dcDetect.roles = g.roles; dcDetect.channels = g.channels;
      renderDiscord(true);
    } catch {}
  });
  $$("[data-dc-setup]").forEach((b) => b.addEventListener("click", async () => {
    const id = b.dataset.dcSetup;
    const row = b.closest("tr");
    b.disabled = true;
    try {
      await dcSave(); // rôles généraux choisis ci-dessus pris en compte
      await api(`/discord/servers/${id}/setup`, { method: "POST", body: JSON.stringify({
        stream_console: row.querySelector('[data-dc="stream"]').checked,
        bridge_chat: row.querySelector('[data-dc="chat"]').checked,
        command_role_ids: dcPickerValue("dc-cmd-" + id),
      }) });
      toast(dcT("Discord channels ready.", "Salons Discord prêts."), "success");
      renderDiscord(true);
    } catch { b.disabled = false; }
  }));
  $$("[data-dc-remove]").forEach((b) => b.addEventListener("click", async () => {
    const del = await confirmDialog(dcT("Also delete the category and channels on Discord?", "Supprimer aussi la catégorie et les salons sur Discord ?"), { confirmLabel: dcT("Delete on Discord", "Supprimer sur Discord"), cancelLabel: dcT("Only unlink", "Seulement délier") });
    await api(`/discord/servers/${b.dataset.dcRemove}/setup?delete_channels=${del}`, { method: "DELETE" });
    renderDiscord(true);
  }));
  $("#dc-test").addEventListener("click", async () => {
    $("#dc-msg").textContent = dcT("Sending…", "Envoi…");
    try {
      await dcSave();
      await api("/discord/test", { method: "POST" });
      $("#dc-msg").textContent = "";
      toast(dcT("Test message sent to Discord.", "Message de test envoyé sur Discord."), "success");
    } catch (e) {
      $("#dc-msg").textContent = "";
    }
  });

}

async function renderSettings(keepDetect = false) {
  const content = $("#content");
  const cfg = await api("/settings");
  const s = currentServer();
  const appearance = getConsoleAppearance();
  let ntfyCfg;
  try { ntfyCfg = await api("/ntfy/config"); } catch { ntfyCfg = { enabled: false, server_url: "", topic: "", has_token: false, notify_crash: true, notify_backup: true, notify_scheduled_restart: true, notify_auto_stop: true, notify_player_join_leave: false }; }
  content.innerHTML = `
    <h1>${ico("settings")} ${t('view.settings')}</h1>
    ${appearanceCard()}
    <div class="card">
      <h2>${t('common.language')}</h2>
      <div class="form-grid">
        <div class="form-row">
          <label>${t('settings.language')}</label>
          <select id="st-lang">
            <option value="fr" ${state.lang === "fr" ? "selected" : ""}>Français</option>
            <option value="en" ${state.lang === "en" ? "selected" : ""}>English</option>
            <option value="es" ${state.lang === "es" ? "selected" : ""}>Español</option>
          </select>
        </div>
      </div>
    </div>
    <div class="card">
      <h2>Apparence de la console</h2>
      <div class="form-grid">
        <div class="form-row">
          <label>Taille de police (${appearance.fontSize}px)</label>
          <input id="ap-fontsize" type="range" min="10" max="20" step="0.5" value="${appearance.fontSize}">
        </div>
        <div class="form-row">
          <label>Police</label>
          <select id="ap-fontfamily">
            <option value="Consolas, 'Courier New', monospace" ${appearance.fontFamily.startsWith("Consolas") ? "selected" : ""}>Consolas</option>
            <option value="'Courier New', monospace" ${appearance.fontFamily.startsWith("'Courier New'") ? "selected" : ""}>Courier New</option>
            <option value="'Cascadia Code', Consolas, monospace" ${appearance.fontFamily.startsWith("'Cascadia") ? "selected" : ""}>Cascadia Code</option>
            <option value="'JetBrains Mono', Consolas, monospace" ${appearance.fontFamily.startsWith("'JetBrains") ? "selected" : ""}>JetBrains Mono</option>
            <option value="monospace" ${appearance.fontFamily === "monospace" ? "selected" : ""}>Monospace système</option>
          </select>
        </div>
      </div>
      <p style="color:var(--overlay0);font-size:12px">S'applique immédiatement, à toutes les consoles (jeu et playit.gg). Enregistré sur le serveur MCManager : vous retrouvez les mêmes réglages sur tous vos ordinateurs.</p>
    </div>
    <div class="card">
      <h2>${ico("bell")} Notifications (ntfy)</h2>
      <p style="color:var(--overlay0);font-size:12px;margin-bottom:10px">
        Pousse des notifications vers <a href="https://ntfy.sh" target="_blank" rel="noopener">ntfy.sh</a> (ou une instance auto-hébergée) — pas besoin de bot, juste un nom de "topic" à vous. Installez l'appli ntfy et abonnez-vous au même topic pour recevoir les alertes sur votre téléphone.
      </p>
      <div class="form-grid">
        <div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="nt-enabled" style="width:auto" ${ntfyCfg.enabled ? "checked" : ""}> Activer les notifications</label></div>
        <div class="form-row"><label>Serveur ntfy</label><input id="nt-server" placeholder="https://ntfy.sh" value="${escapeHtml(ntfyCfg.server_url)}"></div>
        <div class="form-row"><label>Topic</label><input id="nt-topic" placeholder="mon-mcmanager-abc123" value="${escapeHtml(ntfyCfg.topic)}"></div>
        <div class="form-row"><label>Jeton d'authentification ${ntfyCfg.has_token ? '<span class="meta">(configuré)</span>' : '<span class="meta">(optionnel, pour un serveur protégé)</span>'}</label><input id="nt-token" type="password" placeholder="${ntfyCfg.has_token ? "Laisser vide pour conserver" : "Laisser vide si non protégé"}"></div>
      </div>
      <div class="form-grid" style="margin-top:6px">
        <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="nt-crash" style="width:auto" ${ntfyCfg.notify_crash ? "checked" : ""}> Crash</label>
        <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="nt-backup" style="width:auto" ${ntfyCfg.notify_backup ? "checked" : ""}> Sauvegarde terminée</label>
        <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="nt-restart" style="width:auto" ${ntfyCfg.notify_scheduled_restart ? "checked" : ""}> Redémarrage programmé</label>
        <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="nt-autostop" style="width:auto" ${ntfyCfg.notify_auto_stop ? "checked" : ""}> Arrêt automatique</label>
        <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="nt-players" style="width:auto" ${ntfyCfg.notify_player_join_leave ? "checked" : ""}> Connexion/déconnexion joueur</label>
      </div>
      <div style="margin-top:10px;display:flex;gap:8px">
        <button class="btn-green" id="nt-save">${t('common.save')}</button>
        <button class="btn-ghost" id="nt-test">${ico("send")} Envoyer un test</button>
      </div>
    </div>
    <div class="card">
      <h2>Général</h2>
      <div class="form-grid">
        <div class="form-row"><label>Chemin de l'exécutable Java</label>
          <div style="display:flex;gap:8px"><input id="st-java" style="flex:1" value="${escapeHtml(cfg.java_path)}"><button class="btn-ghost" id="st-java-detect" type="button">${ico("search")} Détecter</button></div>
          <div id="st-java-found" style="font-size:12px;margin-top:4px"></div></div>
        <div class="form-row"><label>Dépôt GitHub pour les mises à jour (owner/repo)</label><input id="st-repo" value="${escapeHtml(cfg.update_repo)}"></div>
        <div class="form-row"><label>${dcT("Largest file the Files editor opens (MB, 1–256)", "Taille maximale d'un fichier ouvert dans l'éditeur de fichiers (Mo, 1–256)")}</label><input id="st-editor-mb" type="number" min="1" max="256" value="${cfg.editor_max_mb || 2}"></div>
        <div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="st-resume" style="width:auto" ${cfg.resume_servers !== false ? "checked" : ""}> ${dcT("Restart servers that were running when MCManager stopped (update, restart, power cut)", "Relancer les serveurs qui tournaient quand MCManager s'est arrêté (mise à jour, redémarrage, coupure)")}</label>
        <button class="btn-ghost btn-sm" id="st-restart" type="button" style="margin-top:8px">${ico("rotate-ccw")} ${dcT("Restart MCManager now", "Redémarrer MCManager maintenant")}</button></div>
        <div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="st-autocheck" style="width:auto" ${cfg.check_updates_on_start ? "checked" : ""}> Vérifier les mises à jour au démarrage</label></div>
      </div>
      <button class="btn-green" id="st-save">${t('common.save')}</button>
    </div>
    ${s ? `
    <div class="card">
      <h2>Serveur actif : ${escapeHtml(s.name)}</h2>
      <div class="form-grid">
        <div class="form-row"><label>Nom</label><input id="ss-name" value="${escapeHtml(s.name)}"></div>
        <div class="form-row"><label>RAM min (Mo)</label><input id="ss-xms" type="number" value="${s.xms_mb}"></div>
        <div class="form-row"><label>RAM max (Mo)</label><input id="ss-xmx" type="number" value="${s.xmx_mb}"></div>
        <div class="form-row"><label>Port</label><input id="ss-port" type="number" value="${s.port}"></div>
        <div class="form-row"><label>Sauvegarde auto (minutes, 0 = désactivé)</label><input id="ss-autobk" type="number" value="${s.auto_backup_minutes || 0}"></div>
        <div class="form-row"><label>Sauvegardes à conserver (vide = illimité)</label><input id="ss-bkretention" type="number" min="1" value="${s.backup_retention ?? ""}"></div>
        <div class="form-row"><label>Exécutable Java pour ce serveur</label>
          <div style="display:flex;gap:8px">
            <input id="ss-java" style="flex:1" value="${escapeHtml(s.java_path || "")}" placeholder="java (celui du système)">
            <button class="btn-ghost" id="ss-java-test" type="button">${ico("flask-conical")} Tester</button>
            <button class="btn-ghost" id="ss-java-detect" type="button">${ico("search")} Détecter</button>
          </div>
          <div id="ss-java-found" style="font-size:12px;margin-top:4px"></div>
          <div id="ss-java-result" style="font-size:12px;margin-top:4px"></div>
        </div>
        <div class="form-row"><label>Arguments JVM additionnels</label><input id="ss-extraargs" value="${escapeHtml((s.extra_args || []).join(' '))}"></div>
        <div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="ss-aikar" style="width:auto" ${s.aikar_flags ? "checked" : ""}> Flags de performance (Aikar)</label></div>
        <div class="form-row"><label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="ss-autorestart" style="width:auto" ${s.auto_restart ? "checked" : ""}> Redémarrage automatique en cas de crash</label></div>
        <div class="form-row"><label>Délai avant redémarrage auto (secondes)</label><input id="ss-restartdelay" type="number" min="0" value="${s.auto_restart_delay_secs ?? 5}"></div>
        <div class="form-row"><label>Redémarrage programmé (minutes, 0 = désactivé)</label><input id="ss-schedrestart" type="number" min="0" value="${s.scheduled_restart_minutes || 0}"></div>
        <div class="form-row">
          <label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="ss-stopempty" style="width:auto" ${s.stop_when_empty_minutes ? "checked" : ""}> Couper le serveur si personne ne rejoint</label>
        </div>
        <div class="form-row"><label>… après combien de minutes sans joueur</label><input id="ss-stopempty-min" type="number" min="1" value="${s.stop_when_empty_minutes || 20}" ${s.stop_when_empty_minutes ? "" : "disabled"}></div>
        <div class="form-row">
          <label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" id="ss-dynamic" style="width:auto" ${s.dynamic_server ? "checked" : ""} ${s.stop_when_empty_minutes ? "" : "disabled"}> ${ico("zap")} Serveur dynamique (économie d'énergie)</label>
          <p style="color:var(--overlay0);font-size:12px;margin-top:4px">
            Une fois arrêté par inactivité, MCManager écoute discrètement sur le port du serveur (Java, et Bedrock/Geyser si détecté — expérimental) au lieu de laisser le port mort.
            Il répond aux pings (le serveur reste visible avec un message "en veille") et redémarre le serveur dès qu'un joueur essaie vraiment de rejoindre.
            <b>Compromis</b> : la toute première connexion après une mise en veille prend le temps normal de démarrage du serveur (pas instantané) — le joueur doit réessayer quelques secondes après le premier message de refus.
            Pour réduire ce délai, des mods comme <a href="https://modrinth.com/mod/lazydfu" target="_blank" rel="noopener">LazyDFU</a> (Fabric/Forge, accélère le démarrage en différant l'initialisation du DataFixerUpper) ou <a href="https://modrinth.com/plugin/starlight" target="_blank" rel="noopener">Starlight</a> (moteur de lumière plus rapide, Paper/Fabric) peuvent aider.
            Nécessite "Couper le serveur si personne ne rejoint" activé ci-dessus, qui décide quand la mise en veille se déclenche.
          </p>
        </div>
      </div>
      <button class="btn-green" id="ss-save">${t('common.save')}</button>
      <p style="color:var(--overlay0);font-size:12px;margin-top:8px">RAM/port/args JVM/flags Aikar s'appliquent au prochain démarrage. Le redémarrage programmé, le délai de redémarrage auto, la rétention des sauvegardes et l'arrêt sur inactivité prennent effet immédiatement, même sans redémarrer manuellement.</p>
    </div>` : ""}
    <div class="card">
      <h2>À propos</h2>
      <div style="display:flex;align-items:center;gap:12px">
        <img src="assets/icon-256.png" alt="MCManager" style="width:48px;height:48px;border-radius:10px">
        <p style="font-size:13px;color:var(--subtext1)">MCManager v<span id="about-version"></span> — Développé par Yolezz. Licence MIT.</p>
      </div>
    </div>
  `;
  $("#about-version").textContent = window.APP_VERSION || "1.0.0";

  $("#st-lang").addEventListener("change", (e) => setLang(e.target.value));

  $("#ap-fontsize").addEventListener("input", (e) => {
    setConsoleAppearance({ fontSize: parseFloat(e.target.value) });
    e.target.previousElementSibling?.remove?.(); // no-op guard; label text updated below
    const label = e.target.closest(".form-row").querySelector("label");
    if (label) label.textContent = `Taille de police (${e.target.value}px)`;
  });
  $("#ap-fontfamily").addEventListener("change", (e) => setConsoleAppearance({ fontFamily: e.target.value }));

  $("#nt-save").addEventListener("click", async () => {
    try {
      await api("/ntfy/config", { method: "POST", body: JSON.stringify({
        enabled: $("#nt-enabled").checked,
        server_url: $("#nt-server").value,
        topic: $("#nt-topic").value,
        auth_token: $("#nt-token").value,
        notify_crash: $("#nt-crash").checked,
        notify_backup: $("#nt-backup").checked,
        notify_scheduled_restart: $("#nt-restart").checked,
        notify_auto_stop: $("#nt-autostop").checked,
        notify_player_join_leave: $("#nt-players").checked,
      }) });
      toast("Configuration des notifications enregistrée.", "success");
      renderSettings();
    } catch (e) {
      toast(e.message || "Échec de l'enregistrement.", "error");
    }
  });
  bindAppearance();
  $("#nt-test").addEventListener("click", async () => {
    try {
      await api("/ntfy/test", { method: "POST" });
      toast("Notification de test envoyée.", "success");
    } catch (e) {
      toast(e.message || "Échec de l'envoi (enregistrez la config d'abord).", "error");
    }
  });

  if (s) {
    $("#ss-stopempty").addEventListener("change", (e) => {
      $("#ss-stopempty-min").disabled = !e.target.checked;
      $("#ss-dynamic").disabled = !e.target.checked;
      if (!e.target.checked) $("#ss-dynamic").checked = false;
    });
    bindJavaDetect("#ss-java-detect", "#ss-java", "#ss-java-found", isBedrock(s) ? null : s.mc_version);
    if (isBedrock(s)) {
      // Pas de mémoire JVM pour le serveur officiel (binaire natif) ni PocketMine (PHP) ; pas de drapeaux Aikar en Bedrock.
      const row = (id) => $(id)?.closest(".form-row");
      const noRam = s.loader !== "nukkit";
      if (noRam) { row("#ss-xms")?.classList.add("hidden"); row("#ss-xmx")?.classList.add("hidden"); }
      row("#ss-aikar")?.classList.add("hidden");
      if (isOfficialBedrock(s)) row("#ss-java")?.classList.add("hidden");
      else row("#ss-java").querySelector("label").textContent = s.loader === "pocketmine" ? dcT("PHP executable", "Exécutable PHP") : "Java";
      row("#ss-extraargs").querySelector("label").textContent = dcT("Additional arguments", "Arguments additionnels");
      const port = $("#ss-port")?.closest(".form-row")?.querySelector("label"); if (port) port.textContent = "Port (UDP)";
    }
    $("#ss-java-test").addEventListener("click", async () => {
      const resultEl = $("#ss-java-result");
      resultEl.textContent = "Test en cours…";
      resultEl.style.color = "var(--overlay0)";
      try {
        const xmx = parseInt($("#ss-xmx").value, 10) || s.xmx_mb;
        const javaPath = $("#ss-java").value.trim() || undefined;
        const res = await api(`/servers/${s.id}/java/test`, { method: "POST", body: JSON.stringify({ java_path: javaPath, xmx_mb: xmx }) });
        resultEl.style.color = res.ok ? "var(--green)" : "var(--red)";
        resultEl.innerHTML = res.ok
          ? `${ico("check")} "${escapeHtml(res.java_path)}" fonctionne avec -Xmx${res.xmx_mb}M — ${escapeHtml(res.output.split("\n")[0])}`
          : `${ico("x")} Échec avec -Xmx${res.xmx_mb}M : ${escapeHtml(res.output || "aucune sortie")}`;
      } catch (e) {
        resultEl.style.color = "var(--red)";
        resultEl.innerHTML = `${ico("x")} ${escapeHtml(e.message || "Impossible de lancer ce Java (chemin introuvable ?).")}`;
      }
    });

    $("#ss-save").addEventListener("click", async () => {
      const extraArgs = $("#ss-extraargs").value.trim();
      const schedRestart = parseInt($("#ss-schedrestart").value, 10) || 0;
      const retention = parseInt($("#ss-bkretention").value, 10);
      const body = {
        name: $("#ss-name").value,
        xms_mb: parseInt($("#ss-xms").value, 10),
        xmx_mb: parseInt($("#ss-xmx").value, 10),
        port: parseInt($("#ss-port").value, 10),
        auto_backup_minutes: parseInt($("#ss-autobk").value, 10) || 0,
        backup_retention: retention > 0 ? retention : null,
        extra_args: extraArgs ? extraArgs.split(/\s+/) : [],
        aikar_flags: $("#ss-aikar").checked,
        auto_restart: $("#ss-autorestart").checked,
        auto_restart_delay_secs: parseInt($("#ss-restartdelay").value, 10) || 0,
        scheduled_restart_minutes: schedRestart > 0 ? schedRestart : null,
        stop_when_empty_minutes: $("#ss-stopempty").checked ? (parseInt($("#ss-stopempty-min").value, 10) || 20) : null,
        dynamic_server: $("#ss-stopempty").checked && $("#ss-dynamic").checked,
        java_path: $("#ss-java").value.trim() || null,
      };
      // The PUT response IS the freshly-saved server entry - apply it
      // straight into state.servers instead of just tossing it, otherwise
      // the very next renderSettings() call reads currentServer() from the
      // stale pre-save cache and the form appears to "not have saved"
      // even though the backend wrote the change correctly.
      const updated = await api(`/servers/${s.id}`, { method: "PUT", body: JSON.stringify(body) });
      state.servers = state.servers.map((sv) => sv.id === updated.id ? updated : sv);
      toast("Paramètres du serveur enregistrés.", "success");
      renderSettings();
    });
  }

  bindJavaDetect("#st-java-detect", "#st-java", "#st-java-found", null);
  $("#st-restart").addEventListener("click", async () => {
    if (!await confirmDialog(dcT("Restart MCManager? Running servers are stopped cleanly and started again.", "Redémarrer MCManager ? Les serveurs en marche sont arrêtés proprement puis relancés."))) return;
    const v = (await api("/version")).version;
    await api("/update/restart", { method: "POST" });
    waitForRestart(v);
  });
  $("#st-save").addEventListener("click", async () => {
    const newCfg = {
      ...cfg,
      java_path: $("#st-java").value,
      update_repo: $("#st-repo").value,
      check_updates_on_start: $("#st-autocheck").checked,
      resume_servers: $("#st-resume").checked,
      editor_max_mb: Math.min(256, Math.max(1, Math.round(Number($("#st-editor-mb").value) || 2))),
    };
    await api("/settings", { method: "PUT", body: JSON.stringify(newCfg) });
    toast("Paramètres enregistrés.", "success");
  });
}

// ───────────────────────── redémarrage ─────────────────────────

// Après une mise à jour ou un redémarrage demandé : voile d'attente, puis rechargement dès que MCManager répond de nouveau.
function waitForRestart(oldVersion) {
  const veil = document.createElement("div");
  veil.style.cssText = "position:fixed;inset:0;z-index:999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:var(--bg);color:var(--text)";
  veil.innerHTML = `<span class="ai-spin" style="width:22px;height:22px"></span><b>${dcT("MCManager is restarting…", "MCManager redémarre…")}</b><span style="color:var(--text-dim);max-width:420px;text-align:center">${dcT("Minecraft servers that were running stop cleanly and start again by themselves. This page reloads automatically.", "Les serveurs Minecraft qui tournaient s'arrêtent proprement puis repartent tout seuls. Cette page se recharge automatiquement.")}</span>`;
  document.body.appendChild(veil);
  let wentDown = false;
  const started = Date.now();
  const poll = async () => {
    try {
      const r = await fetch("/api/version", { cache: "no-store" });
      const v = r.ok ? (await r.json()).version : null;
      if (v && (wentDown || v !== oldVersion)) { location.reload(); return; }
    } catch { wentDown = true; }
    if (Date.now() - started > 240000) { veil.remove(); toast(dcT("MCManager did not come back in time: check the process.", "MCManager n'est pas revenu à temps : vérifiez le processus."), "error"); return; }
    setTimeout(poll, 1500);
  };
  setTimeout(poll, 2500);
}

// ───────────────────────── update banner ─────────────────────────

async function checkUpdateBanner() {
  try {
    const info = await api("/update/check");
    window.APP_VERSION = info.current_version;
    $("#app-version").textContent = "v" + info.current_version;
    if (info.update_available) {
      $("#update-banner").classList.remove("hidden");
      if (info.self_update_supported) {
        $("#update-text").textContent = `Mise à jour ${info.latest_version} disponible !`;
        $("#update-apply-btn").classList.remove("hidden");
        $("#update-apply-btn").onclick = async () => {
          if (!await confirmDialog(dcT("Download and install the update? MCManager will restart by itself: running Minecraft servers are stopped cleanly and started again.", "Télécharger et installer la mise à jour ? MCManager redémarre tout seul : les serveurs Minecraft en marche sont arrêtés proprement puis relancés."))) return;
          const before = info.current_version;
          await api("/update/apply", { method: "POST" });
          waitForRestart(before);
        };
      } else {
        $("#update-text").textContent = `Mise à jour ${info.latest_version} disponible — ${info.self_update_note || "mise à jour manuelle requise pour ce type d'installation."}`;
        $("#update-apply-btn").classList.add("hidden");
      }
    }
  } catch {}
}

// ───────────────────────── boot ─────────────────────────

applyConsoleAppearance();
setupNav();
authBoot().then(async (ok) => {
  if (!ok) return; // login screen is showing; a successful login reloads the page
  await loadSharedConfig(); // thème, console, langue : ceux du serveur, identiques sur tous les ordinateurs
  refreshServerList().then(render);
  checkUpdateBanner();
  setInterval(() => { if (state.view === "dashboard") renderDashboard(); }, 10000);
});
