// Show Chat beta 1.0: the whole phone app in one file, no build step.
const VERSION = "1.0";
const app = document.getElementById("app");
// A native app wrapper can set these before app.js loads; on the web they're this site.
const API_BASE = (window.SHOW_CHAT_API || "").replace(/\/$/, "");
const SITE = (window.SHOW_CHAT_SITE || location.origin).replace(/\/$/, "");
const WS_BASE = (API_BASE || location.origin).replace(/^http/, "ws");
const imgUrl = (code, id) => `${API_BASE || SITE}/api/show/${code}/img/${id}`;
let AV_CODE = ""; // the show whose profile photos avatars can show

// ---------- storage (wrapped: private windows can throw) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/);
  return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
function hue(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function avatar(p, cls = "") {
  if (p && p.photo && AV_CODE) return `<span class="av ph ${cls}" aria-hidden="true"><img src="${esc(imgUrl(AV_CODE, p.photo))}" alt="" loading="lazy"></span>`;
  return `<span class="av ${cls}" style="--h:${hue(p?.id || p?.name)}" aria-hidden="true">${esc(initials(p?.name))}</span>`;
}
function boothTag(m) {
  if (!m) return "";
  if (m.role === "director") return `<span class="booth dir">DIRECTOR</span>`;
  return m.booth ? `<span class="booth">${esc(m.booth)}</span>` : "";
}
function fmtTime(ts) { return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function fmtDay(ts) {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}
function fmtShort(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toDateString() === new Date().toDateString() ? fmtTime(ts) : d.toLocaleDateString([], { month: "short", day: "numeric" });
}
function linkify(text) {
  return esc(text).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
}
let toastTimer;
function toast(msg, onTap) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  t.classList.toggle("tap", !!onTap);
  t.onclick = onTap ? () => { t.hidden = true; onTap(); } : null;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), onTap ? 5000 : 3200);
}
async function copyText(text, done = "Copied") {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch { window.prompt("Copy this:", text); }
}
async function shareOrCopy(title, text, url) {
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  copyText(url, "Link copied");
}
function b64ToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "=";
  const bin = atob(s); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function api(path, { method = "GET", body, token, timeout = 15000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = "Bearer " + token;
    const r = await fetch(API_BASE + "/api" + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctl.signal, cache: "no-store" });
    let data = {};
    try { data = await r.json(); } catch {}
    return { ok: r.ok, status: r.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "No connection. Try again when you have signal." } };
  } finally { clearTimeout(timer); }
}

const ICON = {
  smile: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="12.5" r="8"/><path d="M7.8 14.6c.8 1.3 1.9 2 3.2 2s2.4-.7 3.2-2"/><circle cx="8.4" cy="10.6" r=".6" fill="currentColor"/><circle cx="13.6" cy="10.6" r=".6" fill="currentColor"/><path d="M19.5 2.5v5M17 5h5"/></svg>`,
  people: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.9.7 3.1 2.5 3.5 5.2"/></svg>`,
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>`,
  send: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`,
  refer: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h13M12 6l6 6-6 6"/></svg>`,
  gear: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.3-6 8-6s7 2 8 6"/></svg>`,
  info: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8v.01"/></svg>`,
  megaphone: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3l7 4V6L7 10H4z"/><path d="M17.5 9.5a3.5 3.5 0 0 1 0 5"/></svg>`,
  qr: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M20 20h-3M14 20v.01"/></svg>`,
  // Tab bar and gallery icons, drawn on the same 24px grid as iOS SF Symbols.
  tShow: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.5v3a1 1 0 0 0 1 1H7l7.5 4.5V5L7 9.5H4.5a1 1 0 0 0-1 1z"/><path d="M18 9a4 4 0 0 1 0 6M20.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>`,
  tDms: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4C7 4 3 7.4 3 11.6c0 2.3 1.2 4.3 3.1 5.7L5.5 21l4-2.1c.8.2 1.6.3 2.5.3 5 0 9-3.4 9-7.6S17 4 12 4z"/></svg>`,
  tGroups: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.3"/><path d="M3 19.5c.7-3.3 3.1-5.2 6-5.2s5.3 1.9 6 5.2"/><path d="M15.5 5.6a3.3 3.3 0 0 1 0 6.1M17.6 14.6c1.8.7 3 2.3 3.4 4.9"/></svg>`,
  tFeed: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="9" cy="9" r="1.8"/><path d="M20.5 15.5l-4.8-4.8L6 20.4"/></svg>`,
  tBuyers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5h16l-1.3 11.1a2 2 0 0 1-2 1.9H7.3a2 2 0 0 1-2-1.9z"/><path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10"/></svg>`,
  tVisitors: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/></svg>`,
  tSaved: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4 7.2 4c2 0 3.6 1.1 4.8 2.8C13.2 5.1 14.8 4 16.8 4c3.6 0 5.8 3.6 4.5 7.1-1.8 4.8-9.3 9.4-9.3 9.4z"/></svg>`,
  tHome: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.5L12 4l8.5 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-4v-6h-6v6H5A1.5 1.5 0 0 1 3.5 19z"/></svg>`,
  comment: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 11.6c0 4.2-3.8 7.6-8.5 7.6-1 0-1.9-.1-2.8-.4L4 20.5l1.3-3.9C4.1 15.2 3.5 13.5 3.5 11.6 3.5 7.4 7.3 4 12 4s8.5 3.4 8.5 7.6z"/></svg>`,
  plane: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3.5L10.5 13.9M21 3.5l-6.6 17-3.9-6.6-6.6-3.9z"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10.2 20a2 2 0 0 0 3.6 0"/></svg>`,
  iosShare: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M8.5 10H6.5a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5h-2"/></svg>`,
  addHome: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/></svg>`,
  compose: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V13"/><path d="M17.6 3.6a1.9 1.9 0 0 1 2.8 2.8L12 14.8l-3.6.8.8-3.6z"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  dots: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`,
  kebab: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>`,
};
const TAB_ICON = { group: ICON.tShow, dms: ICON.tDms, groups: ICON.tGroups, feed: ICON.tFeed, buyers: ICON.tBuyers, visitors: ICON.tVisitors, home: ICON.tHome, saved: ICON.tSaved };
// The iOS-style tab bar along the bottom. items: [view, label, badge]; data-attr is how each app listens for taps.
function tabBar(items, cur, attr = "data-tab") {
  return `<nav class="tabbar" role="tablist">${items.map(([v, label, n]) => `<button type="button" role="tab" ${attr}="${v}" aria-selected="${cur === v}" aria-label="${label}${n ? `, ${n} unread` : ""}"><span class="ti" aria-hidden="true">${TAB_ICON[v] || ""}${n ? `<span class="badge tbadge">${n > 99 ? "99+" : n}</span>` : ""}</span><span class="tl">${label}</span></button>`).join("")}</nav>`;
}
function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  if (s < 604800) return Math.floor(s / 86400) + "d";
  return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
}

// ---------- bottom sheets (the iOS card that slides up) ----------
let SHEET = null;
function openSheet(html, { onClose, cls = "", label = "" } = {}) {
  closeSheet(true);
  const wrap = document.createElement("div");
  wrap.className = "sheet-wrap";
  wrap.innerHTML = `<div class="sheet-bg" data-sheet-close></div><div class="sheet ${cls}" role="dialog" aria-modal="true" ${label ? `aria-label="${esc(label)}"` : ""}><div class="grab" aria-hidden="true"></div><button type="button" class="sheet-x" data-sheet-close aria-label="Close">✕</button>${html}</div>`;
  document.body.appendChild(wrap);
  document.documentElement.classList.add("sheet-open");
  // Move focus into the sheet for screen readers and keyboards, and give it back when the sheet closes.
  SHEET = { el: wrap, onClose, back: document.activeElement };
  const dlg = wrap.querySelector(".sheet"); dlg.tabIndex = -1;
  requestAnimationFrame(() => requestAnimationFrame(() => { wrap.classList.add("open"); if (SHEET && SHEET.el === wrap && !wrap.contains(document.activeElement)) try { dlg.focus({ preventScroll: true }); } catch {} }));
  wrap.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...dlg.querySelectorAll("button:not([disabled]),a[href],input,textarea,select")].filter((x) => x.offsetParent !== null || x === document.activeElement);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  wrap.addEventListener("click", (e) => { if (e.target.closest("[data-sheet-close]")) closeSheet(); });
  // Drag the sheet down to close it, like iOS.
  const sh = wrap.querySelector(".sheet");
  let y0 = null, dy = 0;
  sh.addEventListener("touchstart", (e) => { if (sh.scrollTop <= 0 && e.touches.length === 1) { y0 = e.touches[0].clientY; dy = 0; } }, { passive: true });
  sh.addEventListener("touchmove", (e) => { if (y0 == null) return; dy = e.touches[0].clientY - y0; if (dy > 0) sh.style.transform = `translateY(${dy}px)`; }, { passive: true });
  sh.addEventListener("touchend", () => { if (y0 == null) return; y0 = null; sh.style.transform = ""; if (dy > 110) closeSheet(); });
  return wrap;
}
function closeSheet(quiet) {
  if (!SHEET) return;
  const s = SHEET; SHEET = null;
  s.el.classList.remove("open");
  document.documentElement.classList.remove("sheet-open");
  setTimeout(() => s.el.remove(), 320);
  if (!quiet && s.back && s.back.isConnected && s.back.focus) try { s.back.focus({ preventScroll: true }); } catch {}
  if (s.onClose) s.onClose();
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

// ---------- Add to Home Screen ----------
// Android and desktop Chrome offer a real install prompt; iPhone needs Share, then Add to Home Screen.
let deferredInstall = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e; document.documentElement.classList.add("can-install"); });
addEventListener("appinstalled", () => { deferredInstall = null; store.set("asc.installed", Date.now()); toast("Show Chat is on your Home Screen"); });
const isAndroid = () => /Android/i.test(navigator.userAgent);
const iosBrowser = () => (/CriOS/.test(navigator.userAgent) ? "chrome" : /FxiOS/.test(navigator.userAgent) ? "firefox" : /EdgiOS/.test(navigator.userAgent) ? "edge" : "safari");
const iosVersion = () => { const m = navigator.userAgent.match(/OS (\d+)_(\d+)/); return m ? Number(m[1]) + Number(m[2]) / 100 : 0; };
// Where the Share button is, in words a first-time iPhone user can follow.
function shareWhere() {
  const b = iosBrowser();
  if (b === "chrome" || b === "edge") return "next to the address bar at the top";
  if (b === "firefox") return "in the menu (three lines) at the bottom";
  return /iPad/.test(navigator.userAgent) ? "at the top of Safari" : "at the bottom of Safari";
}
// keyUrl: an address that carries this phone's sign-in, because an iPhone Home Screen app starts signed out otherwise.
function installSheet({ keyUrl = "", why = "" } = {}) {
  const before = location.pathname + location.search + location.hash;
  if (keyUrl && isIOS()) { history.replaceState(null, "", keyUrl); window.__keepKey = true; }
  const restore = () => { window.__keepKey = false; if (keyUrl && isIOS() && !isStandalone()) history.replaceState(null, "", before); };
  const head = `<div class="sheet-hero"><img src="/apple-touch-icon.png" alt="" class="appicon"><h3>Get Show Chat on your Home Screen</h3><p class="hint">${esc(why || "It opens full screen like an app, stays signed in, and can buzz your phone when a message comes in.")}</p></div>`;
  let body;
  if (isStandalone()) body = `<p class="hint center">You're already using the Home Screen app.</p>`;
  else if (isIOS()) {
    const old = iosVersion() && iosVersion() < 16.4;
    body = `<ol class="steps">
      <li><span class="stepn">1</span><span>Tap the Share button <span class="glyph">${ICON.iosShare}</span> ${esc(shareWhere())}.</span></li>
      <li><span class="stepn">2</span><span>Scroll down and tap <b>Add to Home Screen</b> <span class="glyph">${ICON.addHome}</span></span></li>
      <li><span class="stepn">3</span><span>Tap <b>Add</b>. Then open Show Chat from your Home Screen.</span></li></ol>
      ${old ? `<p class="small center">Your iPhone needs iOS 16.4 or newer for message alerts. You can update in Settings › General › Software Update.</p>` : ""}
      ${iosBrowser() === "safari" && !/iPad/.test(navigator.userAgent) ? `<div class="pointer" aria-hidden="true">${ICON.iosShare}<span>Share is down here</span></div>` : ""}`;
  } else if (deferredInstall) body = `<button class="btn" data-install-now>Install Show Chat</button><p class="small center">Free. No app store. Takes a second.</p>`;
  else if (isAndroid()) body = `<ol class="steps"><li><span class="stepn">1</span><span>Tap the menu <span class="glyph">${ICON.kebab}</span> at the top right of your browser.</span></li><li><span class="stepn">2</span><span>Tap <b>Install app</b> or <b>Add to Home screen</b>.</span></li></ol>`;
  else body = `<p class="hint center">On a computer, use your browser's install button in the address bar, or open this page on your phone.</p>`;
  const w = openSheet(head + body + `<button class="btn plain" data-sheet-close>Not now</button>`, { onClose: restore, label: "Add to Home Screen" });
  const b = w.querySelector("[data-install-now]");
  if (b) b.onclick = async () => {
    const ev = deferredInstall; if (!ev) return closeSheet();
    ev.prompt();
    try { const c = await ev.userChoice; if (c && c.outcome === "accepted") { deferredInstall = null; closeSheet(); } } catch {}
  };
}
// The friendly "turn on notifications" card. enable() asks the phone and returns ensurePush's result.
function alertsSheet({ title = "Never miss a message", text = "", preview = null, enable, keyUrl = "" }) {
  if (!pushSupported() && isIOS() && !isStandalone()) return installSheet({ keyUrl, why: "On iPhone, notifications work once Show Chat is on your Home Screen. It takes three taps." });
  const pv = preview ? `<div class="notif-preview" aria-hidden="true"><img src="/icon-192.png" alt=""><div class="grow"><div class="np-top"><b>${esc(preview.title)}</b><span>now</span></div><div class="np-body">${esc(preview.body)}</div></div></div>` : "";
  const denied = pushSupported() && Notification.permission === "denied";
  const help = denied ? (isIOS() ? "Notifications are turned off for Show Chat. Open your iPhone's Settings › Notifications › Show Chat and turn on Allow Notifications." : "Notifications are blocked for this site. Tap the lock or settings icon next to the address, allow Notifications, then come back.") : "";
  const w = openSheet(`<div class="sheet-hero"><span class="bellbig" aria-hidden="true">${ICON.bell}</span><h3>${esc(title)}</h3>${text ? `<p class="hint">${esc(text)}</p>` : ""}</div>${pv}
    ${denied ? `<p class="hint center">${esc(help)}</p>` : `<button class="btn" data-alerts-go>Turn on notifications</button><p class="small center" data-alerts-msg>Your phone will ask once. You can turn them off any time.</p>`}
    <button class="btn plain" data-sheet-close>Not now</button>`, { label: "Notifications" });
  const go = w.querySelector("[data-alerts-go]");
  if (go) go.onclick = async () => {
    go.disabled = true; go.textContent = "Turning on…";
    const r = await enable();
    if (r && r.ok) { closeSheet(); toast("Notifications are on"); return; }
    go.disabled = false; go.textContent = "Try again";
    const m = w.querySelector("[data-alerts-msg]"); if (m) m.textContent = alertsHelp(r ? r.reason : "error");
    if (r && r.reason === "ios-home") { closeSheet(); installSheet({ keyUrl }); }
  };
}

// ---------- the gallery: every piece at the show as a post, with comments (Instagram style) ----------
const feedCache = {};
async function loadFeed(code) {
  const r = await api(`/show/${code}/feed`, { timeout: 12000 });
  if (r.ok) { feedCache[code] = r.data; store.set("asc.feed." + code, r.data); }
  return feedCache[code] || (feedCache[code] = store.get("asc.feed." + code, null));
}
const commentCache = {};
async function loadComments(code, artist, piece) {
  const r = await api(`/show/${code}/comments?artist=${encodeURIComponent(artist)}&piece=${encodeURIComponent(piece)}`);
  if (r.ok) commentCache[artist + "/" + piece] = r.data.comments;
  return r;
}
function kindTag(c) {
  return c.kind === "artist" ? `<span class="ctag">Artist</span>` : c.kind === "show" ? `<span class="ctag">Show</span>` : c.kind === "exhibitor" ? `<span class="ctag soft">Exhibitor</span>` : "";
}
// ctx: { code, me (id of whoever is looking), mod (can remove any comment here), liked, canLike, dm (href or data-go target), dmLabel, own }
function postCard(code, post, a, ctx) {
  const pc = post.piece, key = `${a.id}.${pc.id}`, title = pc.title || "Untitled";
  const liked = ctx.liked ? ctx.liked(a.id, pc.id) : false;
  const recent = (post.recent || []).map((c) => `<p class="cline"><b>${esc(c.name)}</b>${kindTag(c)} ${linkify(c.body)}</p>`).join("");
  return `<article class="post" data-post="${esc(key)}">
    <header class="post-h">${avatar(a, "sm")}<span class="grow"><b>${esc(a.name)}</b><span class="small">${esc([a.booth ? "Booth " + a.booth : "", a.medium].filter(Boolean).join(" · "))}</span></span>${a.booth ? `<span class="booth">${esc(a.booth)}</span>` : ""}</header>
    <button type="button" class="post-img" data-post-img="${esc(key)}" aria-label="Open ${esc(title)}"><img src="${esc(imgUrl(code, pc.img))}" alt="${esc(title)}" loading="lazy">${pc.sold ? `<span class="soldtag">Sold</span>` : holdTag(pc)}<span class="burst" aria-hidden="true">${HEART(true)}</span></button>
    <div class="post-act">${ctx.canLike ? `<button type="button" class="pa ${liked ? "on" : ""}" data-like="${esc(key)}" aria-pressed="${liked}" aria-label="${liked ? "Liked. Tap to unlike" : "Like " + esc(title)}">${HEART(liked)}</button>` : ""}
      <button type="button" class="pa" data-open-post="${esc(key)}" aria-label="Comments">${ICON.comment}</button>
      ${ctx.dm && !ctx.own(a.id) ? `<a class="pa" ${ctx.dm(a, pc)} aria-label="Message ${esc(a.name)} about ${esc(title)}">${ICON.plane}</a>` : ""}
      <span class="grow"></span>${pc.price ? `<span class="price">${esc(pc.price)}</span>` : ""}</div>
    ${prxHtml(code, key, post.rx)}
    <div class="post-body"><p class="ptitle"><b>${esc(title)}</b>${pc.note ? ` <span class="small">${esc(pc.note)}</span>` : ""}</p>
      ${post.comments > 2 ? `<button type="button" class="linkish" data-open-post="${esc(key)}">View all ${post.comments} comments</button>` : ""}${recent}
      ${!post.comments ? `<button type="button" class="linkish" data-open-post="${esc(key)}">Add a comment…</button>` : post.comments <= 2 ? `<button type="button" class="linkish" data-open-post="${esc(key)}">Reply…</button>` : ""}</div>
  </article>`;
}
// Quick reactions on a piece. Everyone can react once (tap again to take it back); your own picks are remembered on this phone.
const PRX = [["clap", "👏", "Applause"], ["heart", "❤️", "Love it"], ["wow", "😍", "Gorgeous"], ["fire", "🔥", "Fire"], ["bravo", "🙌", "Bravo"], ["spark", "✨", "Stunning"]];
const prxMine = (code) => store.get("asc.prx." + code, {});
function prxHtml(code, key, rx, full) {
  const mine = prxMine(code)[key] || "";
  rx = rx || {};
  if (full) return `<div class="prx full" role="group" aria-label="React to this piece">${PRX.map(([k, e, l]) => `<button type="button" class="rxp ${mine === k ? "mine" : ""}" data-prx="${k}" data-pkey="${esc(key)}" aria-pressed="${mine === k}" aria-label="${l}${rx[k] ? ", " + rx[k] : ""}">${e}${rx[k] ? `<span>${rx[k]}</span>` : ""}</button>`).join("")}</div>`;
  const pills = PRX.filter(([k]) => rx[k]).map(([k, e, l]) => `<button type="button" class="rxp ${mine === k ? "mine" : ""}" data-prx="${k}" data-pkey="${esc(key)}" aria-pressed="${mine === k}" aria-label="${l}, ${rx[k]}">${e}<span>${rx[k]}</span></button>`).join("");
  return `<div class="prx">${pills}<button type="button" class="prx-add" data-prx-open="${esc(key)}" aria-label="React to this piece">${ICON.smile}</button></div>`;
}
// Each screen that shows pieces says how to find a piece's feed entry, how to sign the request, and how to redraw.
let PRX_CTX = null;
async function prxToggle(key, emoji) {
  const c = PRX_CTX; if (!c) return;
  const [aid, pid] = key.split(".");
  const post = c.post(key);
  const all = prxMine(c.code), was = all[key] || "", next = was === emoji ? "" : emoji;
  const undo = post ? { ...(post.rx || {}) } : null;
  if (post) { const rx = { ...(post.rx || {}) }; if (was) rx[was] = Math.max(0, (rx[was] || 1) - 1) || undefined; if (next) rx[next] = (rx[next] || 0) + 1; post.rx = JSON.parse(JSON.stringify(rx)); }
  if (next) all[key] = next; else delete all[key];
  store.set("asc.prx." + c.code, all); c.redraw();
  const t = await c.token();
  const r = t ? await api(`/show/${c.code}/piece/react`, { method: "POST", token: t, body: { artist: aid, piece: pid, emoji: next } }) : { ok: false, status: 0, data: {} };
  if (r.ok) { if (post) post.rx = r.data.rx; c.redraw(); return; }
  if (post) post.rx = undo;
  const back = prxMine(c.code); if (was) back[key] = was; else delete back[key]; store.set("asc.prx." + c.code, back); c.redraw();
  toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't add that reaction.");
}
document.addEventListener("click", (e) => {
  if (!PRX_CTX || !e.target.closest) return;
  const b = e.target.closest("[data-prx]");
  if (b) { e.preventDefault(); return prxToggle(b.dataset.pkey, b.dataset.prx); }
  const o = e.target.closest("[data-prx-open]");
  if (o) { e.preventDefault(); const key = o.dataset.prxOpen; openRxPick(o, 0, prxMine(PRX_CTX.code)[key] || "", (emo) => prxToggle(key, emo), PRX); }
});
function feedHtml(code, data, ctx) {
  if (!data) return `<div class="boot">Loading the gallery…</div>`;
  if (!data.posts.length) return `<div class="empty"><h3>No artwork yet</h3><p>When artists add photos of their pieces, they show up here. Tap the heart to like a piece, comment on it, or message the artist.</p></div>`;
  return `<div class="feed">${data.posts.map((p) => { const a = data.artists[p.artist]; return a ? postCard(code, p, a, ctx) : ""; }).join("")}</div>`;
}
// One piece with all its comments, and a box to add one.
// Guest comments: the server may ask for Cloudflare Turnstile's quiet person check (once a day per phone).
// It runs invisibly and only shows a box in the rare case it needs a tap.
let tsLoading = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return (tsLoading = tsLoading || new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => (window.turnstile ? res(window.turnstile) : rej(new Error("turnstile")));
    s.onerror = () => { tsLoading = null; rej(new Error("turnstile")); };
    document.head.appendChild(s);
  }));
}
async function humanToken(siteKey) {
  const ts = await loadTurnstile();
  let box = document.getElementById("tsbox");
  if (!box) { box = document.createElement("div"); box.id = "tsbox"; box.className = "tsbox"; document.body.appendChild(box); }
  return new Promise((resolve) => {
    let wid = null, settled = false;
    const done = (t) => { if (settled) return; settled = true; try { if (wid != null) ts.remove(wid); } catch {} box.remove(); resolve(t || ""); };
    try {
      wid = ts.render(box, { sitekey: siteKey, appearance: "interaction-only", theme: "auto", callback: done, "error-callback": () => done(""), "expired-callback": () => done(""), "timeout-callback": () => done("") });
    } catch { done(""); }
    setTimeout(() => done(""), 90000);
  });
}
async function sendComment(code, token, body, form) {
  const hp = form && form.querySelector('[name="homepage"]');
  if (hp && hp.value) body = { ...body, homepage: hp.value };
  let r = await api(`/show/${code}/comment`, { method: "POST", token, body });
  if (r.status === 403 && r.data && r.data.human) {
    let t = "";
    try { t = await humanToken(r.data.human); } catch {}
    if (!t) return { ok: false, status: 403, data: { error: "The quick person check didn't load. Check your signal and try again." } };
    r = await api(`/show/${code}/comment`, { method: "POST", token, body: { ...body, turnstile: t } });
  }
  return r;
}
const HELD_NOTE = "Thanks! Your comment will show once the show has had a quick look at it.";
const holdTag = (pc) => (pc.held && !pc.sold ? `<span class="soldtag holdtag">On hold</span>` : "");
function postDetailHtml(code, a, pc, comments, ctx) {
  const key = `${a.id}.${pc.id}`, title = pc.title || "Untitled", liked = ctx.liked ? ctx.liked(a.id, pc.id) : false;
  const list = comments == null ? `<p class="small center">Loading comments…</p>` : comments.length ? comments.map((c) => `<div class="cmt" data-cid="${esc(c.id)}">${avatar({ id: c.by, name: c.name }, "xs")}<div class="grow"><p><b>${esc(c.name)}</b>${kindTag(c)} ${linkify(c.body)}</p><span class="small">${ago(c.ts)}${c.by === ctx.me || ctx.mod ? ` · <button type="button" class="linkish danger" data-c-del="${esc(c.id)}">Remove</button>` : ""}</span></div></div>`).join("")
    : `<p class="small center">No comments yet. Say what you love about it, or ask a question.</p>`;
  return `<div class="postd" data-post="${esc(key)}">
    <header class="post-h">${avatar(a, "sm")}<span class="grow"><b>${esc(a.name)}</b><span class="small">${esc([a.booth ? "Booth " + a.booth : "", a.medium].filter(Boolean).join(" · "))}</span></span></header>
    <button type="button" class="post-img" data-photo="${esc(imgUrl(code, pc.img))}" aria-label="Open photo full screen"><img src="${esc(imgUrl(code, pc.img))}" alt="${esc(title)}">${pc.sold ? `<span class="soldtag">Sold</span>` : holdTag(pc)}</button>
    <div class="post-act">${ctx.canLike ? `<button type="button" class="pa ${liked ? "on" : ""}" data-like="${esc(key)}" aria-pressed="${liked}" aria-label="${liked ? "Liked. Tap to unlike" : "Like"}">${HEART(liked)}</button>` : ""}<span class="grow"></span>${pc.price ? `<span class="price">${esc(pc.price)}</span>` : ""}</div>
    ${prxHtml(code, key, ctx.rx ? ctx.rx(key) : null, true)}
    <div class="post-body"><p class="ptitle"><b>${esc(title)}</b>${pc.note ? ` <span class="small">${esc(pc.note)}</span>` : ""}${pc.sold ? ` <span class="small">· Sold</span>` : ""}</p>
      ${ctx.dm && !ctx.own(a.id) ? `<a class="btn small dmbtn" ${ctx.dm(a, pc)}>${ICON.plane} ${esc(ctx.dmLabel || "Message " + (a.name || "").split(/\s+/)[0] + " about this")}</a>` : ""}${ctx.hold && !ctx.own(a.id) ? ctx.hold(a, pc) : ""}
      <p class="label" style="margin-top:14px">Comments</p><div class="cmts">${list}</div></div>
  </div>`;
}
// The bot trap: a field people never see or reach. Real visitors leave it empty.
const TRAP = `<div class="hp" aria-hidden="true"><label>Homepage <input name="homepage" type="text" tabindex="-1" autocomplete="off"></label></div>`;
function commentForm(ctx) {
  return `<form class="composer cform" id="c-form">${TRAP}${ctx.needName ? `<input class="input cname" id="c-name" maxlength="60" autocomplete="name" placeholder="Your name" aria-label="Your name" required>` : ""}<div class="pill"><textarea class="input" rows="1" id="c-input" maxlength="500" placeholder="Add a comment…" aria-label="Comment" enterkeyhint="send"></textarea><button class="send" type="submit" aria-label="Post comment">${ICON.send}</button></div></form>`;
}
// Double-tap a picture to like it, single tap opens the post (after a beat, so a double-tap isn't read as two taps).
function postTaps(root, { open, like }) {
  let last = null, timer = null;
  root.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-post-img]");
    if (!b) return;
    e.preventDefault();
    const k = b.dataset.postImg, now = Date.now();
    if (last && last.k === k && now - last.t < 320) {
      clearTimeout(timer); last = null;
      b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
      like(k, true);
      return;
    }
    last = { k, t: now };
    clearTimeout(timer); timer = setTimeout(() => { last = null; open(k); }, 330);
  });
}


// ---------- sessions ----------
const sessions = () => store.get("asc.sessions", {});
function saveSession(code, s) { const all = sessions(); all[code] = s; store.set("asc.sessions", all); }
function dropSession(code) {
  const all = sessions();
  Notes.forget(code, all[code] && all[code].id);
  delete all[code]; store.set("asc.sessions", all);
  for (const k of ["cache", "outbox", "read"]) store.del(`asc.${k}.${code}`);
}
const buyerSessions = () => store.get("asc.buyers", {});
function saveBuyer(key, s) { const all = buyerSessions(); all[key] = s; store.set("asc.buyers", all); }

function setManifest(start, name) {
  const link = document.getElementById("manifest-link");
  if (link) link.href = `/api/manifest?start=${encodeURIComponent(start)}${name ? "&name=" + encodeURIComponent(name) : ""}`;
}
// A sign-in key arrives in the link (?k=…). Keep it, then tidy it out of the address bar.
function takeKeyFromUrl() {
  const q = new URLSearchParams(location.search);
  const hashK = location.hash.match(/^#k=([A-Za-z0-9]{20,})/);
  const k = q.get("k") || (hashK && hashK[1]);
  if (!k) return null;
  q.delete("k");
  const rest = q.toString();
  history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + (hashK ? "" : location.hash));
  return /^[A-Za-z0-9]{20,}$/.test(k) ? k : null;
}

// ---------- notifications ----------
async function ensurePush(code, token, { ask = false } = {}) {
  if (!pushSupported()) return { ok: false, reason: isIOS() && !isStandalone() ? "ios-home" : "unsupported" };
  let perm = Notification.permission;
  if (perm === "default" && ask) perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, reason: perm === "denied" ? "denied" : "off" };
  try {
    const reg = await navigator.serviceWorker.ready;
    const k = await api(`/show/${code}/push/key`);
    if (!k.ok) return { ok: false, reason: "offline" };
    const key = b64ToBytes(k.data.key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options && sub.options.applicationServerKey) {
      const cur = new Uint8Array(sub.options.applicationServerKey);
      if (cur.length !== key.length || cur.some((b, i) => b !== key[i])) { await sub.unsubscribe(); sub = null; }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const r = await api(`/show/${code}/push/subscribe`, { method: "POST", token, body: { subscription: sub.toJSON() } });
    return { ok: r.ok, reason: r.ok ? "on" : "offline" };
  } catch (e) {
    console.warn(e);
    return { ok: false, reason: "error" };
  }
}
function alertsHelp(reason) {
  if (reason === "ios-home") return "On iPhone, alerts only work after you add Show Chat to your Home Screen. Tap the Share button, choose Add to Home Screen, then open Show Chat from the new icon and turn alerts on.";
  if (reason === "denied") return "Alerts are blocked for this site. Turn them on in your browser or phone settings for this site, then come back.";
  if (reason === "unsupported") return "This browser can't show alerts. Try Chrome on Android, or Safari on iPhone after adding to the Home Screen.";
  if (reason === "offline") return "Couldn't reach the server. Try again when you have signal.";
  return "Alerts didn't turn on. Try again.";
}

// ---------- photos ----------
async function compressImage(file, max = 1600, quality = 0.82) {
  let src, w, h;
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); w = src.width; h = src.height; }
  catch {
    src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    w = src.naturalWidth; h = src.naturalHeight;
  }
  const scale = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, "image/jpeg", quality));
}
const blobToDataUrl = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
async function uploadPhoto(code, token, dataUrl) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const r = await fetch(`${API_BASE}/api/show/${code}/upload`, { method: "POST", headers: { "content-type": blob.type || "image/jpeg", authorization: "Bearer " + token }, body: blob, signal: ctl.signal });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  } catch { return { ok: false, status: 0, data: {} }; } finally { clearTimeout(timer); }
}
// Wait longer after each failed try (2s, 4s, 8s... up to 30s), with a little randomness so a
// room full of phones coming back onto the wifi doesn't all retry in the same second.
function retryDelay(tries) {
  return Math.min(30000, 2000 * 2 ** Math.min(tries, 4)) + Math.floor(Math.random() * 1500);
}
// Ask for a photo, shrink it on the phone (faster on bad signal), return it as a data URL.
function pickPhoto() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*";
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (!f) return resolve(null);
      try { resolve(await blobToDataUrl(await compressImage(f))); } catch { toast("Couldn't read that photo."); resolve(null); }
    };
    input.click();
  });
}
// One pick gives a full-size copy and a small one, so booth and piece thumbnails load fast on fair wifi.
function pickPhotoPair() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*";
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (!f) return resolve(null);
      try { resolve({ full: await blobToDataUrl(await compressImage(f)), thumb: await blobToDataUrl(await compressImage(f, 520, 0.78)) }); }
      catch { toast("Couldn't read that photo."); resolve(null); }
    };
    input.click();
  });
}
// The piece a buyer asked about, shown on their message with its photo.
function pieceCard(code, m) {
  return m.meta && m.meta.piece && m.meta.pimg ? `<span class="pref"><img src="${esc(imgUrl(code, m.meta.pimg))}" alt="" loading="lazy"><span>About <b>${esc(m.meta.piece)}</b></span></span>` : "";
}
function pieceInline(m) {
  return m.meta && m.meta.piece && !m.meta.pimg ? `<b>About ${esc(m.meta.piece)}:</b> ` : "";
}
function photoHtml(src) {
  return `<button type="button" class="photo" data-photo="${esc(src)}" aria-label="Open photo"><img src="${esc(src)}" alt="Photo" loading="lazy"></button>`;
}
document.addEventListener("click", (e) => {
  const p = e.target.closest("[data-photo]");
  if (p) {
    const box = document.createElement("div");
    box.className = "lightbox";
    box.innerHTML = `<img src="${esc(p.dataset.photo)}" alt="Photo"><button class="lb-close" aria-label="Close">✕</button>`;
    box.onclick = () => box.remove();
    document.body.appendChild(box);
  }
});
// ---------- light, dark, or follow the phone ----------
const Theme = {
  get() { const v = store.get("asc.theme", "auto"); return v === "light" || v === "dark" ? v : "auto"; },
  set(v) { store.set("asc.theme", v); Theme.apply(); },
  apply() {
    const v = Theme.get(), root = document.documentElement;
    if (v === "auto") delete root.dataset.theme; else root.dataset.theme = v;
    const dark = v === "dark" || (v === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", dark ? "#161618" : "#f9f9f9");
  },
};
Theme.apply();
try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => Theme.apply()); } catch {}
function themeHtml() {
  const cur = Theme.get();
  return `<div class="seg theme" role="radiogroup" aria-label="Light or dark">${[["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<button type="button" role="radio" data-theme-pick="${v}" aria-checked="${cur === v}" aria-selected="${cur === v}">${l}</button>`).join("")}</div>`;
}
document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-theme-pick]");
  if (!t) return;
  Theme.set(t.dataset.themePick);
  for (const b of $$("[data-theme-pick]")) { const on = String(b.dataset.themePick === Theme.get()); b.setAttribute("aria-checked", on); b.setAttribute("aria-selected", on); }
});

// ---------- sounds: a ping when a message comes in, a soft blip when you send ----------
// Phones only let a page play sound after a tap, so the first tap anywhere unlocks it.
const Sound = (() => {
  let ctx = null, on = store.get("asc.sound", true), lastPing = 0;
  function unlock() {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    try {
      if (!ctx) { ctx = new C(); const b = ctx.createBuffer(1, 1, 22050), src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start(0); }
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
    } catch { ctx = null; }
  }
  for (const ev of ["pointerdown", "touchend", "keydown"]) addEventListener(ev, unlock, { capture: true, passive: true });
  function tone(freq, at, dur, vol, type = "sine") {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(ctx.destination); o.start(at); o.stop(at + dur + 0.02);
  }
  const ready = () => on && ctx && ctx.state === "running" && document.visibilityState === "visible";
  return {
    get on() { return on; },
    set(v) { on = !!v; store.set("asc.sound", on); },
    ping(urgent) {
      if (!ready() || Date.now() - lastPing < 900) return;
      lastPing = Date.now();
      const t = ctx.currentTime;
      try { tone(880, t, 0.16, 0.16); tone(1318.5, t + 0.11, 0.22, 0.13); if (urgent) tone(1760, t + 0.26, 0.24, 0.12); } catch {}
    },
    sent() {
      if (!ready()) return;
      const t = ctx.currentTime;
      try { tone(587, t, 0.09, 0.05, "triangle"); tone(880, t + 0.05, 0.1, 0.04, "triangle"); } catch {}
    },
  };
})();

// Redraw a screen but keep the message box itself, so the phone keyboard stays up
// (and the cursor stays put) while new messages, reactions or typing dots come in.
function drawKeepingComposer(root, html, sel, keep) {
  const oldSec = root.firstElementChild, oc = keep && oldSec ? [...oldSec.children].find((c) => c.matches(sel)) : null;
  const tpl = document.createElement("div");
  tpl.innerHTML = html;
  const newSec = tpl.firstElementChild, nc = oc && newSec ? [...newSec.children].find((c) => c.matches(sel)) : null;
  if (!oc || !nc || oc.dataset.compose !== nc.dataset.compose || oc.id !== nc.id || tpl.children.length !== 1) { root.innerHTML = html; return false; }
  for (const c of [...oldSec.childNodes]) if (c !== oc) oldSec.removeChild(c);
  const kids = [...newSec.childNodes], at = kids.indexOf(nc);
  kids.slice(0, at).forEach((k) => oldSec.insertBefore(k, oc));
  kids.slice(at + 1).forEach((k) => oldSec.appendChild(k));
  for (const a of [...newSec.attributes]) oldSec.setAttribute(a.name, a.value);
  // Placeholder text can change (a renamed group); keep it in step.
  const oi = oc.querySelector("textarea"), ni = nc.querySelector("textarea");
  if (oi && ni && oi.placeholder !== ni.placeholder) oi.placeholder = ni.placeholder;
  return true;
}

// ---------- reactions: double-tap for a heart, press and hold (or right-click) for the rest ----------
const RX = [["heart", "❤️", "Heart"], ["up", "👍", "Thumbs up"], ["down", "👎", "Thumbs down"], ["haha", "😂", "Laugh"], ["bang", "‼️", "Exclamation"], ["q", "❓", "Question"]];
function rxPills(seq, map, me, nameOf) {
  const by = {};
  for (const [who, e] of Object.entries(map || {})) if (e) (by[e] = by[e] || []).push(who);
  const mine = map && map[me];
  const pills = RX.filter(([k]) => by[k]).map(([k, emo, label]) => {
    const n = by[k].length, names = nameOf ? by[k].map(nameOf).join(", ") : "";
    return `<button type="button" class="rxp ${mine === k ? "mine" : ""}" data-rx="${k}" data-rseq="${seq}" aria-pressed="${mine === k}" aria-label="${label}, ${n}${names ? ": " + esc(names) : ""}" title="${esc(names)}">${emo}<span>${n}</span></button>`;
  }).join("");
  return pills ? `<div class="rx">${pills}</div>` : "";
}
let rxPick = null;
function closeRxPick() { if (rxPick) { rxPick.remove(); rxPick = null; } }
function openRxPick(zone, seq, mine, onPick, list = RX) {
  closeRxPick();
  const textEl = list === RX ? zone.querySelector(".bubble, .tx, .rn") : null;
  const text = textEl ? textEl.textContent.trim() : "";
  const el = document.createElement("div");
  el.className = "rxpick"; el.setAttribute("role", "menu"); el.setAttribute("aria-label", "React");
  el.innerHTML = list.map(([k, emo, label]) => `<button type="button" role="menuitem" data-pick="${k}" aria-pressed="${mine === k}" aria-label="${label}">${emo}</button>`).join("")
    + (text ? `<button type="button" role="menuitem" class="rxcopy" data-pick="copy">Copy</button>` : "");
  document.body.appendChild(el);
  rxPick = el;
  const r = zone.getBoundingClientRect(), w = el.offsetWidth || 300, h = el.offsetHeight || 54;
  let top = r.top - h - 8;
  if (top < 8) top = Math.min(innerHeight - h - 8, r.bottom + 8);
  el.style.top = Math.max(8, top) + "px";
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if (!b) return;
    closeRxPick();
    if (b.dataset.pick === "copy") copyText(text, "Copied"); else onPick(b.dataset.pick);
  });
  try { el.querySelector("button").focus({ preventScroll: true }); } catch {}
}
document.addEventListener("pointerdown", (e) => { if (rxPick && !rxPick.contains(e.target)) closeRxPick(); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeRxPick(); });
addEventListener("hashchange", closeRxPick);
function reactGestures(root, { mine, toggle }) {
  let press = null, lastTap = null, lastHeart = 0, quietUntil = 0;
  const zoneOf = (t) => (t && t.closest && !t.closest(".rx, .from, a, input, textarea, .avbtn") ? t.closest(".rxz") : null);
  const seqOf = (z) => { const m = z.closest("[data-seq]"); return m ? Number(m.dataset.seq) || 0 : 0; };
  const heart = (seq) => { lastHeart = Date.now(); toggle(seq, "heart"); };
  const pick = (z) => { const seq = seqOf(z); if (seq) openRxPick(z, seq, mine(seq), (e) => toggle(seq, e)); };
  root.addEventListener("dblclick", (e) => {
    const z = zoneOf(e.target);
    if (!z || e.target.closest("[data-photo]")) return;
    const seq = seqOf(z);
    if (!seq || Date.now() - lastHeart < 800) return;
    try { getSelection().removeAllRanges(); } catch {}
    heart(seq);
  });
  root.addEventListener("touchstart", (e) => {
    const z = zoneOf(e.target);
    if (!z || e.touches.length !== 1) { if (press) clearTimeout(press.timer); press = null; return; }
    const t = e.touches[0], seq = seqOf(z);
    press = { x: t.clientX, y: t.clientY, seq, fired: false };
    press.timer = setTimeout(() => {
      if (!press) return;
      press.fired = true; quietUntil = Date.now() + 700;
      try { navigator.vibrate && navigator.vibrate(12); } catch {}
      pick(z);
    }, 480);
  }, { passive: true });
  root.addEventListener("touchmove", (e) => {
    if (!press) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - press.x) > 10 || Math.abs(t.clientY - press.y) > 10) { clearTimeout(press.timer); press = null; }
  }, { passive: true });
  root.addEventListener("touchcancel", () => { if (press) clearTimeout(press.timer); press = null; });
  root.addEventListener("touchend", (e) => {
    const p = press; press = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (p.fired) { if (e.cancelable) e.preventDefault(); return; }
    const now = Date.now();
    if (lastTap && lastTap.seq === p.seq && now - lastTap.t < 330) {
      lastTap = null;
      if (e.target.closest && e.target.closest("[data-photo]")) return;
      if (e.cancelable) e.preventDefault();
      heart(p.seq);
    } else lastTap = { seq: p.seq, t: now };
  });
  root.addEventListener("contextmenu", (e) => {
    const z = zoneOf(e.target);
    if (!z) return;
    e.preventDefault();
    if (Date.now() < quietUntil) return;
    pick(z);
  });
  root.addEventListener("click", (e) => { if (Date.now() < quietUntil && zoneOf(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
}

// The whole conversation as plain text, for carrying it to a text, email or Instagram DM.
function transcript(code, messages, nameOf, header, link) {
  const lines = [header, ""];
  for (const m of messages) {
    if (m.kind === "move" || m.kind === "system") continue;
    const who = nameOf(m.from);
    if (m.meta && m.meta.img) lines.push(`${who}: [photo] ${imgUrl(code, m.meta.img)}`);
    if (m.body) lines.push(`${who}: ${m.body}`);
  }
  if (link) lines.push("", link);
  return lines.join("\n");
}
const smsHref = (phone, body) => `sms:${phone.replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(body)}`;
const mailHref = (email, subject, body) => `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
const PHOTO_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="12.5" r="3.5"/><path d="M8.5 5l1.5-2h4l1.5 2"/></svg>`;

// ---------- moving between screens like iOS: slide in, slide back, swipe from the left edge to go back ----------
function animateIn(root, kind) {
  if (!kind) return;
  try { if (matchMedia("(prefers-reduced-motion: reduce)").matches) return; } catch {}
  const el = root.firstElementChild; if (!el || !el.classList) return;
  el.classList.add("anim-" + kind);
  el.addEventListener("animationend", () => el.classList.remove("anim-" + kind), { once: true });
}
// In a Home Screen app there's no browser back gesture, so the app does it: drag from the left edge.
function edgeSwipeBack(root, getBack) {
  if (!isStandalone()) return;
  let st = null;
  root.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    if (e.touches.length !== 1 || t.clientX > 26) return;
    const fn = getBack(); if (!fn) return;
    st = { x: t.clientX, y: t.clientY, fn, el: root.firstElementChild, dx: 0, locked: false };
  }, { passive: true });
  root.addEventListener("touchmove", (e) => {
    if (!st) return;
    const t = e.touches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (!st.locked) { if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { st = null; return; } if (dx > 8) st.locked = true; else return; }
    st.dx = Math.max(0, dx); st.el.style.transition = "none"; st.el.style.transform = `translateX(${st.dx}px)`; st.el.style.boxShadow = "-8px 0 24px rgba(0,0,0,.12)";
  }, { passive: true });
  const end = () => {
    if (!st) return; const s = st; st = null;
    if (!s.locked) return;
    const w = root.clientWidth || innerWidth;
    s.el.style.transition = "transform .2s ease-out";
    if (s.dx > w * 0.28) { s.el.style.transform = `translateX(${w}px)`; setTimeout(() => s.fn(true), 170); }
    else { s.el.style.transform = ""; setTimeout(() => { s.el.style.transition = ""; s.el.style.boxShadow = ""; }, 220); }
  };
  root.addEventListener("touchend", end);
  root.addEventListener("touchcancel", end);
}
// iOS keeps the safe-area gap under the message box even with the keyboard up; drop it while typing.
document.addEventListener("focusin", (e) => { if (e.target.matches && e.target.matches("textarea, input:not([type=checkbox]):not([type=radio])")) document.documentElement.classList.add("kb"); });
document.addEventListener("focusout", () => setTimeout(() => { const a = document.activeElement; if (!a || !a.matches || !a.matches("textarea, input")) document.documentElement.classList.remove("kb"); }, 60));
if (isStandalone()) document.documentElement.classList.add("standalone");
// iPhone doesn't shrink the page for the keyboard; it slides the page up instead, which can push the
// chat's top bar off screen. Fit the app to the visible area while the keyboard is up, like Messages.
if (isIOS() && window.visualViewport) {
  const vv = window.visualViewport;
  const fit = () => {
    const up = innerHeight - vv.height > 120;
    if (up) { document.documentElement.style.setProperty("--app-h", Math.round(vv.height) + "px"); if (window.scrollY) window.scrollTo(0, 0); }
    else document.documentElement.style.removeProperty("--app-h");
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
}
if (isIOS()) document.documentElement.classList.add("ios");

// ---------- QR ----------
function qrSvg(text) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(); let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c},${r}h1v1h-1z`;
  return `<svg viewBox="-3 -3 ${n + 6} ${n + 6}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect x="-3" y="-3" width="${n + 6}" height="${n + 6}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// ---------- router ----------
function route() {
  const path = location.pathname;
  let m;
  if ((m = path.match(/^\/s\/([A-Za-z0-9]{4,10})\/cards\/?$/))) return Cards(m[1].toUpperCase());
  if ((m = path.match(/^\/s\/([A-Za-z0-9]{4,10})\/?$/))) return Show(m[1].toUpperCase());
  if ((m = path.match(/^\/b\/([A-Za-z0-9]{4,10})\/(m[a-z0-9]{8})\/?$/))) return Buyer(m[1].toUpperCase(), m[2]);
  if ((m = path.match(/^\/v\/([A-Za-z0-9]{4,10})\/?$/))) return Visitor(m[1].toUpperCase());
  if (path === "/new") return CreateShow();
  return Home();
}

// ---------- home ----------
function Home() {
  const q = new URLSearchParams(location.search);
  const mine = Object.entries(sessions());
  const buys = Object.entries(buyerSessions());
  if (!q.has("home")) {
    if (mine.length === 1) return location.replace(`/s/${mine[0][0]}`);
    if (!mine.length && buys.length === 1) return location.replace(`/b/${buys[0][0]}`);
  }
  // Three ways in: exhibiting, visiting, or running the show. The code box works for both artists and visitors.
  let role = q.get("as") === "visit" ? "visit" : "artist";
  const draw = () => {
    app.innerHTML = `
  <section class="screen grouped home"><div class="scroll"><div class="pad">
    <div class="homehero"><img src="/apple-touch-icon.png" alt="" class="appicon"><h1 class="display">Show Chat</h1>
      <p class="hint">Messages, group chats and artwork for everyone at an art show. No app store, no password.</p></div>
    ${mine.length ? `<div class="card list"><p class="label">Your shows</p>${mine.map(([code, s]) => `<a class="person" href="/s/${esc(code)}" style="text-decoration:none;color:inherit"><span class="av" style="--h:${hue(code)}">${esc(code.slice(0, 2))}</span><span class="who"><span class="nm">${esc(s.showName || code)}</span><span class="md">Signed in as ${esc(s.name || "you")}</span></span><span class="chev" aria-hidden="true">›</span></a>`).join("")}</div>` : ""}
    <div class="seg roles" role="radiogroup" aria-label="I'm here as">
      <button type="button" role="radio" data-role="artist" aria-checked="${role === "artist"}" aria-selected="${role === "artist"}">I'm exhibiting</button>
      <button type="button" role="radio" data-role="visit" aria-checked="${role === "visit"}" aria-selected="${role === "visit"}">I'm visiting</button></div>
    <form class="card" id="join-form">
      <label class="label" for="code">${role === "visit" ? "Show code" : "Join your show"}</label>
      <input class="input code" id="code" maxlength="10" autocomplete="off" autocapitalize="characters" placeholder="SHOW CODE" required>
      <button class="btn">${role === "visit" ? "Open the show" : "Continue"}</button>
      <p class="hint">${role === "visit" ? "It's on your ticket and the signs at the entrance. Or just scan the show's QR code with your camera." : "Your show director gives you the code. You'll add your name and booth next."}</p>
    </form>
    <div class="card tint roleinfo"><h3>Running a show?</h3><p class="hint">Start a show chat in a minute: invite your artists, send announcements that buzz every phone, print QR cards, and see which booths visitors love.</p><a class="btn" href="/new">Start a show chat</a></div>
    <p class="small" style="text-align:center">Show Chat beta ${VERSION}${isStandalone() ? "" : ` · <a href="#" data-home-install>Add to Home Screen</a>`}</p>
  </div></div></section>`;
    $("#join-form").onsubmit = (e) => {
      e.preventDefault();
      const code = $("#code").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (code.length >= 4) location.href = role === "visit" ? `/v/${code}` : `/s/${code}`;
    };
  };
  draw();
  app.onclick = (e) => {
    const r = e.target.closest("[data-role]");
    if (r) { const v = $("#code") ? $("#code").value : ""; role = r.dataset.role; draw(); $("#code").value = v; return; }
    if (e.target.closest("[data-home-install]")) { e.preventDefault(); installSheet(); }
  };
}

function CreateShow() {
  app.innerHTML = `
  <section class="screen">
    <div class="appbar"><a class="iconbtn" href="/?home" aria-label="Back">${ICON.back}</a><div class="grow"><h2>Start a show chat</h2><div class="sub">You'll be the show director</div></div></div>
    <div class="scroll"><form class="pad" id="f">
      <div class="field"><label class="label" for="name">Show name</label><input class="input" id="name" required maxlength="60" placeholder="Red Dot Miami 2026"></div>
      <div class="row2">
        <div class="field"><label class="label" for="venue">Venue or hall</label><input class="input" id="venue" maxlength="120" placeholder="Mana Wynwood"></div>
        <div class="field"><label class="label" for="dates">Dates</label><input class="input" id="dates" maxlength="80" placeholder="Dec 2–7"></div>
      </div>
      <div class="field"><label class="label" for="director">Your name</label><input class="input" id="director" required maxlength="60" autocomplete="name"></div>
      <div class="field"><label class="label" for="code">Show code (optional)</label><input class="input code" id="code" maxlength="10" autocapitalize="characters" placeholder="REDDOT">
        <p class="hint">Artists type this to join. Leave it empty and we'll make one.</p></div>
      <p class="error" id="e" hidden></p>
      <button class="btn" id="go">Create the show</button>
    </form></div>
  </section>`;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    $("#go").disabled = true;
    const r = await api("/create", { method: "POST", body: { name: $("#name").value, venue: $("#venue").value, dates: $("#dates").value, director: $("#director").value, code: $("#code").value } });
    $("#go").disabled = false;
    if (!r.ok) { $("#e").textContent = r.data.error || "Couldn't create the show."; $("#e").hidden = false; return; }
    saveSession(r.data.code, { token: r.data.token, id: r.data.me.id, name: r.data.me.name, role: "director", showName: r.data.show.name });
    location.href = `/s/${r.data.code}#welcome`;
  };
}

// ---------- show: join or open the chat ----------
async function Show(code) {
  const k = takeKeyFromUrl();
  if (k) {
    const r = await api(`/show/${code}/sync?since=999999999`, { token: k });
    if (r.ok) {
      const prev = sessions()[code];
      if (prev && prev.token !== k) dropSession(code);
      saveSession(code, { token: k, id: r.data.me.id, name: r.data.me.name, role: r.data.me.role, showName: r.data.show.name });
    } else if (r.status === 401) toast("That sign-in link isn't valid any more. Ask the director for a new one.");
    else if (r.status === 0) saveSession(code, { ...(sessions()[code] || {}), token: k });
  }
  const s = sessions()[code];
  if (s && s.token) return ChatApp(code, s);
  return Join(code);
}

async function Join(code) {
  app.innerHTML = `<section class="screen"><div class="boot">Finding the show…</div></section>`;
  const info = await api(`/show/${code}/info`);
  if (!info.ok) {
    app.innerHTML = `<section class="screen"><div class="empty"><h3>${info.status === 404 ? "No show with that code" : "Can't reach Show Chat"}</h3><p>${esc(info.status === 404 ? `Check the code ${code} with your show director.` : "Check your signal and try again.")}</p><a class="btn ghost small" href="/?home">Back</a></div></section>`;
    return;
  }
  const sh = info.data.show;
  const claimBooth = (new URLSearchParams(location.search).get("booth") || "").slice(0, 12);
  app.innerHTML = `
  <section class="screen">
    <div class="appbar"><a class="iconbtn" href="/?home" aria-label="Back">${ICON.back}</a><div class="grow"><h2>${claimBooth ? "Claim your booth" : "Join the show"}</h2><div class="sub">Show code ${esc(code)}</div></div></div>
    <div class="scroll"><form class="pad" id="f">
      <div class="showcard"><span class="name">${esc(sh.name)}</span><span class="meta">${esc([sh.venue, sh.dates, `${sh.artists} artist${sh.artists === 1 ? "" : "s"} here`].filter(Boolean).join(" · "))}</span></div>
      <div class="field"><label class="label" for="name">Your name</label><input class="input" id="name" required maxlength="60" autocomplete="name" placeholder="As buyers will see it"></div>
      <div class="row2">
        <div class="field"><label class="label" for="booth">Booth</label><input class="input" id="booth" maxlength="12" placeholder="A14" autocapitalize="characters" value="${esc(claimBooth)}"></div>
        <div class="field"><label class="label" for="ig">Instagram</label><input class="input" id="ig" maxlength="60" placeholder="@yourname" autocapitalize="none" autocomplete="off"></div>
      </div>
      <div class="card tint" id="claim" hidden></div>
      <div class="field"><label class="label" for="medium">What you make (optional)</label><input class="input" id="medium" maxlength="80" placeholder="Ceramics, large abstract florals…"></div>
      <p class="error" id="e" hidden></p>
      <button class="btn" id="go">Join ${esc(sh.name)}</button>
      <p class="hint">No password. This phone stays signed in. You can get a link for another device later.</p>
    </form></div>
  </section>`;
  // Booth claiming: visitors may already have saved this booth before the artist joined.
  async function claimCheck() {
    const b = $("#booth").value.trim(), box = $("#claim");
    if (!b) { box.hidden = true; return; }
    const r = await api(`/show/${code}/visit/claim?b=${encodeURIComponent(b)}`);
    if (!r.ok || r.data.claimed || !r.data.savers) { box.hidden = true; return; }
    box.innerHTML = `<p class="hint"><b>${r.data.savers} visitor${r.data.savers === 1 ? "" : "s"} saved Booth ${esc(r.data.booth)} in the show app.</b> Join to see what they liked, add your pieces, and get their messages.</p>`;
    box.hidden = false;
  }
  $("#booth").addEventListener("change", claimCheck);
  if (claimBooth) claimCheck();
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    $("#go").disabled = true;
    const r = await api(`/show/${code}/join`, { method: "POST", body: { name: $("#name").value, booth: $("#booth").value, medium: $("#medium").value, instagram: $("#ig").value } });
    $("#go").disabled = false;
    if (!r.ok) { $("#e").textContent = r.data.error || "Couldn't join."; $("#e").hidden = false; return; }
    saveSession(code, { token: r.data.token, id: r.data.me.id, name: r.data.me.name, role: r.data.me.role, showName: sh.name });
    location.replace(`/s/${code}#welcome`);
    route();
  };
}

// ---------- notes ----------
// Private notes, one list across every show this phone is signed in to. Each show keeps its own notes on the
// server; the phone keeps a copy so they open, and can be written, with no signal. Typing saves by itself.
const NOTE = { title: 120, body: 10000, item: 200, items: 100, photos: 6 };
const Notes = (() => {
  const mem = {}, picMem = {}, urls = {}, busy = {}, timers = {}, tries = {}, gen = {}, state = {};
  let tell = () => {};
  const who = (code) => { const s = sessions()[code]; return s && s.token && s.id ? s : null; };
  // Kept per person, so notes waiting for signal are never sent as someone else who signs in on this phone.
  const keyOf = (code, id) => `asc.notes.${code}.${id}`;
  const read = (code, id = (who(code) || {}).id) => { const k = keyOf(code, id); return id ? mem[k] || store.get(k, []) : []; };
  // If the phone's storage is full, keep going from memory; the note still goes to the server.
  function put(bag, k, v, raw) { try { localStorage.setItem(k, raw ? v : JSON.stringify(v)); delete bag[k]; } catch { bag[k] = v; } }
  function write(code, list) { const s = who(code); if (s) put(mem, keyOf(code, s.id), list); }
  const picKey = (pid) => "asc.notepic." + pid;
  const picGet = (pid) => { if (picMem[picKey(pid)]) return picMem[picKey(pid)]; try { return localStorage.getItem(picKey(pid)); } catch { return null; } };
  const picDel = (pid) => { delete picMem[picKey(pid)]; store.del(picKey(pid)); };
  const same = (a, b) => JSON.stringify([a.title, a.body, a.items, a.photos, a.pin && a.pin.id]) === JSON.stringify([b.title, b.body, b.items, b.photos, b.pin && b.pin.id]);
  const blank = (n) => !(n.title || "").trim() && !(n.body || "").trim() && !n.items.some((x) => x.t.trim()) && !n.photos.length;
  // Opened and left empty: never sent, and swept away.
  const unused = (n) => blank(n) && !n.rev && !(n.sent || []).length;
  const waiting = (n) => (n.del || n.dirty) && !unused(n);
  const get = (code, id) => read(code).find((n) => n.id === id && !n.del) || null;
  function patch(code, id, fn) {
    const list = read(code), n = list.find((x) => x.id === id);
    if (!n) return null;
    fn(n); write(code, list);
    return n;
  }
  function edit(code, id, fn, wait = 900) {
    const n = patch(code, id, (x) => { fn(x); x.dirty = true; x.n = (x.n || 0) + 1; x.updated = Date.now(); delete x.err; });
    if (n) soon(code, wait);
    return n;
  }
  function soon(code, wait) { clearTimeout(timers[code]); timers[code] = setTimeout(() => push(code), wait); }
  function create(code, pin = null) {
    const now = Date.now(), n = { id: uid(), title: "", body: "", items: [], photos: [], pin, rev: 0, created: now, updated: now, dirty: true, n: 0 };
    write(code, [...read(code).filter((x) => x.del || !unused(x)), n]);
    return n.id;
  }
  function remove(code, id) {
    const n = read(code).find((x) => x.id === id); if (!n) return;
    n.photos.forEach(picDel);
    if (!n.rev && !(n.sent || []).length) write(code, read(code).filter((x) => x.id !== id));
    else { patch(code, id, (x) => Object.assign(x, { del: true, title: "", body: "", items: [], photos: [], pin: null, err: undefined })); soon(code, 0); }
  }
  function addPhoto(code, id, dataUrl) {
    const pid = (uid() + uid()).replace(/[^A-Za-z0-9]/g, "").slice(0, 32);
    put(picMem, picKey(pid), dataUrl, true); urls[pid] = dataUrl;
    return edit(code, id, (x) => { x.photos = [...x.photos, pid].slice(0, NOTE.photos); }, 0);
  }
  async function sendPhoto(code, token, pid, dataUrl) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 45000);
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const r = await fetch(`${API_BASE}/api/show/${code}/notes/photo/${pid}`, { method: "POST", headers: { "content-type": blob.type || "image/jpeg", authorization: "Bearer " + token }, body: blob, signal: ctl.signal });
      return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
    } catch { return { ok: false, status: 0, data: {} }; } finally { clearTimeout(timer); }
  }
  // Note photos only open for the person signed in, so they're fetched with the sign-in instead of by address.
  async function photo(code, pid) {
    if (urls[pid]) return urls[pid];
    const kept = picGet(pid); if (kept) return (urls[pid] = kept);
    const s = who(code); if (!s) return "";
    try {
      const r = await fetch(`${API_BASE}/api/show/${code}/notes/photo/${pid}`, { headers: { authorization: "Bearer " + s.token } });
      return r.ok ? (urls[pid] = await blobToDataUrl(await r.blob())) : "";
    } catch { return ""; }
  }
  const later = (r) => r.status === 0 || r.status >= 500 || r.status === 429;
  // Give this phone's version its own id, next to the one already on the server.
  function keepBoth(code, id, theirs) {
    const list = read(code), mine = list.find((x) => x.id === id); if (!mine) return;
    const to = uid();
    if (theirs) list.push({ ...theirs, n: 0 });
    Object.assign(mine, { id: to, rev: 0, sent: [], created: Date.now(), dirty: true });
    if (theirs) mine.title = ((mine.title.trim() || "Note").slice(0, NOTE.title - 7) + " (copy)");
    write(code, list);
    tell({ code, id, to, redraw: true });
    toast(theirs ? "This note also changed on another phone, so both are kept." : "That note was deleted on another phone. Your changes are kept as a new note.");
  }
  async function send(code, s, n) {
    if (n.del) {
      const r = await api(`/show/${code}/notes/delete`, { method: "POST", token: s.token, body: { id: n.id } });
      if (r.status === 401) return "out";
      if (later(r)) { state[code] = r.status ? "busy" : "off"; return "later"; }
      gen[code] = (gen[code] || 0) + 1;
      write(code, read(code).filter((x) => x.id !== n.id));
      return "next";
    }
    for (const pid of n.photos) {
      const data = picGet(pid); if (!data) continue;
      const up = await sendPhoto(code, s.token, pid, data);
      if (up.ok) continue;
      if (up.status === 401) return "out";
      if (later(up)) { state[code] = up.status ? "busy" : "off"; return "later"; }
      patch(code, n.id, (x) => { x.photos = x.photos.filter((p) => p !== pid); }); picDel(pid);
      tell({ code, id: n.id, redraw: true }); toast(up.data.error || "That photo couldn't be added.");
      return "next";
    }
    const token = uid().slice(0, 40);
    const cur = patch(code, n.id, (x) => { x.sent = [...(x.sent || []), token].slice(-20); });
    if (!cur || cur.del) return "next";
    const at = cur.n, { id, title, body, items, photos, pin, rev, created, updated } = cur;
    if (photos.some((p) => picGet(p) && !n.photos.includes(p))) return "next"; // a photo was added meanwhile: send it first
    const r = await api(`/show/${code}/notes`, { method: "POST", token: s.token, body: { id, title, body, items, photos, pin, rev: rev || 0, edit: token, created, updated } });
    if (r.ok) {
      gen[code] = (gen[code] || 0) + 1; state[code] = "on";
      patch(code, id, (x) => { x.rev = r.data.note.rev; if (x.n === at) { x.dirty = false; x.pin = r.data.note.pin; } });
      photos.forEach(picDel);
      return "next";
    }
    if (r.status === 401) return "out";
    if (later(r)) { state[code] = r.status ? "busy" : "off"; return "later"; }
    if (r.status === 409 && r.data.gone) { keepBoth(code, id, null); return "next"; }
    if (r.status === 409 && r.data.note) {
      const t = r.data.note;
      // Our own earlier save whose answer got lost, or the very same words: carry on from there.
      if ((cur.sent || []).includes(t.edit) || same(t, cur)) patch(code, id, (x) => { x.rev = t.rev; });
      else keepBoth(code, id, t);
      return "next";
    }
    patch(code, id, (x) => { x.err = r.data.error || "That note couldn't be saved."; });
    toast(r.data.error || "That note couldn't be saved.");
    return "next";
  }
  async function push(code) {
    if (busy[code]) return;
    busy[code] = true; clearTimeout(timers[code]);
    let how = "next";
    try {
      for (let i = 0; i < 1000 && how === "next"; i++) {
        const s = who(code), n = s && read(code).find((x) => waiting(x) && !x.err);
        if (!n) break;
        how = await send(code, s, n);
        if (how === "out") state[code] = "out";
        tell({ code, id: n.id });
      }
    } finally { busy[code] = false; }
    if (how === "later") soon(code, retryDelay(tries[code] = (tries[code] || 0) + 1)); else tries[code] = 0;
  }
  async function load(code, again = true) {
    const s = who(code); if (!s) return;
    const g = gen[code] || 0;
    const r = await api(`/show/${code}/notes`, { token: s.token });
    if ((who(code) || {}).id !== s.id) return;
    if (!r.ok) { state[code] = r.status === 401 ? "out" : r.status === 0 ? "off" : "busy"; return tell({ code }); }
    state[code] = "on";
    // Something was saved or deleted while this list was on its way: it may be out of date, so only take newer versions.
    const quiet = g === (gen[code] || 0) && !busy[code];
    const theirs = new Map(r.data.notes.map((n) => [n.id, n])), redraw = [];
    const list = read(code).filter((n) => n.del || n.dirty || !n.rev || theirs.has(n.id) || !quiet).map((n) => {
      const t = theirs.get(n.id); theirs.delete(n.id);
      if (!t || n.del || n.dirty || t.rev <= n.rev) return n;
      redraw.push(n.id); return { ...t, n: (n.n || 0) + 1 };
    });
    if (quiet) for (const t of theirs.values()) list.push({ ...t, n: 0 });
    write(code, list);
    tell({ code, list: true }); redraw.forEach((id) => tell({ code, id, redraw: true }));
    if (!quiet && again) setTimeout(() => load(code, false), 1500);
    if (list.some(waiting)) push(code);
  }
  const codes = () => Object.keys(sessions());
  const all = () => codes().flatMap((code) => read(code).filter((n) => !n.del && !unused(n)).map((n) => ({ ...n, code }))).sort((a, b) => b.updated - a.updated);
  const pending = (code) => read(code).some(waiting);
  const pushAll = () => { for (const c of codes()) if (pending(c)) push(c); };
  addEventListener("online", pushAll);
  document.addEventListener("visibilitychange", pushAll);
  return {
    get, edit, create, remove, addPhoto, photo, push, pushAll, load, all, pending, blank, unused,
    loadAll: () => Promise.all(codes().map((c) => load(c))),
    state: (code) => state[code] || "",
    showName: (code) => (sessions()[code] || {}).showName || code,
    onChange: (fn) => { tell = fn; },
    // Signing out of a show clears its notes from the phone, except any that never reached the server.
    forget(code, id) {
      if (!id) return;
      const list = read(code, id).filter((n) => waiting(n)), k = keyOf(code, id);
      delete mem[k];
      if (list.length) store.set(k, list); else store.del(k);
    },
  };
})();
// What a note says in one line, and as plain text to paste somewhere else.
const noteName = (n) => n.title.trim() || n.body.trim().split("\n")[0].slice(0, 80) || (n.items.find((x) => x.t.trim()) || {}).t || (n.photos.length ? "Photo note" : "New note");
function noteText(n) {
  const items = n.items.filter((x) => x.t.trim()).map((x) => `${x.d ? "[x]" : "[ ]"} ${x.t.trim()}`).join("\n");
  return [n.title.trim(), n.body.trim(), items, n.pin ? `${n.pin.kind === "buyer" ? "Buyer" : "Piece"}: ${n.pin.label}` : ""].filter(Boolean).join("\n\n");
}

// ---------- the chat app ----------
function ChatApp(code, sess) {
  const CK = "asc.cache." + code, OK = "asc.outbox." + code, RK = "asc.read." + code;
  const cached = store.get(CK, {});
  const S = {
    me: cached.me || { id: sess.id, name: sess.name, role: sess.role },
    show: cached.show || { code, name: sess.showName || code },
    members: cached.members || [],
    buyers: cached.buyers || [],
    messages: cached.messages || [],
    lastSeq: cached.lastSeq || 0,
    ann: cached.ann || { artists: 0, delivered: {} },
    outbox: store.get(OK, []),
    read: store.get(RK, {}),
    online: navigator.onLine !== false,
    draft: {},
    followup: null,
    refer: { to: null, status: "Walking over now", q: "" },
    annUrgent: true,
    gallery: cached.gallery || { booth: [], pieces: [] }, galDirty: false, galState: "",
    groups: cached.groups || [], reactions: cached.reactions || {}, rseq: cached.rseq || 0, synced: false,
    ng: { picked: [], q: "" }, gadd: [], typing: {},
    alerts: pushSupported() && Notification.permission === "granted" ? "on" : "off",
    ins: null, insAt: 0, data: null, allBooths: false,
    feed: feedCache[code] || store.get("asc.feed." + code, null), feedAt: 0, comments: cached.comments || [], held: [], annVisitors: false,
  };
  const token = sess.token;
  AV_CODE = code;
  let ws = null, backoff = 1000, openedAt = 0, sendTries = 0, lastPong = Date.now(), syncing = false, flushing = false, retryTimer = null;
  const origin = SITE;
  const isDirector = () => S.me.role === "director";
  const member = (id) => S.members.find((m) => m.id === id);
  const buyer = (id) => S.buyers.find((b) => b.id === id);
  const dmCh = (other) => "dm:" + [S.me.id, other].sort().join(":");
  const dmOther = (ch) => ch.slice(3).split(":").find((x) => x !== S.me.id);
  const myLink = () => `${origin}/s/${code}?k=${token}`;
  const buyerPage = (id) => `${origin}/b/${code}/${id}`;
  const buyerLink = (b) => `${origin}/b/${code}/${S.me.id}${b.key ? "?k=" + b.key : ""}`;

  function save() {
    const kept = S.messages.slice(-1500), seqs = new Set(kept.map((m) => m.seq)), rx = {};
    for (const k in S.reactions) if (seqs.has(Number(k))) rx[k] = S.reactions[k];
    store.set(CK, { me: S.me, show: S.show, members: S.members, buyers: S.buyers, messages: kept, lastSeq: S.lastSeq, ann: S.ann, gallery: S.gallery, groups: S.groups, reactions: rx, rseq: S.rseq, comments: S.comments });
  }
  function applyReactions(list) {
    for (const x of list || []) {
      const map = S.reactions[x.seq] || (S.reactions[x.seq] = {});
      if (x.e) map[x.who] = x.e; else delete map[x.who];
      if (!Object.keys(map).length) delete S.reactions[x.seq];
    }
  }
  const saveOutbox = () => store.set(OK, S.outbox);
  const saveRead = () => store.set(RK, S.read);

  function merge(list) {
    if (!list || !list.length) return false;
    const have = new Set(S.messages.map((m) => m.seq));
    let added = false, needSync = false;
    for (const m of list) {
      if (have.has(m.seq)) continue;
      S.messages.push(m); have.add(m.seq); added = true;
      if (S.typing[m.ch]) delete S.typing[m.ch][m.from];
      if (m.kind === "system") needSync = true;
      if (m.ch.startsWith("buy:") && !buyer(m.ch.slice(4))) needSync = true;
      if (!member(m.from) && !m.from.startsWith("b") && m.from !== "system") needSync = true;
      if (m.ch.startsWith("g:") && !S.groups.some((g) => "g:" + g.id === m.ch)) needSync = true;
    }
    if (added) {
      S.messages.sort((a, b) => a.seq - b.seq);
      const ids = new Set(list.map((m) => m.id));
      S.outbox = S.outbox.filter((o) => !ids.has(o.id));
      saveOutbox();
      save();
    }
    if (needSync) setTimeout(sync, 50);
    return added;
  }

  function setOnline(v) {
    if (S.online === v) return;
    S.online = v; render();
  }

  async function sync() {
    if (syncing) return;
    syncing = true;
    const r = await api(`/show/${code}/sync?since=${S.lastSeq}&r=${S.rseq}`, { token });
    syncing = false;
    if (r.status === 401) return signedOut();
    if (!r.ok) { if (r.status === 0) setOnline(false); return; }
    const d = r.data;
    if (d.truncated) S.messages = [];
    S.me = d.me; S.show = d.show; S.members = d.members; S.buyers = d.buyers; S.ann = d.ann;
    if (d.gallery && !S.galDirty) S.gallery = d.gallery;
    if (d.groups) S.groups = d.groups;
    if (d.comments) S.comments = d.comments;
    S.held = d.held || [];
    applyReactions(d.reactions);
    if (d.rseq != null) S.rseq = Math.max(S.rseq, d.rseq);
    S.synced = true;
    merge(d.messages);
    S.lastSeq = Math.max(S.lastSeq, d.lastSeq);
    saveSession(code, { ...sess, id: d.me.id, name: d.me.name, role: d.me.role, showName: d.show.name });
    save();
    S.online = true;
    render({ soft: true });
  }

  async function flush() {
    if (flushing || !S.outbox.length) return;
    flushing = true;
    clearTimeout(retryTimer);
    while (S.outbox.length) {
      const item = S.outbox[0];
      if (item.photo) {
        const up = await uploadPhoto(code, token, item.photo);
        if (!up.ok) {
          if (up.status === 0 || up.status >= 500 || up.status === 429) { if (up.status === 0) S.online = false; break; }
          S.outbox.shift(); saveOutbox(); toast(up.data.error || "That photo couldn't be sent."); continue;
        }
        item.meta = { ...(item.meta || {}), img: up.data.id }; delete item.photo; saveOutbox();
      }
      const { photo, ...payload } = item;
      const r = await api(`/show/${code}/send`, { method: "POST", token, body: payload });
      if (r.ok) { sendTries = 0; S.online = true; S.outbox.shift(); saveOutbox(); merge([r.data.message]); continue; }
      if (r.status === 401) { flushing = false; return signedOut(); }
      if (r.status === 0 || r.status >= 500 || r.status === 429) { if (r.status === 0) S.online = false; break; }
      S.outbox.shift(); saveOutbox();
      toast(r.data.error || "That message couldn't be sent.");
    }
    flushing = false;
    if (S.outbox.length) retryTimer = setTimeout(flush, retryDelay(sendTries++));
    render({ soft: true });
  }

  function queue(item) {
    Sound.sent();
    S.outbox.push({ id: uid(), ts: Date.now(), ...item });
    saveOutbox();
    render({ soft: true, stick: true });
    flush();
  }

  function connect() {
    if (ws && ws.readyState <= 1) return;
    try { ws = new WebSocket(`${WS_BASE}/api/show/${code}/ws?t=${encodeURIComponent(token)}`); }
    catch { ws = null; return; }
    ws.onopen = () => { openedAt = Date.now(); lastPong = Date.now(); sendVis(); S.online = true; sync(); flush(); };
    ws.onmessage = (e) => {
      lastPong = Date.now();
      if (e.data === "pong") return;
      let d; try { d = JSON.parse(e.data); } catch { return; }
      if (d.t === "msg") { if (merge([d.m])) { onIncoming(d.m); render({ soft: true }); } }
      else if (d.t === "sync") sync();
      else if (d.t === "react") { applyReactions([d]); save(); render({ soft: true }); }
      else if (d.t === "typing") gotTyping(d);
      else if (d.t === "insights") { if (["insights", "buyers", "holds"].includes(view())) loadIns(); }
      else if (d.t === "live") { if (view() === "visitors" && isDirector()) loadData(); }
      else if (d.t === "comment") onComment(d);
      else if (d.t === "prx") { const p = feedPost(d.artist + "." + d.piece); if (p) { p.rx = d.rx; if (view() === "feed" || view().startsWith("post:")) { lastHtml = ""; render(); } } }
      else if (d.t === "held") { if (isDirector()) sync(); }
    };
    ws.onclose = (e) => {
      ws = null;
      if (e.code === 4001) return signedOut();
      // Only treat the link as healthy if it stayed up a while, so a flaky network doesn't reconnect in a tight loop.
      if (openedAt && Date.now() - openedAt > 15000) backoff = 1000;
      openedAt = 0;
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 20000);
    };
    ws.onerror = () => {};
  }
  // ----- typing dots, like Messages: shown to the others in that chat while you type -----
  const typingSent = {};
  function sendTyping(ch, stop = false) {
    if (!ws || ws.readyState !== 1 || !ch || ch === "ann") return;
    const now = Date.now();
    if (stop) { if (!typingSent[ch]) return; delete typingSent[ch]; }
    else { if (now - (typingSent[ch] || 0) < 2500) return; typingSent[ch] = now; }
    try { ws.send(JSON.stringify({ t: "typing", ch, stop })); } catch {}
  }
  function gotTyping(d) {
    if (d.who === S.me.id) return;
    const map = S.typing[d.ch] || (S.typing[d.ch] = {});
    if (d.stop) delete map[d.who]; else map[d.who] = Date.now() + 6000;
    render({ soft: true });
    if (!d.stop) setTimeout(() => render({ soft: true }), 6100);
  }
  function sendVis() {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "vis", v: document.visibilityState === "visible" }));
  }
  setInterval(() => {
    if (ws && ws.readyState === 1) {
      if (Date.now() - lastPong > 70000) { try { ws.close(); } catch {} return; }
      ws.send("ping");
    }
  }, 25000);
  setInterval(() => { if (!ws || ws.readyState !== 1) { sync(); connect(); } }, 15000);
  setInterval(() => { if (document.visibilityState === "visible") sync(); }, 60000);
  document.addEventListener("visibilitychange", () => {
    sendVis();
    if (document.visibilityState === "visible") { sync(); flush(); connect(); render({ soft: true }); }
  });
  addEventListener("online", () => { S.online = true; sendTries = 0; sync(); flush(); connect(); render({ soft: true }); });
  addEventListener("offline", () => setOnline(false));
  addEventListener("hashchange", () => render({ stick: true }));
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.t === "push") sync(); });

  function onIncoming(m) {
    if (m.from === S.me.id) return;
    if (m.kind === "system" && !(m.ch.startsWith("g:") && m.meta && m.meta.push && m.meta.by !== S.me.id)) return;
    if (document.visibilityState !== "visible") return; // the phone's own alert covers it
    const urgent = m.kind === "ann" && m.meta && m.meta.urgent;
    Sound.ping(urgent || m.kind === "ref");
    const here = (viewChans(view()) || []).includes(m.ch);
    if (here) return; // it's on screen, or the new-message pill shows it
    const who = nameOf(m.from), pv = preview(m, false);
    const g = m.ch.startsWith("g:") && S.groups.find((x) => "g:" + x.id === m.ch);
    let text;
    if (m.kind === "system") text = m.body;
    else if (m.kind === "ref" && m.meta && m.meta.to === S.me.id) text = `Buyer heading your way from ${who}`;
    else if (m.kind === "ann") text = `${urgent ? "Urgent" : "Announcement"}: ${pv}`;
    else if (m.ch.startsWith("buy:")) text = `Buyer message from ${who}: ${pv}`;
    else if (m.ch.startsWith("g:")) text = `${who} in ${g ? g.name : "a group"}: ${pv}`;
    else if (m.ch === "group") text = `${who} in the show chat: ${pv}`;
    else text = `${who}: ${pv}`;
    toast(text.length > 110 ? text.slice(0, 107) + "…" : text, () => go(chView(m.ch)));
    try { navigator.vibrate && navigator.vibrate(m.kind === "ref" || urgent ? [80, 60, 80] : 50); } catch {}
  }

  function signedOut() {
    dropSession(code);
    app.innerHTML = `<section class="screen"><div class="empty"><h3>You're signed out</h3><p>This phone's sign-in for ${esc(S.show.name)} isn't valid any more. Ask the show director for a new link, or join again.</p><a class="btn small" href="/s/${esc(code)}">Join again</a></div></section>`;
    try { ws && ws.close(); } catch {}
  }

  // ----- unread, counted per tab -----
  const chKey = (ch) => (ch === "ann" ? "group" : ch);
  const counts = (m, ch) => m.from !== S.me.id && (m.kind !== "system" || (ch.startsWith("g:") && m.meta && m.meta.push && m.meta.by !== S.me.id));
  function lastSeqIn(ch) {
    let s = 0;
    for (const m of S.messages) if (chKey(m.ch) === ch && m.seq > s) s = m.seq;
    return s;
  }
  function unread(ch) {
    const r = S.read[ch] || 0;
    let n = 0;
    for (const m of S.messages) if (chKey(m.ch) === ch && m.seq > r && counts(m, ch)) n++;
    return n;
  }
  function unreadPrefix(prefix) {
    const chans = new Set(S.messages.filter((m) => m.ch.startsWith(prefix)).map((m) => m.ch));
    let n = 0; for (const c of chans) n += unread(c); return n;
  }
  const unreadGroups = () => S.groups.reduce((n, g) => n + unread("g:" + g.id), 0);
  function markRead(ch) {
    if (document.visibilityState !== "visible") return;
    const s = lastSeqIn(ch);
    if (s > (S.read[ch] || 0)) { S.read[ch] = s; saveRead(); }
  }
  function updateBadges() {
    const total = unread("group") + unreadPrefix("dm:") + unreadGroups() + unreadPrefix("buy:");
    document.title = (total ? `(${total}) ` : "") + (S.show.name || "Show Chat");
    try { if (navigator.setAppBadge) total ? navigator.setAppBadge(total) : navigator.clearAppBadge(); } catch {}
  }

  // ----- views -----
  function view() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return "group";
    if (h === "direct" || h === "chats") return "dms";
    return h;
  }
  // In-app back: where you came from, else the list the screen belongs to.
  const navStack = [];
  let navAnim = "";
  const go = (v) => { const cur = view(); if (cur !== v) { navStack.push(cur); if (navStack.length > 30) navStack.shift(); navAnim = "push"; } location.hash = v; };
  const parentOf = (v) => v === "held" ? "feed" : v === "insights" || v === "comments" || v === "holds" || v === "news" ? "buyers" : v === "notes" ? (isDirector() ? "visitors" : "buyers") : v.startsWith("notes:") || v.startsWith("note:") ? "notes" : v.startsWith("post:") ? "feed" : v.startsWith("buy:") ? "buyers" : v.startsWith("dm:") ? "dms" : v.startsWith("ginfo:") ? "g:" + v.slice(6) : v.startsWith("g:") || v === "newgroup" ? "groups" : "group";
  function goBack(swiped) {
    navAnim = swiped === true ? "fade" : "pop";
    const v = view();
    let p = navStack.pop();
    while (p && p === v) p = navStack.pop();
    location.hash = p || parentOf(v);
  }
  const tabs = () => [["group", "Show"], ["dms", "DMs"], ["groups", "Groups"], ["feed", "Gallery"], ...(isDirector() ? [["visitors", "Visitors"]] : [["buyers", "Buyers"]])];
  const viewChans = (v) => v === "group" ? ["group", "ann"] : v.startsWith("dm:") ? [dmCh(v.slice(3))] : v.startsWith("g:") || v.startsWith("buy:") ? [v] : null;
  const chView = (ch) => ch === "group" || ch === "ann" ? "group" : ch.startsWith("dm:") ? "dm:" + dmOther(ch) : ch;
  const groupOf = (gid) => S.groups.find((g) => g.id === gid);
  function nameOf(id) {
    if (id === S.me.id) return "You";
    const m = member(id); if (m) return m.name;
    const b = buyer(id); if (b) return b.name || "A buyer";
    return id && id.startsWith("b") ? "A buyer" : "Someone";
  }
  function preview(m, withName = true) {
    let t = m.kind === "ref" ? "Buyer referral" + (m.body ? ": " + m.body : "") : m.body || (m.meta && m.meta.img ? "Photo" : "");
    if (m.meta && m.meta.piece) t = `About ${m.meta.piece}: ${t}`;
    if (withName && m.kind !== "system") t = (m.from === S.me.id ? "You" : nameOf(m.from).split(/\s+/)[0]) + ": " + t;
    return t;
  }
  const lastIn = (ch) => { for (let i = S.messages.length - 1; i >= 0; i--) if (S.messages[i].ch === ch) return S.messages[i]; return null; };
  const rx = (m) => rxPills(m.seq, S.reactions[m.seq], S.me.id, nameOf);
  const avBtn = (p, cls = "") => p && p.id && member(p.id) ? `<button type="button" class="avbtn" data-profile="${esc(p.id)}" aria-label="${esc(p.name)}, profile">${avatar(p, cls)}</button>` : avatar(p, cls);
  const roomy = (ch) => ch === "group" || ch.startsWith("g:");

  function msgHtml(m, prev, next) {
    const mine = m.from === S.me.id;
    if (m.kind === "system") return `<p class="sys">${esc(m.body)}</p>`;
    if (m.kind === "move") return `<p class="sys moved">${esc(m.body)}</p>`;
    if (m.kind === "ann") {
      const urgent = m.meta && m.meta.urgent;
      const dir = member(m.from);
      const reach = isDirector() ? ` · reached ${S.ann.delivered[m.seq] ?? 0} of ${S.ann.artists} phones` : "";
      return `<div class="ann-item rxz ${urgent ? "urgent" : ""}" data-seq="${m.seq}"><div class="ah"><span class="kind">${urgent ? "Urgent" : "Announcement"}</span><span class="time">${fmtTime(m.ts)}</span></div><div class="tx">${linkify(m.body)}</div><div class="seen">From ${esc(dir ? dir.name : "the director")}${reach}</div>${rx(m)}</div>`;
    }
    const sender = m.from.startsWith("b") ? buyer(m.from) : member(m.from);
    const name = m.from.startsWith("b") ? (sender && sender.name) || "Visitor" : sender ? sender.name : "Someone";
    if (m.kind === "ref") {
      const to = member(m.meta && m.meta.to);
      const forMe = to && to.id === S.me.id;
      return `<div class="msg ${mine ? "me" : ""}" data-seq="${m.seq}"><div class="body rxz" style="max-width:92%"><p class="from"><b>${esc(mine ? "You" : name)}</b>${boothTag(sender)}<span class="time">${fmtTime(m.ts)}</span></p>
        <div class="refcard"><span class="rt">${forMe ? "Buyer coming to you" : "Buyer referral"}</span>
        <span class="rto">→ ${esc(to ? to.name : "an artist")} ${boothTag(to)}</span>
        ${m.body ? `<span class="rn">${linkify(m.body)}</span>` : ""}${m.meta.status ? `<span class="rs">${esc(m.meta.status)}</span>` : ""}</div>${rx(m)}</div></div>`;
    }
    // Messages in a run (same person, a few minutes apart) sit close together, like iMessage:
    // the name on the first, the avatar, tail and time on the last.
    const cont = joins(prev, m), tail = !joins(m, next);
    const showFrom = !mine && roomy(m.ch);
    return `<div class="msg ${mine ? "me" : ""} ${cont ? "cont" : ""} ${tail ? "tail" : ""}" data-seq="${m.seq}">
      ${showFrom ? (tail ? avBtn(sender || { id: m.from, name }, "sm") : `<span class="av sm" style="visibility:hidden"></span>`) : ""}
      <div class="body rxz">${showFrom && !cont ? `<p class="from"><b>${esc(name)}</b>${boothTag(sender)}</p>` : ""}
      ${pieceCard(code, m)}${m.meta && m.meta.img ? photoHtml(imgUrl(code, m.meta.img)) : ""}${m.body ? `<div class="bubble">${pieceInline(m)}${linkify(m.body)}</div>` : ""}${rx(m)}
      ${tail ? `<span class="state">${fmtTime(m.ts)}</span>` : ""}</div></div>`;
  }
  const SOLO = new Set(["system", "move", "ann", "ref"]);
  const joins = (a, b) => !!(a && b && a.from === b.from && !SOLO.has(a.kind) && !SOLO.has(b.kind) && Math.abs(b.ts - a.ts) < 5 * 60000 && new Date(a.ts).toDateString() === new Date(b.ts).toDateString());
  function pendingHtml(o) {
    return `<div class="msg me pending"><div class="body">${o.photo ? photoHtml(o.photo) : ""}${o.body || o.kind === "ref" ? `<div class="bubble">${o.kind === "ref" ? "Buyer referral" : linkify(o.body)}</div>` : ""}<span class="state">${S.online ? "Sending…" : "Waiting for signal"}</span></div></div>`;
  }
  function typingHtml(chs) {
    const now = Date.now(), who = [];
    for (const ch of chs) for (const [id, t] of Object.entries(S.typing[ch] || {})) if (t > now && id !== S.me.id && !who.includes(id)) who.push(id);
    if (!who.length) return "";
    const first = who.map((id) => nameOf(id).split(/\s+/)[0]);
    const label = first.length === 1 ? `${first[0]} is typing` : first.length === 2 ? `${first[0]} and ${first[1]} are typing` : `${first.length} people are typing`;
    const p = member(who[0]) || { id: who[0], name: nameOf(who[0]) };
    return `<div class="msg typing" role="status">${avatar(p, "sm")}<div class="body"><div class="bubble dots" aria-hidden="true"><i></i><i></i><i></i></div><span class="state">${esc(label)}</span></div></div>`;
  }
  function feed(chs, emptyText) {
    const list = S.messages.filter((m) => chs.includes(m.ch));
    const pend = S.outbox.filter((o) => chs.includes(o.channel));
    const dots = typingHtml(chs);
    if (!list.length && !pend.length) return `<div class="empty"><p>${emptyText}</p></div>${dots ? `<div class="msgs">${dots}</div>` : ""}`;
    let out = "", day = "", prev = null;
    list.forEach((m, i) => {
      const d = fmtDay(m.ts);
      if (d !== day) { out += `<p class="daymark"><b>${d}</b> ${fmtTime(m.ts)}</p>`; day = d; prev = null; }
      out += msgHtml(m, prev, list[i + 1]); prev = m;
    });
    for (const o of pend) out += pendingHtml(o);
    return `<div class="msgs">${out}${dots}</div>`;
  }
  let pill = 0, seenSeq = 0, stuck = true;
  const pillHtml = () => pill ? `<button type="button" class="newpill" data-act="to-bottom">${pill > 1 ? pill + " new messages" : "New message"} ↓</button>` : "";
  const chatArea = (chs, emptyText) => `<div class="scrollwrap"><div class="scroll" id="scroller">${feed(chs, emptyText)}</div>${pillHtml()}</div>`;

  function banners() {
    let b = "";
    if (!S.online) b += `<div class="banner warn"><span class="grow">No signal right now. ${S.outbox.length ? `${S.outbox.length} message${S.outbox.length > 1 ? "s" : ""} will send when you're back.` : "New messages will show when you're back."}</span></div>`;
    else if (S.outbox.length) b += `<div class="banner"><span class="grow">Sending ${S.outbox.length} message${S.outbox.length > 1 ? "s" : ""}…</span></div>`;
    if (S.alerts !== "on" && !S.read.alertsDismissed && tabs().some(([t]) => t === view())) {
      const ios = isIOS() && !isStandalone();
      b += `<div class="banner nudge"><span class="bi" aria-hidden="true">${ICON.bell}</span><span class="grow">${ios ? "<b>Get notified about new messages.</b> Add Show Chat to your Home Screen first." : "<b>Turn on notifications</b> so you never miss a buyer or a message."}</span><button data-act="alerts-banner">${ios ? "Show me" : "Turn on"}</button><button data-act="alerts-dismiss" aria-label="Dismiss">✕</button></div>`;
    }
    return b;
  }
  function pinnedHtml() {
    const since = Date.now() - 24 * 3600e3;
    const p = [...S.messages].reverse().find((m) => m.ch === "ann" && m.meta && m.meta.urgent && m.ts > since);
    if (!p || (S.read.pin || 0) >= p.seq) return "";
    return `<button class="pinned" data-act="unpin" data-seq="${p.seq}"><span class="pl"><span>Pinned · from the director</span><span>Tap to dismiss</span></span><span class="ptx">${linkify(p.body)}</span></button>`;
  }
  function tabsHtml(cur) {
    // Each tab shows how many unread messages it holds, and clears once they're read.
    const badge = { group: unread("group"), dms: unreadPrefix("dm:"), groups: unreadGroups(), buyers: unreadPrefix("buy:"), feed: newComments() + (isDirector() ? S.held.length : 0) };
    return tabBar(tabs().map(([v, l]) => [v, l, badge[v] || 0]), cur);
  }
  function topBar(title, extra = "") {
    const artists = S.members.filter((m) => m.role === "artist").length;
    const sub = !title || title === S.show.name ? [`${artists} artist${artists === 1 ? "" : "s"}`, S.show.venue, S.show.dates] : [S.show.name];
    return `<div class="appbar large"><div class="grow"><div class="sub">${esc(sub.filter(Boolean).join(" · "))}</div><h2>${esc(title || S.show.name)}</h2></div>
      ${extra}<button class="iconbtn" data-go="people" aria-label="Who's here">${ICON.people}</button>
      <button class="iconbtn" data-go="me" aria-label="Your profile and settings">${S.me.photo ? avatar(S.me, "xs") : ICON.gear}</button></div>`;
  }
  const backLabel = () => ({ group: "Show", dms: "DMs", groups: "Groups", buyers: "Buyers", visitors: "Visitors", feed: "Gallery", notes: "Notes" }[navStack.length ? navStack[navStack.length - 1] : parentOf(view())] || "Back");
  function subBar(title, sub, extra = "") {
    return `<div class="appbar nav"><button class="backbtn" data-act="back" aria-label="Back">${ICON.back}<span>${esc(backLabel())}</span></button><div class="grow"><h2>${title}</h2>${sub ? `<div class="sub">${sub}</div>` : ""}</div><div class="navx">${extra}</div></div>`;
  }
  function composer(ch, placeholder, { refer = false, announce = false } = {}) {
    return `<form class="composer" data-compose="${esc(ch)}">
      ${refer ? `<button class="refbtn" type="button" data-go="refer">${ICON.refer}Refer</button>` : ""}
      ${announce ? `<button class="refbtn ann" type="button" data-go="ann">${ICON.megaphone}Announce</button>` : ""}
      <button class="photobtn" type="button" data-act="photo" aria-label="Send a photo">${PHOTO_ICON}</button>
      <div class="pill"><textarea class="input" rows="1" id="compose-input" data-draft="c:${esc(ch)}" placeholder="${esc(placeholder)}" aria-label="Message" enterkeyhint="send"></textarea>
      <button class="send" type="submit" aria-label="Send">${ICON.send}</button></div></form>`;
  }

  // Show tab: the whole show's chat, with the director's announcements in it.
  function vGroup() {
    markRead("group");
    const open = S.show.artistsPost !== false;
    const foot = isDirector() ? composer("group", "Message everyone at the show", { announce: true })
      : open ? composer("group", "Message the show", { refer: true })
      : `<div class="composer readonly"><button class="refbtn" type="button" data-go="refer">${ICON.refer}Refer</button><span class="grow small">Only the show director posts here. Use DMs or Groups to talk with other artists.</span></div>`;
    return `<section class="screen root">${topBar(S.show.name)}${banners()}${setupCard()}${pinnedHtml()}
      ${chatArea(["group", "ann"], open ? "Say hello to the other exhibitors." : "Announcements from the show director show up here.")}
      ${foot}${tabsHtml("group")}</section>`;
  }
  function convoRow(go, av, title, tag, last, pv, n) {
    return `<button class="convo ${n ? "unread" : ""}" data-go="${esc(go)}">${av}<span class="who"><span class="top"><span class="nm">${title}</span>${tag}${last ? `<span class="time">${fmtShort(last.ts)}</span>` : ""}</span><span class="pv">${esc(pv)}</span></span>${n ? `<span class="badge">${n}</span>` : ""}</button>`;
  }
  // DMs tab: one-to-one conversations, newest first, then everyone you haven't messaged yet.
  function vDMs() {
    const dq = (S.dmq || "").trim().toLowerCase();
    const rows = S.members.filter((m) => m.id !== S.me.id && (!dq || (m.name + " " + (m.booth || "") + " " + (m.medium || "")).toLowerCase().includes(dq))).map((m) => { const ch = dmCh(m.id); return { m, ch, last: lastIn(ch), n: unread(ch) }; });
    const talking = rows.filter((r) => r.last).sort((a, b) => b.last.seq - a.last.seq);
    const rest = rows.filter((r) => !r.last).sort((a, b) => a.m.name.localeCompare(b.m.name));
    const row = ({ m, last, n }) => convoRow("dm:" + m.id, avatar(m), esc(m.name), boothTag(m), last, last ? preview(last) : m.role === "director" ? "Show director" : m.medium || "Say hello", n);
    const refer = isDirector() ? "" : `<button class="galrow" data-go="refer"><span class="grow"><b>Send a buyer to another artist</b><span class="small">They get an alert and it shows in your DMs with them</span></span><span aria-hidden="true">›</span></button>`;
    const others = S.members.length - 1;
    return `<section class="screen root">${topBar("Messages", `<button class="iconbtn" data-act="dm-new" aria-label="New message">${ICON.compose}</button>`)}${banners()}
      <div class="scroll">${others > 3 || dq ? `<div class="searchbar"><span aria-hidden="true">${ICON.search}</span><input class="input" id="dm-q" data-draft="dmq" type="search" placeholder="Search by name, booth or medium" autocomplete="off" aria-label="Search people"></div>` : ""}${dq ? "" : refer}${talking.map(row).join("")}${rest.length && talking.length ? `<p class="listlabel">${dq ? "Others" : "Everyone else"}</p>` : ""}${rest.map(row).join("")}
        ${rows.length ? "" : dq ? `<div class="empty"><p>No one matches “${esc(S.dmq)}”.</p></div>` : `<div class="empty"><p>No one else has joined yet. Share the show code ${esc(code)}.</p></div>`}</div>${tabsHtml("dms")}</section>`;
  }
  function groupAv(g) {
    const others = g.members.filter((id) => id !== S.me.id).map(member).filter(Boolean).slice(0, 2);
    return `<span class="avstack" aria-hidden="true">${others.map((m) => avatar(m)).join("")}</span>`;
  }
  const groupNames = (g) => g.members.map((id) => (id === S.me.id ? "You" : (member(id) || {}).name || "")).filter(Boolean).map((n) => n.split(/\s+/)[0]).join(", ");
  // Groups tab: chats with only the people their creator added.
  function vGroups() {
    const rows = S.groups.map((g) => { const ch = "g:" + g.id; return { g, last: lastIn(ch), n: unread(ch) }; })
      .sort((a, b) => (b.last ? b.last.seq : 0) - (a.last ? a.last.seq : 0) || b.g.created - a.g.created);
    return `<section class="screen root">${topBar("Groups")}${banners()}
      <div class="scroll"><button class="galrow" data-go="newgroup"><span class="grow"><b>New group</b><span class="small">Pick who's in it. Only they see it.</span></span><span aria-hidden="true">+</span></button>
        ${rows.length ? rows.map(({ g, last, n }) => convoRow("g:" + g.id, groupAv(g), esc(g.name), `<span class="pill">${g.members.length}</span>`, last, last ? preview(last) : groupNames(g), n)).join("")
          : `<div class="empty"><p>No groups yet. Start one with just the people you pick, like your aisle or the artists sharing a van.</p></div>`}</div>${tabsHtml("groups")}</section>`;
  }
  function vGroupChat(gid) {
    const g = groupOf(gid);
    if (!g) return vGone(S.synced ? "You're not in that group any more." : "Opening the group…");
    const ch = "g:" + gid;
    markRead(ch);
    return `<section class="screen">${subBar(esc(g.name), esc(`${g.members.length} people: ${groupNames(g)}`), `<button class="iconbtn" data-go="ginfo:${esc(gid)}" aria-label="Group details">${ICON.info}</button>`)}${banners()}
      ${chatArea([ch], "Only the people in this group see these messages.")}${composer(ch, "Message " + g.name)}</section>`;
  }
  function pickRow(m, on, attr) {
    return `<button type="button" class="choice pick" role="checkbox" aria-checked="${on}" ${attr}="${esc(m.id)}">${avatar(m, "sm")}<span class="who"><span class="nm">${esc(m.name)}</span><br><span class="md">${esc(m.role === "director" ? "Show director" : m.medium || "")}</span></span>${boothTag(m)}<span class="tick" aria-hidden="true">${on ? "✓" : ""}</span></button>`;
  }
  function vGroupInfo(gid) {
    const g = groupOf(gid);
    if (!g) return vGone(S.synced ? "You're not in that group any more." : "Opening the group…");
    const mine = g.creator === S.me.id, creator = member(g.creator);
    const inG = new Set(g.members);
    const people = g.members.map(member).filter(Boolean);
    const others = S.members.filter((m) => !inG.has(m.id));
    const n = S.gadd.filter((id) => !inG.has(id)).length;
    return `<section class="screen">${subBar("Group details", esc(g.name))}
      <div class="scroll"><div class="pad">
        ${mine ? `<form class="card" id="grename-form" data-gid="${esc(gid)}"><h3>Group name</h3><div class="inline"><input class="input" id="g-name" data-draft="gname:${esc(gid)}" value="${esc(g.name)}" maxlength="40" required aria-label="Group name"><button class="btn small ghost">Rename</button></div></form>` : ""}
        <div class="card"><h3>${people.length} people</h3><p class="small">Only these people see the group's messages. ${mine ? "You started it, so you choose who's in it." : `${esc(creator ? creator.name : "The person who started it")} chooses who's in it.`}</p>
          <div>${people.map((m) => `<div class="person">${avBtn(m)}<button type="button" class="who plain" data-profile="${esc(m.id)}"><span class="nm">${esc(m.name)} ${boothTag(m)}${m.id === S.me.id ? `<span class="you">you</span>` : ""}${m.id === g.creator ? `<span class="you">started it</span>` : ""}</span><span class="md">${esc(m.role === "director" ? "Show director" : m.medium || "")}</span></button>${mine && m.id !== S.me.id ? `<button class="btn small ghost" data-act="g-remove" data-id="${esc(m.id)}" data-gid="${esc(gid)}">Remove</button>` : ""}</div>`).join("")}</div>
        </div>
        ${mine && others.length ? `<div class="card"><h3>Add people</h3><div class="choices">${others.map((m) => pickRow(m, S.gadd.includes(m.id), "data-gadd")).join("")}</div><button class="btn" data-act="g-add" data-gid="${esc(gid)}" ${n ? "" : "disabled"}>${n ? `Add ${n} to the group` : "Pick people to add"}</button></div>` : ""}
        <button class="btn danger" data-act="g-leave" data-gid="${esc(gid)}">Leave this group</button>
      </div></div></section>`;
  }
  function vNewGroup() {
    const q = (S.ng.q || "").toLowerCase();
    const all = S.members.filter((m) => m.id !== S.me.id);
    const list = all.filter((m) => !q || S.ng.picked.includes(m.id) || (m.name + " " + (m.medium || "") + " " + (m.booth || "")).toLowerCase().includes(q));
    const n = S.ng.picked.length;
    return `<section class="screen">${subBar("New group", "Only the people you add see it")}
      <div class="scroll"><form class="pad" id="newgroup-form">
        <div class="field"><label class="label" for="ng-name">Group name (optional)</label><input class="input" id="ng-name" data-draft="ngname" maxlength="40" placeholder="Aisle C, van to Wynwood…"></div>
        <div class="field"><label class="label" for="ng-q">Who's in it?</label><input class="input" id="ng-q" data-draft="ngq" placeholder="Search by name, booth or medium" autocomplete="off">
          <div class="choices">${list.map((m) => pickRow(m, S.ng.picked.includes(m.id), "data-gpick")).join("") || `<p class="hint">${all.length ? "No one matches." : "No one else has joined yet."}</p>`}</div></div>
        <button class="btn" ${n ? "" : "disabled"}>${n ? `Start the group with ${n} ${n === 1 ? "person" : "people"}` : "Pick at least one person"}</button>
        <p class="hint">You can add or remove people later. Everyone you add gets an alert.</p>
      </form></div></section>`;
  }
  function vDM(other) {
    const m = member(other);
    if (!m) return vGone("That person isn't in the show any more.");
    const ch = dmCh(other);
    markRead(ch);
    return `<section class="screen">${subBar(esc(m.name), [m.role === "director" ? "Show director" : m.booth ? "Booth " + esc(m.booth) : "", m.private ? "" : esc(m.medium)].filter(Boolean).join(" · "), avBtn(m, "sm"))}${banners()}
      ${chatArea([ch], `Only you and ${esc(m.name)} see this conversation.`)}${composer(ch, "Message " + m.name)}</section>`;
  }
  function vProfile(id) {
    const m = member(id);
    if (!m) return vGone("That person isn't in the show any more.");
    const me = id === S.me.id, hidden = m.private && !me && !isDirector();
    const pic = m.photo ? `<button type="button" class="profphoto" data-photo="${esc(imgUrl(code, m.photo))}" aria-label="Open ${esc(m.name)}'s photo">${avatar(m, "xl")}</button>` : avatar(m, "xl");
    return `<section class="screen">${subBar(me ? "Your profile" : "Profile", "")}
      <div class="scroll"><div class="pad">
        <div class="prof">${pic}<h3>${esc(m.name)}</h3><div class="md">${boothTag(m)}${!hidden && m.medium ? `<span>${esc(m.medium)}</span>` : ""}</div></div>
        ${hidden ? `<p class="hint center">This profile is private.</p>` : `
          ${m.bio ? `<p class="bio">${linkify(m.bio)}</p>` : ""}
          ${m.instagram ? `<div class="btnrow center"><a class="btn small ghost" href="https://instagram.com/${encodeURIComponent(m.instagram)}" target="_blank" rel="noopener">@${esc(m.instagram)} on Instagram</a></div>` : ""}
          ${m.private ? `<p class="small center">${me ? "Your profile is private. Other artists see only your name and photo." : "Private profile. Other artists see only the name and photo."}</p>` : ""}`}
        ${me ? `<button class="btn ghost" data-go="me">Edit your profile</button>` : `<button class="btn" data-go="dm:${esc(m.id)}">Message ${esc(m.name.split(/\s+/)[0])}</button>`}
      </div></div></section>`;
  }
  function vBuyers() {
    if (S.me.role === "artist" && S.news === undefined) { S.news = null; setTimeout(loadNews, 0); }
    if (S.me.role === "artist" && (!S.ins || Date.now() - (S.insAt || 0) > 60000)) setTimeout(loadIns, 0);
    const rows = S.buyers.map((b) => {
      const ch = "buy:" + b.id;
      return { b, last: lastIn(ch), n: unread(ch) };
    }).sort((a, b) => (b.last ? b.last.seq : 0) - (a.last ? a.last.seq : 0));
    const g = S.gallery, ng = g.booth.length + g.pieces.length;
    const galRow = `<button class="galrow" data-go="booth"><span class="grow"><b>Booth and pieces</b><span class="small">${ng ? esc(galSummary().replace("On your QR page now: ", "On your QR page: ")) : "Add photos so buyers can tap a piece to ask about it"}</span></span><span aria-hidden="true">›</span></button>`;
    return `<section class="screen root">${topBar("Buyers")}${banners()}
      <div class="scroll">${galRow}${holdsRow()}${commentsRow()}${notesRow()}${insightsRow()}${newsRow()}${rows.length ? rows.map(({ b, last, n }) => `<button class="convo ${n ? "unread" : ""}" data-go="buy:${b.id}">${avatar({ id: b.id, name: b.name || "Visitor" })}<span class="who"><span class="top"><span class="nm">${esc(b.name || "Visitor")}</span>${b.phone ? `<span class="pill">Text</span>` : b.email ? `<span class="pill">Email</span>` : ""}${last ? `<span class="time">${fmtShort(last.ts)}</span>` : ""}</span><span class="pv">${last ? esc((last.from === S.me.id ? "You: " : "") + (last.body || (last.meta && last.meta.img ? "Photo" : ""))) : ""}</span></span>${n ? `<span class="badge">${n}</span>` : ""}</button>`).join("")
        : `<div class="empty"><p>When a buyer scans your QR card and sends a message, it shows up here.</p><a class="btn small" href="/s/${esc(code)}/cards?only=me">${ICON.qr} Your QR card</a></div>`}</div>${tabsHtml("buyers")}</section>`;
  }
  function vBuyer(bid) {
    const b = buyer(bid);
    if (!b) return vGone("That conversation isn't here.");
    const ch = "buy:" + bid;
    markRead(ch);
    const tel = b.phone.replace(/[^\d+]/g, "");
    const contact = (b.phone ? `<a href="sms:${esc(tel)}">Text ${esc(b.phone)}</a><a href="tel:${esc(tel)}">Call</a>` : "") + (b.email ? `<a href="mailto:${esc(b.email)}">Email ${esc(b.email)}</a>` : "");
    const movedLabel = { text: "text", email: "email", instagram: "Instagram" }[b.moved];
    const autoMail = !!(S.show.mail && b.email);
    const canSend = (b.moved === "text" && b.phone) || (b.moved === "email" && b.email && !autoMail);
    const moved = b.moved ? `<div class="followup"><span><b>${esc(b.name || "This buyer")} wants to carry on by ${movedLabel}.</b> ${canSend ? "Send them the whole conversation from your phone in one tap:" : b.moved === "email" && autoMail ? "Show Chat emailed them the conversation, and your replies here go to their email too." : b.moved === "instagram" ? `Look for their message in your Instagram DMs${S.me.instagram ? "" : " (add your Instagram handle under You so buyers can find you)"}.` : "They didn't leave the details for that, so reply here."}</span>${canSend ? `<div class="btnrow"><button class="btn small" data-act="send-thread" data-id="${esc(bid)}" data-via="${b.moved}">${b.moved === "text" ? "Text" : "Email"} the whole conversation</button></div>` : ""}</div>` : "";
    let follow = "";
    if (S.followup && S.followup.bid === bid && (b.phone || (b.email && !autoMail))) {
      const msg = `${S.followup.text}\n\n— ${S.me.name}${S.me.booth ? ", Booth " + S.me.booth : ""}, ${S.show.name}\nKeep chatting here: ${buyerLink(b)}`;
      follow = `<div class="followup"><span>${autoMail ? `Emailed to ${esc(b.name || "them")}. ` : ""}Also send it by ${b.phone ? "text" : "email"} so they see it right away:</span><div class="btnrow">
        ${b.phone ? `<a class="btn small" href="sms:${esc(tel)}?&body=${encodeURIComponent(msg)}" data-act="followed">Text it</a>` : ""}
        ${b.email && !autoMail ? `<a class="btn small ${b.phone ? "ghost" : ""}" href="mailto:${esc(b.email)}?subject=${encodeURIComponent("Your message at " + S.show.name)}&body=${encodeURIComponent(msg)}" data-act="followed">Email it</a>` : ""}
        <button class="btn small ghost" data-act="followed">Skip</button></div></div>`;
    }
    return `<section class="screen">${subBar(esc(b.name || "Visitor"), "Buyer · from your QR card")}
      <div class="contactbar">${contact || `<span class="none">No phone or email. They see your reply when they come back to the page.</span>`}${noteLink("buyer", bid)}<a href="#" data-act="copy-buyer" data-id="${esc(bid)}">Copy their chat link</a>${b.phone && !b.moved ? `<a href="#" data-act="send-thread" data-id="${esc(bid)}" data-via="text">Text them the whole chat</a>` : ""}</div>${banners()}${moved}
      ${chatArea([ch], "")}${follow}${composer(ch, "Reply to " + (b.name || "this buyer"))}</section>`;
  }
  function vGone(text) {
    return `<section class="screen">${subBar("Not found", "")}<div class="empty"><p>${esc(text)}</p></div></section>`;
  }
  // The director's announcement screen, opened from the Show tab.
  function vAnn() {
    const list = S.messages.filter((m) => m.ch === "ann").reverse();
    const pend = S.outbox.filter((o) => o.channel === "ann");
    const n = S.ann.artists;
    return `<section class="screen">${subBar("Announcement", "Every artist gets an alert. It shows in the Show tab.")}${banners()}
      <div class="scroll"><div class="pad">
        ${pend.map((o) => `<div class="ann-item ${o.meta.urgent ? "urgent" : ""}"><div class="ah"><span class="kind">${o.meta.urgent ? "Urgent" : "Announcement"}</span><span>${S.online ? "Sending…" : "Waiting for signal"}</span></div><div class="tx">${esc(o.body)}</div></div>`).join("")}
        ${list.length ? list.map((m) => `<div class="ann-item ${m.meta && m.meta.urgent ? "urgent" : ""}"><div class="ah"><span class="kind">${m.meta && m.meta.urgent ? "Urgent, pinned" : "Announcement"}</span><span class="time">${fmtDay(m.ts)} ${fmtTime(m.ts)}</span></div><div class="tx">${linkify(m.body)}</div><div class="seen">Reached ${S.ann.delivered[m.seq] ?? 0} of ${n} artists' phones</div>${rx(m)}</div>`).join("") : pend.length ? "" : `<p class="hint">Announcements go one way, from you to every exhibitor, with an alert. Urgent ones stay pinned at the top of the Show tab for a day.</p>`}
      </div></div>
      <form class="sticky-foot" id="ann-form"><label class="label" for="ann-msg">New announcement</label>
        <textarea class="textarea" id="ann-msg" data-draft="ann" style="min-height:70px" placeholder="Load-out starts at 5pm Sunday…" required></textarea>
        <div class="chips"><button type="button" class="chip" data-urgent="0" aria-pressed="${!S.annUrgent}">Info</button><button type="button" class="chip urgent" data-urgent="1" aria-pressed="${S.annUrgent}">Urgent, pin it</button></div>
        <div class="chips" role="radiogroup" aria-label="Who gets it"><button type="button" class="chip" data-annvis="0" aria-pressed="${!S.annVisitors}">Exhibitors</button><button type="button" class="chip" data-annvis="1" aria-pressed="${S.annVisitors}">Exhibitors and visitors</button></div>
        ${S.annVisitors ? `<p class="small">Visitors see it at the top of the visitor app, and get a notification if they turned on show news.</p>` : ""}
        <button class="btn">Send to ${S.annVisitors ? "everyone" : `all ${n} exhibitor${n === 1 ? "" : "s"}`}</button></form></section>`;
  }
  function vRefer() {
    const q = S.refer.q.toLowerCase();
    const opts = S.members.filter((m) => m.id !== S.me.id && m.role === "artist" && (!q || (m.name + " " + m.medium + " " + m.booth).toLowerCase().includes(q)));
    return `<section class="screen">${subBar("Refer a buyer", "They get a heads-up right away")}
      <div class="scroll"><form class="pad" id="refer-form">
        <div class="field"><label class="label" for="ref-q">Who should they go see?</label>
          <input class="input" id="ref-q" data-draft="refq" placeholder="Search by name, booth or medium" autocomplete="off">
          <div class="choices" role="radiogroup" aria-label="Artist">${opts.map((m) => `<button type="button" class="choice" role="radio" aria-checked="${S.refer.to === m.id}" data-to="${m.id}">${avatar(m, "sm")}<span class="who"><span class="nm">${esc(m.name)}</span><br><span class="md">${esc(m.medium || "")}</span></span>${boothTag(m)}</button>`).join("") || `<p class="hint">No other artists match.</p>`}</div></div>
        <div class="field"><label class="label" for="ref-note">What are they looking for?</label><textarea class="textarea" id="ref-note" data-draft="refnote" placeholder="Wants a large abstract floral, around 40×40 in…"></textarea></div>
        <div class="field"><p class="label">Where's the buyer now?</p><div class="chips">${["Walking over now", "Coming by later", "Took your card"].map((s) => `<button type="button" class="chip" data-status="${s}" aria-pressed="${S.refer.status === s}">${s}</button>`).join("")}</div></div>
        <button class="btn ref" ${S.refer.to ? "" : "disabled"}>Send heads-up</button>
        <p class="hint">It goes to them as an alert and shows in your DMs with them.</p>
      </form></div></section>`;
  }
  function vPeople() {
    const dir = isDirector();
    return `<section class="screen">${subBar("Who's here", `${S.members.length} at the show`)}
      <div class="scroll"><div class="pad" style="gap:0">
        ${S.members.map((m) => `<div class="person"><button class="person" style="border:0;padding:0" data-go="p:${m.id}">${avatar(m)}<span class="who"><span class="nm">${esc(m.name)} ${boothTag(m)}${m.id === S.me.id ? `<span class="you">you</span>` : ""}${m.private && m.id !== S.me.id ? `<span class="you">private</span>` : ""}</span><span class="md">${esc([m.medium, m.instagram ? "@" + m.instagram : ""].filter(Boolean).join(" · ") || (m.role === "director" ? "Show director" : ""))}</span></span></button>
          ${dir && m.id !== S.me.id ? `<button class="btn small ghost" data-act="link" data-id="${m.id}">Sign-in link</button>` : ""}</div>`).join("")}
        ${dir ? `<form class="card" id="add-form" style="margin-top:18px"><h3>Add someone yourself</h3><p class="hint">Creates their account and gives you a sign-in link to text them. Or just share the show code ${esc(code)}.</p>
          <div class="row2"><input class="input" id="add-name" placeholder="Name" required maxlength="60"><input class="input" id="add-booth" placeholder="Booth" maxlength="12"></div>
          <label class="hint" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="add-dir"> Co-organizer (can post announcements)</label>
          <button class="btn">Add and get link</button></form>` : ""}
      </div></div></section>`;
  }
  function vMe() {
    const me = S.me, dir = isDirector();
    const ios = isIOS() && !isStandalone();
    return `<section class="screen">${subBar("You", esc(S.show.name))}
      <div class="scroll"><div class="pad">
        ${location.hash === "#welcome" || view() === "welcome" ? "" : ""}
        <form class="card" id="me-form"><h3>Your profile</h3>
          <div class="photorow">${avatar(me, "lg")}<div class="btnrow"><button type="button" class="btn small ghost" data-act="me-photo">${me.photo ? "Change photo" : "Add a photo"}</button>${me.photo ? `<button type="button" class="linkbtn" data-act="me-photo-del">Remove</button>` : ""}</div></div>
          <div class="field"><label class="label" for="me-name">Name</label><input class="input" id="me-name" data-draft="me:name" value="${esc(me.name)}" maxlength="60" required></div>
          <div class="row2"><div class="field"><label class="label" for="me-booth">Booth</label><input class="input" id="me-booth" data-draft="me:booth" value="${esc(me.booth || "")}" maxlength="12"></div>
          <div class="field"><label class="label" for="me-ig">Instagram</label><input class="input" id="me-ig" data-draft="me:ig" value="${esc(me.instagram ? "@" + me.instagram : "")}" maxlength="60" autocapitalize="none" placeholder="@yourname"></div></div>
          <div class="field"><label class="label" for="me-medium">What you make</label><input class="input" id="me-medium" data-draft="me:medium" value="${esc(me.medium || "")}" maxlength="80"></div>
          <div class="field"><label class="label" for="me-bio">About you</label><textarea class="textarea" id="me-bio" data-draft="me:bio" maxlength="300" placeholder="A line or two about your work">${esc(me.bio || "")}</textarea></div>
          <div class="field"><label class="label" for="me-circle">Your collector circle sign-up (optional)</label><input class="input" id="me-circle" type="url" inputmode="url" maxlength="200" placeholder="https://yoursite.com/circle" value="${esc(me.circleUrl || "")}"><p class="small">Visitors who follow you see a link to join it.</p></div>
          ${me.role === "director" ? "" : `<div class="field"><span class="label">Site pings</span><p class="small">Let "Ping me now" on your own website ring through to this phone. Make a link, then paste it in Studio → Site → Ping now. A new link stops the old one.</p><button type="button" class="btn ghost small" data-ping-key>Make my site ping link</button><input class="input" id="me-ping" readonly hidden aria-label="Your site ping link"></div>`}
          <label class="check"><input type="checkbox" id="me-private" ${me.private ? "checked" : ""}> Keep my profile private</label>
          <p class="small" style="margin-top:-4px">Other artists then see only your name and photo when they tap it. The show director still sees your full profile, and your QR page for buyers stays the same.</p>
          ${me.role === "artist" ? `<p class="label" style="margin-top:4px">How buyers can reach you outside the app (optional)</p>
          <div class="row2"><div class="field"><label class="label" for="me-phone">Phone for texts</label><input class="input" id="me-phone" data-draft="me:phone" type="tel" value="${esc(me.phone || "")}" maxlength="30" autocomplete="tel"></div>
          <div class="field"><label class="label" for="me-email">Email</label><input class="input" id="me-email" data-draft="me:email" type="email" value="${esc(me.email || "")}" maxlength="120" autocomplete="email"></div></div>
          <p class="small">If you add these, buyers on your QR page get one-tap buttons to move the chat to text or email, with the whole conversation.${S.show.mail ? " Your email also gets buyer messages whenever alerts aren't on for this phone." : ""}</p>` : ""}
          <button class="btn ghost">Save</button></form>
        <div class="card"><h3>Notifications</h3>
          ${S.alerts === "on" ? `<p class="hint"><span class="okdot"></span> On for this phone. You'll get buyer messages, comments on your work, referrals, direct messages and announcements.</p><div class="btnrow"><button class="btn small ghost" data-act="test-alert">Send me a test notification</button></div>`
            : ios ? `<p class="hint">On iPhone, notifications work once Show Chat is on your Home Screen. It takes three taps, and you stay signed in.</p><button class="btn" data-act="install">${ICON.iosShare} Add to Home Screen</button>`
            : `<p class="hint">Get a buzz when a buyer messages you, someone comments on your work, or another artist sends you a buyer.</p><button class="btn" data-act="alerts-on">${ICON.bell} Turn on notifications</button><p class="small" id="alert-help"></p>`}
        </div>
        ${!isStandalone() && !ios ? `<div class="card"><h3>Home Screen app</h3><p class="hint">Open Show Chat from its own icon, full screen, like any other app.</p><button class="btn ghost" data-act="install">Add to Home Screen</button></div>` : ""}
        <div class="card"><h3>Sounds and look</h3>
          <label class="check"><input type="checkbox" id="me-sound" ${Sound.on ? "checked" : ""}> Play a sound when a message comes in</label>
          <p class="label" style="margin-top:6px">Light or dark</p>${themeHtml()}<p class="small">Auto follows your phone's setting.</p></div>
        ${me.role === "artist" || !dir || S.gallery.pieces.length ? `<div class="card"><h3>Booth and pieces</h3><p class="hint">${esc(galSummary())}</p><div class="btnrow"><button class="btn small" data-go="booth">${S.gallery.booth.length || S.gallery.pieces.length ? "Edit booth photos" : "Add booth photos"}</button></div></div>` : ""}
        ${me.role === "artist" || !dir ? `<div class="card"><h3>Your QR card</h3><p class="hint">Buyers scan it to message you. No app or account for them.</p><div class="btnrow"><a class="btn small" href="/s/${esc(code)}/cards?only=me">${ICON.qr} Show or print it</a><button class="btn small ghost" data-act="copy" data-text="${esc(buyerPage(me.id))}">Copy your buyer link</button></div></div>` : ""}
        ${dir ? `<div class="card tint"><h3>Invite artists</h3><p class="hint">Artists open the link, or type the code on the home page.</p>
          <div class="copyline"><code>${esc(code)}</code><button class="btn small" data-act="share-invite">Share invite</button></div>
          <div class="btnrow"><a class="btn small ghost" href="/s/${esc(code)}/cards">Print QR cards for all artists</a></div></div>
          <form class="card" id="show-form"><h3>Show details</h3>
            <input class="input" id="sh-name" value="${esc(S.show.name)}" maxlength="60" required aria-label="Show name">
            <div class="row2"><input class="input" id="sh-venue" value="${esc(S.show.venue || "")}" maxlength="120" placeholder="Venue" aria-label="Venue"><input class="input" id="sh-dates" value="${esc(S.show.dates || "")}" maxlength="80" placeholder="Dates" aria-label="Dates"></div>
            <label class="check"><input type="checkbox" id="sh-artists" ${S.show.artistsPost !== false ? "checked" : ""}> Artists can post in the Show tab</label>
            <p class="small" style="margin-top:-4px">Turn this off to make the Show tab announcements only. Artists still have DMs and Groups.</p>
            <div class="field"><label class="label" for="sh-comm">Commission the show takes on sales, % (0 if none)</label><input class="input" id="sh-comm" inputmode="decimal" value="${esc(S.show.commission || 0)}" maxlength="5"></div>
            <p class="small">With a commission, sales that artists record in Show Chat are shared with you. Without one, only sales artists choose to share.</p>
            <button class="btn ghost">Save show details</button></form>` : ""}
        <div class="card"><h3>Use another phone or computer</h3><p class="hint">This is your private sign-in link. Don't share it: anyone with it can post as you.</p><div class="btnrow"><button class="btn small ghost" data-act="copy" data-text="${esc(myLink())}">Copy my sign-in link</button></div></div>
        <button class="btn danger" data-act="leave">Sign out on this phone</button>
        <p class="small" style="text-align:center">Show Chat beta ${VERSION} · show code ${esc(code)}</p>
      </div></div></section>`;
  }
  function galSummary() {
    const g = S.gallery, nb = g.booth.length, np = g.pieces.length;
    if (!nb && !np) return "Add booth shots and a photo of each piece once you're set up. Buyers see them when they scan your card and can tap a piece to ask about it.";
    return `On your QR page now: ${nb} booth photo${nb === 1 ? "" : "s"} and ${np} piece${np === 1 ? "" : "s"}.`;
  }
  function galStateText() {
    return { uploading: "Adding the photo…", pending: "Saving…", saving: "Saving…", saved: "Saved. Buyers see this now.", error: "Not saved yet. It saves by itself when you have signal." }[S.galState] || "";
  }
  function vBooth() {
    const g = S.gallery;
    const tile = (x, act, i) => `<div class="galtile"><button type="button" class="galimg" data-photo="${esc(imgUrl(code, x.img))}" aria-label="Open photo"><img src="${esc(imgUrl(code, x.thumb || x.img))}" alt="" loading="lazy"></button><button type="button" class="galx" data-act="${act}" data-i="${i}" aria-label="Remove this photo">✕</button></div>`;
    return `<section class="screen">${subBar("Booth and pieces", "What buyers see when they scan your card")}
      <div class="scroll"><div class="pad">
        <p class="hint">Take these once your booth is set up. They show at the top of your QR page, and a buyer can tap a piece to ask you about it.</p>
        <div class="card"><h3>Booth shots</h3><p class="small">Up to 8. Put a wide one of the whole booth first.</p>
          <div class="galgrid">${g.booth.map((x, i) => tile(x, "gal-del-shot", i)).join("")}${g.booth.length < 8 ? `<button type="button" class="galadd" data-act="gal-add-shot">+ Add a booth photo</button>` : ""}</div></div>
        <div class="card"><h3>Pieces</h3><p class="small">One photo per piece. A title and price help, and you can mark a piece sold.</p>
          ${g.pieces.map((pc, i) => `<div class="pieceedit">
            <button type="button" class="pthumb" data-photo="${esc(imgUrl(code, pc.img))}" aria-label="Open photo"><img src="${esc(imgUrl(code, pc.thumb || pc.img))}" alt="" loading="lazy"></button>
            <div class="pfields">
              <input class="input" data-pf="title" data-i="${i}" value="${esc(pc.title)}" maxlength="60" placeholder="Title" aria-label="Title">
              <div class="row2"><input class="input" data-pf="price" data-i="${i}" value="${esc(pc.price)}" maxlength="30" placeholder="Price" aria-label="Price"><input class="input" data-pf="note" data-i="${i}" value="${esc(pc.note)}" maxlength="120" placeholder="Size or note" aria-label="Size or note"></div>
              <div class="prow"><label class="check"><input type="checkbox" data-pf="sold" data-i="${i}" ${pc.sold ? "checked" : ""}> Sold</label><button type="button" class="linkbtn" data-act="gal-del-piece" data-i="${i}">Remove</button></div>
            </div></div>`).join("")}
          ${g.pieces.length < 40 ? `<button type="button" class="btn ghost" data-act="gal-add-piece">${PHOTO_ICON} Add a piece</button>` : ""}
        </div>
        <p class="small" id="gal-state" aria-live="polite">${galStateText()}</p>
        <div class="btnrow"><a class="btn small ghost" href="/b/${esc(code)}/${esc(S.me.id)}" target="_blank" rel="noopener">Preview your buyer page</a></div>
      </div></div></section>`;
  }
  const setGalState = (st) => { S.galState = st; const el = $("#gal-state"); if (el) el.textContent = galStateText(); };
  let galTimer = null, galRev = 0, galTries = 0;
  function galQueue() { S.galDirty = true; galRev++; setGalState("pending"); clearTimeout(galTimer); galTimer = setTimeout(galSave, 700); }
  async function galSave() {
    clearTimeout(galTimer);
    S.galDirty = true;
    const rev = galRev;
    setGalState("saving");
    const r = await api(`/show/${code}/gallery`, { method: "POST", token, body: S.gallery });
    if (r.ok) {
      galTries = 0;
      // Keep anything typed while the save was on its way; the next save sends it.
      if (rev === galRev) { S.gallery = r.data.gallery; S.galDirty = false; setGalState("saved"); }
      save();
      return;
    }
    if (r.status === 401) return signedOut();
    if (r.status === 0 || r.status >= 500 || r.status === 429) { setGalState("error"); galTimer = setTimeout(galSave, retryDelay(galTries++)); return; }
    setGalState(""); toast(r.data.error || "Couldn't save your booth photos.");
  }
  async function galAdd(kind) {
    const ph = await pickPhotoPair();
    if (!ph) return;
    setGalState("uploading");
    const [a, b] = await Promise.all([uploadPhoto(code, token, ph.full), uploadPhoto(code, token, ph.thumb)]);
    if (!a.ok || !b.ok) {
      setGalState("");
      toast(a.status === 0 || b.status === 0 ? "No signal right now. Add the photo again when you're connected." : (a.data.error || b.data.error || "That photo couldn't be added."));
      return;
    }
    const item = { img: a.data.id, thumb: b.data.id };
    if (kind === "shot") S.gallery.booth.push(item);
    else S.gallery.pieces.push({ id: "p" + uid().replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 10), ...item, title: "", price: "", note: "", sold: false });
    galRev++;
    render();
    if (kind === "piece") { const el = $$('[data-pf="title"]').pop(); if (el) el.focus(); }
    await galSave();
  }
  app.addEventListener("input", (e) => {
    const f = e.target.dataset && e.target.dataset.pf;
    if (!f || f === "sold") return;
    const pc = S.gallery.pieces[Number(e.target.dataset.i)];
    if (pc) { pc[f] = e.target.value; galQueue(); }
  });
  app.addEventListener("change", async (e) => {
    const pref = e.target.dataset && e.target.dataset.pref;
    if (pref) {
      const r = await api(`/show/${code}/me`, { method: "POST", token, body: { [pref]: e.target.checked } });
      if (!r.ok) { e.target.checked = !e.target.checked; return toast(r.data.error || "Couldn't save. Check your signal."); }
      S.me = r.data.me; save(); toast("Saved"); return;
    }
    if (!(e.target.dataset && e.target.dataset.pf === "sold")) return;
    const pc = S.gallery.pieces[Number(e.target.dataset.i)];
    if (pc) { pc.sold = e.target.checked; galQueue(); }
  });

  // ----- visitor numbers: the artist's own, and the show's totals -----
  const money = (cents) => "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  let insBusy = false, dataBusy = false;
  async function loadIns() {
    if (insBusy) return; insBusy = true; S.insAt = Date.now();
    const r = await api(`/show/${code}/insights`, { token });
    insBusy = false;
    if (r.ok) { S.ins = r.data; S.insAt = Date.now(); if (["insights", "buyers", "holds"].includes(view())) { lastHtml = ""; render(); } }
    else if (r.status === 401) signedOut();
  }
  async function loadData() {
    if (dataBusy) { S.dataAgain = true; return; } dataBusy = true; S.dataAt = Date.now();
    const r = await api(`/show/${code}/data`, { token });
    dataBusy = false;
    if (S.dataAgain) { S.dataAgain = false; setTimeout(loadData, 0); }
    if (r.ok) { S.data = r.data; if (view() === "visitors") { lastHtml = ""; render(); } }
    else if (r.status === 401) signedOut();
  }
  function hourBars(hours) {
    if (!hours || !hours.length) return `<p class="small">Shows up once visitors start stopping by.</p>`;
    const last = hours.slice(-14), max = Math.max(...last.map((x) => x.n));
    return `<div class="bars">${last.map((x) => `<div class="barrow"><span class="bl">${esc(new Date(x.h).toLocaleString([], { weekday: "short", hour: "numeric" }))}</span><span class="bt"><span style="width:${Math.max(4, Math.round((x.n / max) * 100))}%"></span></span><span class="bn">${x.n}</span></div>`).join("")}</div>`;
  }
  const tile = (n, label) => `<div class="stat"><b>${n}</b><span>${label}</span></div>`;
  function insightsRow() {
    const i = S.ins;
    const txt = i ? (i.savers ? `${i.savers} visitor${i.savers === 1 ? "" : "s"} saved your work${i.leads.length ? ` · ${i.leads.length} want to hear from you` : ""}` : "Who saves your pieces, and visitors who want to hear from you") : "Who saves your pieces, and visitors who want to hear from you";
    return `<button class="galrow" data-go="insights"><span class="grow"><b>Visitor favorites</b><span class="small">${esc(txt)}</span></span><span aria-hidden="true">›</span></button>`;
  }
  function vInsights() {
    const i = S.ins;
    if (!i) { loadIns(); return `<section class="screen">${subBar("Visitor favorites", esc(S.show.name))}<div class="boot">Loading…</div></section>`; }
    if (Date.now() - (S.insAt || 0) > 30000) setTimeout(loadIns, 0);
    const me = S.me;
    const piecesHtml = i.pieces.length ? i.pieces.map((p) => `<div class="insrow"><img src="${esc(imgUrl(code, p.thumb))}" alt="" loading="lazy"><span class="grow"><b>${esc(p.title)}</b><span class="small">${esc([p.price, p.sold ? "Sold" : ""].filter(Boolean).join(" · "))}</span></span><span class="insn">${HEART(true)} ${p.saves}</span><span class="insn">${p.asks} ask${p.asks === 1 ? "" : "s"}</span></div>`).join("") : `<p class="small">Add piece photos so visitors can save them. <a href="#booth" data-go="booth">Add photos</a></p>`;
    const leadsHtml = i.leads.length ? i.leads.map((l) => `<div class="lead"><span class="grow"><b>${esc(l.name || "A visitor")}</b><span class="small">${[l.follows ? "Follows you" : "", l.saved.length ? `Saved ${esc(l.saved.slice(0, 4).join(", "))}${l.saved.length > 4 ? ` and ${l.saved.length - 4} more` : ""}` : ""].filter(Boolean).join(" · ")}</span></span>
        <span class="btnrow">${l.phone ? `<a class="btn small ghost" href="${esc(smsHref(l.phone, `Hi${l.name ? " " + l.name.split(/\s+/)[0] : ""}, it's ${S.me.name} from ${S.show.name}. Thanks for saving my work!`))}">Text</a>` : ""}${l.email ? `<a class="btn small ghost" href="${esc(mailHref(l.email, `From ${S.me.name} at ${S.show.name}`, `Hi${l.name ? " " + l.name.split(/\s+/)[0] : ""},\n\nThanks for saving my work at ${S.show.name}.\n\n${S.me.name}`))}">Email</a>` : ""}</span></div>`).join("") : `<p class="small">Visitors who follow you, or save your work and say yes to hearing from artists, show up here.</p>`;
    const sold = i.sales.reduce((t, x) => t + x.amount, 0);
    return `<section class="screen">${subBar("Visitor favorites", esc(S.show.name))}
      <div class="scroll"><div class="pad">
        <div class="stats">${tile(i.savers, "saved your work")}${tile(i.followers || 0, i.followers === 1 ? "follows you" : "follow you")}${tile(i.visits, "stopped by")}</div>
        ${i.rank ? `<p class="hint">You're <b>#${i.rank.place} of ${i.rank.of}</b> booths at this show for visitors saving their work. Other artists' numbers stay private.</p>` : ""}
        ${i.early ? `<div class="card tint"><p class="hint"><b>${i.early} visitor${i.early === 1 ? "" : "s"} saved your booth before you joined.</b> They're counted here now.</p></div>` : ""}
        <div class="card"><h3>Your pieces</h3><p class="small">Saves are hearts from visitors. Asks are buyer messages about the piece.</p>${piecesHtml}</div>
        <div class="card"><h3>Want to hear from you${i.leads.length ? ` (${i.leads.length})` : ""}</h3>${leadsHtml}${S.show.mail ? `<p class="small">${S.me.email ? `The morning after the show, this list comes to ${esc(S.me.email)}, with people who asked to hold a piece and buyers who messaged you.` : `Add your email under You and this list comes to you by email the morning after the show.`}</p>` : ""}</div>
        <div class="card"><h3>Busiest hours at your booth</h3>${hourBars(i.hours)}</div>
        <form class="card" id="sale-form"><h3>Record a sale</h3>
          <p class="small">${i.commission ? `${esc(S.show.name)} takes a ${i.commission}% commission, so sales you record here are shared with the show.` : i.salesShared ? "You chose to share recorded sales with the show." : "Only you see your sales unless you choose to share them below."} No payment happens here.</p>
          <select class="input" id="sale-piece" aria-label="Piece"><option value="">Something not listed</option>${i.pieces.map((p) => `<option value="${esc(p.id)}">${esc(p.title)}${p.price ? " · " + esc(p.price) : ""}</option>`).join("")}</select>
          <div class="row2"><input class="input" id="sale-amount" inputmode="decimal" placeholder="Amount, $" aria-label="Amount" required><select class="input" id="sale-source" aria-label="When"><option value="show">At the show</option><option value="after">After the show</option></select></div>
          <input class="input" id="sale-title" maxlength="60" placeholder="Title (if not listed)" aria-label="Title">
          <button class="btn ghost">Record sale</button>
          ${i.sales.length ? `<p class="label">Recorded: ${i.sales.length} · ${money(sold)}</p>${i.sales.map((x) => `<div class="insrow"><span class="grow"><b>${esc(x.title || "Sale")}</b><span class="small">${money(x.amount)} · ${x.source === "after" ? "after the show" : "at the show"} · ${fmtShort(x.created)}${x.commissionRate ? ` · ${x.commissionRate}% commission ${money(x.commission)}` : ""}</span></span><button type="button" class="linkbtn" data-act="sale-del" data-id="${esc(x.id)}">Remove</button></div>`).join("")}` : ""}
        </form>
        <div class="card"><h3>What the show sees</h3>
          <p class="small">The show sees visitor totals by booth: visits, scans and saves. It never sees your chats, your buyers or your prices${i.commission ? ", and only sees sales because it takes a commission" : ", or your sales unless you share them"}.</p>
          <label class="check"><input type="checkbox" data-pref="privateStats" ${me.privateStats ? "checked" : ""}> Keep my name out of the show's visitor report</label>
          <label class="check"><input type="checkbox" data-pref="shareStats" ${me.shareStats ? "checked" : ""}> Share my results with the show (saves, visits, top pieces)</label>
          ${i.commission ? "" : `<label class="check"><input type="checkbox" data-pref="shareSales" ${me.shareSales ? "checked" : ""}> Share my recorded sales with the show</label>`}
        </div>
      </div></div></section>`;
  }
  // After the show: visitors get their favorites, artists get their list of interested people, the morning after the last day.
  function followupCard(d, t) {
    const f = d.followup || {}, sh = d.show;
    const when = (ts) => new Date(ts).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const status = f.sentAt ? `Sent ${when(f.sentAt)}: ${f.recaps} favorites recap${f.recaps === 1 ? "" : "s"} and ${f.artists} artist list${f.artists === 1 ? "" : "s"}.`
      : !d.mailOn ? "Email is off until a sender is set up for Show Chat. Nothing is sent until then."
      : !f.at ? "Add the last day of the show to schedule it."
      : f.auto ? `Goes out by itself ${when(f.at)}.` : "Automatic sending is off. Use Send now when you're ready.";
    return `<form class="card" id="fu-form"><h3>After the show</h3>
      <p class="small">The morning after the last day: each visitor who asked gets their favorites with photos, prices and a link to message the artist (${t.recapWanted} so far), and each artist gets an email with everyone who wanted to hear from them: followers, people who asked to hold a piece, and buyers who messaged.</p>
      <div class="row2"><div class="field"><label class="label" for="fu-ends">Last day of the show</label><input class="input" id="fu-ends" type="date" value="${esc(sh.ends || "")}"></div>
        <label class="check" style="align-self:end"><input type="checkbox" id="fu-auto" ${f.auto !== false ? "checked" : ""}> Send automatically at 9 AM</label></div>
      <p class="small fu-status"><b>${esc(status)}</b></p>
      <div class="btnrow"><button class="btn small ghost">Save</button>${d.mailOn ? `<button type="button" class="btn small" data-act="followup-send">Send now</button>` : ""}</div></form>`;
  }
  // Today at the show, updating as visitors stop, save, follow and ask to hold, and as artists record shared sales.
  function liveCard(d) {
    const L = d.live; if (!L) return "";
    const x = L.today;
    const word = { visit: "a visitor stopped by", save: "someone saved their work", follow: "a new follower", sale: "a sale was recorded" };
    const where = (e) => `<span class="booth">${esc(e.booth)}</span> ${esc(e.name || "")}`;
    return `<div class="card live" id="live"><div class="livehead"><span class="livedot" aria-hidden="true"></span><h3>Live today</h3><span class="small">Updated ${esc(fmtTime(L.at))}</span></div>
      <div class="stats">${tile(x.visitors, "visitors today")}${tile(x.lastHour, "in the last hour")}${tile(x.visits, "booth visits")}${tile(x.saves, "saves")}${tile(x.follows, "new follows")}${tile(x.holds, "hold requests")}</div>
      <p class="small">${x.chats} buyer chat${x.chats === 1 ? "" : "s"} started from QR cards${x.sales ? ` · ${x.sales} shared sale${x.sales === 1 ? "" : "s"}, ${money(x.salesAmount)}` : ""}.</p>
      ${L.top.length ? `<p class="label">Busiest booths today</p>${L.top.map((b) => `<div class="insrow">${where(b)}<span class="grow"></span><span class="insn">${b.visitors} visitor${b.visitors === 1 ? "" : "s"}</span></div>`).join("")}` : ""}
      ${L.recent.length ? `<p class="label">Just now</p>${L.recent.slice(0, 4).map((e) => `<div class="insrow">${where(e)}<span class="grow small">${esc(word[e.kind] || "")}${e.kind === "sale" ? ` · ${money(e.amount)}` : ""}</span><span class="small">${esc(ago(e.ts))}</span></div>`).join("")}` : `<p class="small">Nothing yet today. This fills in as visitors scan booths and save work.</p>`}
      ${L.lastAnn ? `<p class="label">Last announcement</p><p class="small">"${esc(L.lastAnn.body)}" · reached ${L.lastAnn.delivered} of ${L.lastAnn.artists} artists' apps</p>` : ""}
      <div class="btnrow"><button type="button" class="btn small" data-go="ann">Post an announcement</button></div></div>`;
  }
  function vVisitors() {
    const d = S.data;
    if (!d) { loadData(); return `<section class="screen root">${topBar("Visitors")}<div class="boot">Loading…</div>${tabsHtml("visitors")}</section>`; }
    if (Date.now() - (S.dataAt || 0) > 30000) setTimeout(loadData, 0);
    const t = d.totals;
    const visitorUrl = `${origin}/v/${code}`;
    const unclaimed = d.booths.filter((b) => !b.claimed && b.savers > 0);
    const boothRows = d.booths.filter((b) => b.visitors || b.savers || b.claimed).slice(0, S.allBooths ? 500 : 25);
    return `<section class="screen root grouped">${topBar("Visitors")}
      <div class="scroll"><div class="pad">
        ${liveCard(d)}
        ${notesRow()}
        <p class="label">Whole show</p>
        <div class="stats">${tile(t.visitors, "visitors in the app")}${tile(t.savers, "saved something")}${tile(t.saves, "saves")}${tile(t.visits, "booth visits")}${tile(t.qrScans, "booth QR scans")}${tile(t.typed, "booth numbers typed")}</div>
        <div class="card tint"><h3>Visitor QR</h3><p class="hint">Put this on tickets, the entrance sign and the map. Visitors open the show, type a booth number or scan a booth, and save what they like.</p>
          <div class="copyline"><code>${esc(visitorUrl.replace(/^https?:\/\//, ""))}</code><button class="btn small" data-act="copy" data-text="${esc(visitorUrl)}">Copy</button></div>
          <div class="btnrow"><a class="btn small ghost" href="/s/${esc(code)}/cards?visitor=1">Print the visitor QR</a><a class="btn small ghost" href="/v/${esc(code)}" target="_blank" rel="noopener">Open the visitor app</a></div></div>
        <div class="card"><h3>Show map (optional)</h3><p class="small">${d.show.map ? "Visitors see this map in the app." : "Add a photo of the floor plan with booth numbers. Without one, visitors type booth numbers."}</p>
          ${d.show.map ? `<button type="button" class="mapimg" data-photo="${esc(imgUrl(code, d.show.map.img))}"><img src="${esc(imgUrl(code, d.show.map.thumb || d.show.map.img))}" alt="Show map"></button>` : ""}
          <div class="btnrow"><button class="btn small ghost" data-act="map-add">${d.show.map ? "Replace the map" : "Add a map photo"}</button>${d.show.map ? `<button class="btn small ghost" data-act="map-del">Remove</button>` : ""}</div></div>
        <div class="card"><h3>Busiest hours</h3><p class="small">Visitors stopping at booths, by hour.</p>${hourBars(d.hours)}</div>
        <div class="card"><h3>Booths</h3><p class="small">Visitors who stopped by and who saved something, per booth. Totals only: no sales, prices or chats.</p>
          <div class="btable"><div class="bth"><span>Booth</span><span>Stopped</span><span>Saved</span></div>${boothRows.map((b) => `<div class="btr"><span><span class="booth">${esc(b.booth)}</span> ${esc(b.artist ? b.artist.name : b.claimed ? "Name kept private" : "Not on Show Chat")}</span><span>${b.visitors}</span><span>${b.savers}</span></div>`).join("") || `<p class="small">No booth activity yet.</p>`}</div>
          ${!S.allBooths && d.booths.length > 25 ? `<button class="btn small ghost" data-act="all-booths">Show all booths</button>` : ""}</div>
        <div class="card"><h3>Unclaimed booths</h3>${unclaimed.length ? `<p class="small">Visitors saved these booths, but the artist isn't on Show Chat. Hand them a claim card: it shows how many people saved their work.</p>
          ${unclaimed.map((b) => `<div class="insrow"><span class="booth">${esc(b.booth)}</span><span class="grow">${b.savers} visitor${b.savers === 1 ? "" : "s"} saved it</span></div>`).join("")}
          <div class="btnrow"><a class="btn small ghost" href="/s/${esc(code)}/cards?claim=${esc(unclaimed.map((b) => b.booth).join(","))}">Print claim cards</a></div>` : `<p class="small">When visitors save a booth whose artist hasn't joined, it shows up here.</p>`}</div>
        <div class="card"><h3>Visitor contacts</h3><p class="small">${t.shareShow} visitor${t.shareShow === 1 ? "" : "s"} said yes to sharing their contact with the show. Only those are listed.</p>
          ${d.contacts.slice(0, 15).map((c) => `<div class="insrow"><span class="grow"><b>${esc(c.name || "Visitor")}</b><span class="small">${esc([c.email, c.phone].filter(Boolean).join(" · "))} · ${c.saves} saved</span></span></div>`).join("")}
          ${d.contacts.length ? `<div class="btnrow"><a class="btn small ghost" href="${esc(`${API_BASE}/api/show/${code}/data/contacts-csv?t=${encodeURIComponent(token)}`)}" download>Download all (CSV)</a></div>` : ""}</div>
        ${followupCard(d, t)}
        ${letterCard()}
        ${d.shared.length ? `<div class="card"><h3>Artists sharing their results</h3>${d.shared.map((a) => `<div class="insrow"><span class="booth">${esc(a.booth)}</span><span class="grow"><b>${esc(a.name)}</b><span class="small">${a.savers} saved · ${a.visits} stopped by · ${a.buyerChats} buyer chats${a.pieces.length ? ` · top: ${esc(a.pieces[0].title)}` : ""}</span></span></div>`).join("")}</div>` : ""}
        <div class="card"><h3>Sales and commission</h3>
          ${d.show.commission ? `<p class="small">Commission is set to ${d.show.commission}%. Artists see that sales they record are shared with the show.</p>` : `<p class="small">Only sales artists choose to share show here. If the show takes a commission, set it under You › Show details.</p>`}
          ${d.sales.length ? `<div class="stats">${tile(d.salesTotals.count, "sales")}${tile(money(d.salesTotals.amount), "total")}${d.show.commission ? tile(money(d.salesTotals.commission), "commission") : ""}</div>
          ${d.sales.slice(0, 30).map((x) => `<div class="insrow"><span class="booth">${esc(x.booth)}</span><span class="grow"><b>${esc(x.artist)}</b><span class="small">${esc(x.title || "Sale")} · ${money(x.amount)}${x.commission ? ` · ${money(x.commission)} commission` : ""} · ${fmtShort(x.created)}</span></span></div>`).join("")}` : `<p class="small">No shared sales yet.</p>`}</div>
        <p class="small">You see visitor totals by booth. Artists' chats, buyers and prices stay private to them, and visitors choose what contact they share.</p>
      </div></div>${tabsHtml("visitors")}</section>`;
  }

  // ----- Gallery: every piece at the show, with comments; artists hear about comments on their work -----
  const newComments = () => S.comments.filter((c) => c.by !== S.me.id && c.ts > (S.read.comments || 0)).length;
  const feedPost = (key) => { const [aid, pid] = key.split("."); return S.feed && S.feed.posts.find((x) => x.artist === aid && x.piece.id === pid); };
  PRX_CTX = { code, token: async () => token, post: feedPost, redraw: () => { lastHtml = ""; render(); } };
  function feedCtx() {
    return {
      me: S.me.id, canLike: false, own: (id) => id === S.me.id,
      rx: (key) => { const p = feedPost(key); return p ? p.rx : null; },
      mod: false, dm: (a, pc) => `href="#" data-act="dm-piece" data-aid="${esc(a.id)}" data-title="${esc(pc.title || "")}"`, dmLabel: "",
    };
  }
  function ensureFeed(force) {
    if (!force && S.feed && Date.now() - S.feedAt < 30000) return;
    S.feedAt = Date.now();
    loadFeed(code).then((d) => { if (d) { S.feed = d; if (view() === "feed" || view().startsWith("post:")) { lastHtml = ""; render(); } } });
  }
  // Artists post pieces, and so can the director, who often exhibits too.
  const canPost = () => S.me.role === "artist" || isDirector();
  // What's new, for the collector letter: a short note, where they show next, and up to 3 pieces.
  function newsRow() {
    if (S.me.role !== "artist") return "";
    const n = S.news;
    return `<button class="galrow" data-go="news"><span class="grow"><b>What's new, for collectors</b><span class="small">${n && n.text ? `Updated ${esc(fmtShort(n.updated))}. Goes in the show's collector letter.` : "A few lines for the people who liked your work. The show sends it a few times a year."}</span></span><span aria-hidden="true">›</span></button>`;
  }
  async function loadNews() {
    const r = await api(`/show/${code}/news`, { token });
    if (r.ok) { S.news = r.data.news; if (["news", "buyers"].includes(view())) { lastHtml = ""; render(); } }
  }
  function vNews() {
    const n = S.news;
    if (!n) { loadNews(); return `<section class="screen">${subBar("What's new", esc(S.show.name))}<div class="boot">Loading…</div></section>`; }
    const pcs = S.gallery.pieces;
    return `<section class="screen">${subBar("What's new", esc(S.show.name))}
      <div class="scroll"><form class="pad" id="news-form">
        <p class="hint">Collectors who liked your work at ${esc(S.show.name)} and signed up for the show's letter get this a few times a year. Write it like a note to a friend: what you're making, a story from the studio, where they can see you next.</p>
        <div class="field"><label class="label" for="nw-text">Your note</label><textarea class="textarea" id="nw-text" maxlength="600" rows="5" placeholder="This winter I'm firing a new series of tall vases in a deeper cobalt…">${esc(n.text)}</textarea></div>
        <div class="field"><label class="label" for="nw-next">Where you're showing next (optional)</label><input class="input" id="nw-next" maxlength="160" value="${esc(n.next)}" placeholder="Art Palm Beach, Jan 22–26, booth 410"></div>
        ${pcs.length ? `<p class="label">Pieces to show (up to 3)</p><div class="newspick">${pcs.map((pc) => `<label class="newspc"><input type="checkbox" name="nw-pc" value="${esc(pc.id)}" ${n.pieces.includes(pc.id) ? "checked" : ""}><img src="${esc(imgUrl(code, pc.thumb || pc.img))}" alt=""><span>${esc(pc.title || "Untitled")}</span></label>`).join("")}</div>` : ""}
        <button class="btn">Save</button>
        <p class="small">Only people who said yes to the letter and liked your work get your note. No prices are sent unless you write them.</p>
      </form></div></section>`;
  }
  // ----- notes: private, one list across every show on this phone -----
  const noteFilter = () => { const m = view().match(/^notes:(buyer|piece)\.(.+)$/); return m ? { kind: m[1], id: m[2] } : null; };
  const pinnedNotes = (kind, id) => Notes.all().filter((n) => n.code === code && n.pin && n.pin.kind === kind && n.pin.id === id);
  const loadNotes = (every) => { if (Date.now() - (S.notesAt || 0) < every) return; S.notesAt = Date.now(); setTimeout(() => Notes.loadAll(), 0); };
  function notesRow() {
    loadNotes(300000);
    const n = Notes.all().length;
    return `<button class="galrow" data-go="notes"><span class="grow"><b>Notes</b><span class="small">${n ? `${n} note${n === 1 ? "" : "s"}, private to you` : `${isDirector() ? "A load-in list, who to call, anything" : "What a buyer wants, a to-do list, anything"}. Private to you`}</span></span><span aria-hidden="true">›</span></button>`;
  }
  // On a buyer's chat or a piece: start a note about it, or see the ones you have.
  function noteLink(kind, id, cls = "") {
    const n = pinnedNotes(kind, id).length;
    return n ? `<a href="#" ${cls} data-go="notes:${kind}.${esc(id)}">Your notes (${n})</a>` : `<a href="#" ${cls} data-act="note-new" data-kind="${kind}" data-id="${esc(id)}">Add a note</a>`;
  }
  const pinHtml = (p) => `<span class="notepin">${p.kind === "buyer" ? "Buyer" : "Piece"}: ${esc(p.label)}</span>`;
  function vNotes() {
    loadNotes(15000);
    const f = noteFilter(), q = (S.nq || "").trim().toLowerCase(), many = Object.keys(sessions()).length > 1;
    const list = f ? pinnedNotes(f.kind, f.id) : Notes.all();
    const hit = list.filter((n) => !q || [noteText(n), Notes.showName(n.code)].join("\n").toLowerCase().includes(q));
    const row = (n) => {
      const items = n.items.filter((x) => x.t.trim()), done = items.filter((x) => x.d).length, name = noteName(n);
      const rest = n.title.trim() ? n.body.trim() : n.body.trim().split("\n").slice(1).join(" ").trim();
      const bits = [rest.replace(/\s+/g, " ").slice(0, 140), items.length ? `${done} of ${items.length} done` : "", n.photos.length ? `${n.photos.length} photo${n.photos.length === 1 ? "" : "s"}` : ""].filter(Boolean);
      return `<button class="convo noterow" data-go="note:${esc(n.code)}.${esc(n.id)}"><span class="who"><span class="top"><span class="nm">${esc(name)}</span><span class="time">${fmtShort(n.updated)}</span></span>${bits.length ? `<span class="pv">${esc(bits.join(" · "))}</span>` : ""}${n.pin || many || n.dirty ? `<span class="notemeta">${n.pin ? pinHtml(n.pin) : ""}${many ? `<span>${esc(Notes.showName(n.code))}</span>` : ""}${n.dirty ? `<span>${n.err ? "Not saved yet" : "Waiting to save"}</span>` : ""}</span>` : ""}</span></button>`;
    };
    const states = Object.keys(sessions()).map((c) => [c, Notes.state(c)]);
    const out = states.filter(([c, s]) => s === "out" && c !== code).map(([c]) => Notes.showName(c));
    const hint = states.some(([, s]) => s === "off") ? "No signal. These are the notes on this phone, and new ones save when you're connected." : out.length ? `You're signed out of ${out.join(" and ")}, so new notes from there don't show.` : "";
    const about = f && list[0] ? list[0].pin.label : "";
    return `<section class="screen">${subBar("Notes", about ? esc(about) : "Private to you", `<button class="iconbtn" data-act="note-new" ${f ? `data-kind="${f.kind}" data-id="${esc(f.id)}"` : ""} aria-label="New note">${ICON.compose}</button>`)}
      <div class="scroll">${list.length > 3 || q ? `<div class="searchbar"><span aria-hidden="true">${ICON.search}</span><input class="input" id="notes-q" data-draft="notesq" type="search" placeholder="Search your notes" autocomplete="off" aria-label="Search your notes"></div>` : ""}${hint ? `<p class="hint noteshint">${esc(hint)}</p>` : ""}
        ${hit.map(row).join("")}${hit.length ? "" : q ? `<div class="empty"><p>No note matches “${esc(S.nq)}”.</p></div>` : `<div class="empty"><h3>No notes yet</h3><p>${isDirector() ? "Keep a load-in list, who to call or ideas for next year. Artists and visitors can't see your notes." : "Keep what a buyer is looking for, a load-in list or an idea for a piece. Other artists, the director and visitors can't see your notes."}</p><button class="btn small" data-act="note-new" ${f ? `data-kind="${f.kind}" data-id="${esc(f.id)}"` : ""}>Write a note</button></div>`}</div></section>`;
  }
  const noteAt = () => { const m = view().match(/^note:([A-Za-z0-9]+)\.(.+)$/); return m ? { c: m[1], id: m[2] } : null; };
  // The buyers and pieces a note can point at: this show's, or the copy the phone keeps of another one.
  function notePins(c) {
    const d = c === code ? { buyers: S.buyers, gallery: S.gallery, me: S.me } : store.get("asc.cache." + c, {});
    return { me: d.me || {}, buyers: d.buyers || [], pieces: (d.gallery && d.gallery.pieces) || [] };
  }
  function noteState(c, n) {
    if (n.err) return `${n.err} It's still on this phone.`;
    if (Notes.unused(n)) return "";
    if (!n.dirty) return "Saved";
    const s = Notes.state(c);
    return s === "off" ? "No signal. Saved on this phone for now." : s === "out" ? "You're signed out of this show. Saved on this phone only." : s === "busy" ? "Saved on this phone. Trying again soon…" : "Saving…";
  }
  function vNote() {
    const at = noteAt(), n = at && Notes.get(at.c, at.id);
    if (!n) { loadNotes(5000); return vGone(at && !Notes.state(at.c) ? "Opening…" : "That note isn't here any more."); }
    const pins = notePins(at.c), p = n.pin, there = p && p.id && (p.kind === "buyer" ? pins.buyers.some((b) => b.id === p.id) : pins.pieces.some((x) => x.id === p.id));
    const hash = there ? (p.kind === "buyer" ? "buy:" + p.id : `post:${pins.me.id}.${p.id}`) : "";
    const open = !there ? "" : at.c === code ? `<button type="button" class="linkbtn plain" data-go="${esc(hash)}">Open</button>` : `<a class="linkbtn plain" href="/s/${esc(at.c)}#${esc(hash)}">Open</a>`;
    return `<section class="screen">${subBar("Note", esc(Notes.showName(at.c)))}
      <div class="scroll"><div class="pad note" data-note="${esc(n.id)}">
        <div class="card"><input class="input notetitle" data-nt="title" maxlength="${NOTE.title}" value="${esc(n.title)}" placeholder="Title" aria-label="Title" autocomplete="off">
          <textarea class="textarea notebody" data-nt="body" maxlength="${NOTE.body}" placeholder="Write anything…" aria-label="Note">
${esc(n.body)}</textarea></div>
        <div class="card"><h3>Checklist</h3>${n.items.map((x, i) => `<div class="noteitem ${x.d ? "done" : ""}"><input type="checkbox" data-nt="done" data-i="${i}" ${x.d ? "checked" : ""} aria-label="Done: ${esc(x.t || "item " + (i + 1))}"><input class="input" data-nt="item" data-i="${i}" maxlength="${NOTE.item}" value="${esc(x.t)}" placeholder="To do" aria-label="Item ${i + 1}" autocomplete="off" enterkeyhint="next"><button type="button" class="iconbtn" data-act="note-item-del" data-i="${i}" aria-label="Remove item ${i + 1}">✕</button></div>`).join("")}
          ${n.items.length < NOTE.items ? `<button type="button" class="btn small ghost" data-act="note-item-add">Add an item</button>` : ""}</div>
        <div class="card"><h3>Photos</h3><div class="galgrid">${n.photos.map((id, i) => `<div class="galtile"><button type="button" class="galimg" data-np="${esc(id)}" aria-label="Open photo ${i + 1}"><span class="small">Loading…</span></button><button type="button" class="galx" data-act="note-photo-del" data-id="${esc(id)}" aria-label="Remove photo ${i + 1}">✕</button></div>`).join("")}${n.photos.length < NOTE.photos ? `<button type="button" class="galadd" data-act="note-photo">+ Add a photo</button>` : ""}</div></div>
        <div class="card"><h3>About</h3>${p ? `<div class="notelink"><span class="grow">${pinHtml(p)}</span>${open}<button type="button" class="linkbtn" data-act="note-unpin">Unlink</button></div>` : `<button type="button" class="btn small ghost" data-act="note-pin">Link to a buyer or piece</button>`}</div>
        <p class="small" id="note-state" aria-live="polite">${esc(noteState(at.c, n))}</p>
        <div class="btnrow"><button type="button" class="btn small ghost" data-act="note-copy">Copy as text</button><button type="button" class="btn small ghost danger" data-act="note-del">Delete note</button></div>
      </div></div></section>`;
  }
  function growNote() {
    const el = $(".notebody", app); if (!el) return;
    const sc = $(".scroll", app), top = sc ? sc.scrollTop : 0;
    el.style.height = "auto"; el.style.height = Math.max(120, el.scrollHeight) + "px";
    if (sc) sc.scrollTop = top;
  }
  // After a note is drawn: size the text box, and bring in its photos.
  function noteDrawn() {
    const at = noteAt(); if (!at) return;
    growNote();
    for (const b of $$("[data-np]", app)) Notes.photo(at.c, b.dataset.np).then((src) => {
      if (!b.isConnected) return;
      if (!src) { b.textContent = "Needs signal"; return; }
      b.innerHTML = `<img src="${esc(src)}" alt="">`; b.dataset.photo = src;
    });
  }
  const showNoteState = () => { const at = noteAt(), n = at && Notes.get(at.c, at.id), el = $("#note-state", app); if (n && el) el.textContent = noteState(at.c, n); };
  const drawNote = (focus) => { lastHtml = ""; render({ note: true }); const el = focus != null && $(`[data-nt="item"][data-i="${focus}"]`, app); if (el) el.focus(); };
  Notes.onChange((c) => {
    const at = noteAt(), v = view();
    if (at && c.code === at.c && c.id === at.id) {
      if (c.to) { history.replaceState(null, "", `#note:${at.c}.${c.to}`); return drawNote(); }
      return c.redraw ? drawNote() : showNoteState();
    }
    if (at && c.list && !$("[data-note]", app)) return drawNote(); // it was still on its way
    if (v === "notes" || v.startsWith("notes:") || ((v === "buyers" || v.startsWith("buy:")) && c.list)) render();
  });
  Notes.pushAll();
  function newNote(kind, id) {
    const pins = notePins(code), x = kind === "buyer" ? pins.buyers.find((b) => b.id === id) : kind === "piece" ? pins.pieces.find((p) => p.id === id) : null;
    go(`note:${code}.${Notes.create(code, x ? { kind, id, label: kind === "buyer" ? x.name || "Visitor" : x.title || "Untitled" } : null)}`);
  }
  function pinSheet() {
    const at = noteAt(); if (!at) return;
    const { buyers, pieces } = notePins(at.c);
    const row = (kind, id, name, sub) => `<button type="button" class="choice" data-kind="${kind}" data-id="${esc(id)}" data-label="${esc(name)}"><span class="who"><span class="nm">${esc(name)}</span>${sub ? `<br><span class="md">${esc(sub)}</span>` : ""}</span></button>`;
    const html = (buyers.length ? `<p class="label">Buyers</p><div class="choices">${buyers.map((b) => row("buyer", b.id, b.name || "Visitor", b.phone || b.email || "")).join("")}</div>` : "")
      + (pieces.length ? `<p class="label">Your pieces</p><div class="choices">${pieces.map((x) => row("piece", x.id, x.title || "Untitled", x.price || "")).join("")}</div>` : "");
    const w = openSheet(`<div class="sheet-hero"><h3>What's this note about?</h3></div>${html || `<p class="hint center">When a buyer messages you, or you add a piece, you can link it here.</p>`}`, { label: "Link this note" });
    w.addEventListener("click", (e) => {
      const b = e.target.closest("[data-kind]"); if (!b) return;
      Notes.edit(at.c, at.id, (n) => { n.pin = { kind: b.dataset.kind, id: b.dataset.id, label: b.dataset.label.slice(0, 80) }; }, 0);
      closeSheet(); drawNote();
    });
  }
  async function noteAct(act, t) {
    if (act === "note-new") return newNote(t.dataset.kind, t.dataset.id);
    const at = noteAt(), n = at && Notes.get(at.c, at.id); if (!n) return;
    const change = (fn) => Notes.edit(at.c, at.id, fn);
    if (act === "note-item-add") { change((x) => x.items.push({ t: "", d: false })); return drawNote(n.items.length); }
    if (act === "note-item-del") { change((x) => x.items.splice(Number(t.dataset.i), 1)); return drawNote(); }
    if (act === "note-pin") return pinSheet();
    if (act === "note-unpin") { change((x) => { x.pin = null; }); return drawNote(); }
    if (act === "note-copy") return copyText(noteText(n), "Copied. Paste it anywhere");
    if (act === "note-photo-del") { if (!confirm("Remove this photo from the note?")) return; change((x) => { x.photos = x.photos.filter((p) => p !== t.dataset.id); }); return drawNote(); }
    if (act === "note-photo") {
      const ph = await pickPhoto(); if (!ph) return;
      Notes.addPhoto(at.c, at.id, ph);
      const now = noteAt(); if (now && now.id === at.id) drawNote();
      return;
    }
    if (act === "note-del") {
      if (!Notes.blank(n) && !confirm("Delete this note? You can't get it back.")) return;
      Notes.remove(at.c, at.id); toast("Note deleted"); return goBack();
    }
  }
  app.addEventListener("input", (e) => {
    const k = e.target.dataset && e.target.dataset.nt, at = noteAt();
    if (!k || !at || k === "done") return;
    const v = e.target.value, i = Number(e.target.dataset.i);
    Notes.edit(at.c, at.id, (n) => { if (k === "item") { if (n.items[i]) n.items[i].t = v; } else n[k] = v; });
    if (k === "body") growNote();
    showNoteState();
  });
  app.addEventListener("change", (e) => {
    const at = noteAt();
    if (!at || !(e.target.dataset && e.target.dataset.nt === "done")) return;
    const i = Number(e.target.dataset.i), on = e.target.checked;
    Notes.edit(at.c, at.id, (n) => { if (n.items[i]) n.items[i].d = on; });
    e.target.closest(".noteitem").classList.toggle("done", on);
    showNoteState();
  });
  app.addEventListener("keydown", (e) => {
    const at = noteAt();
    if (!at || !e.target.dataset || e.target.dataset.nt !== "item" || e.isComposing) return;
    const i = Number(e.target.dataset.i), n = Notes.get(at.c, at.id); if (!n) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (!e.target.value.trim() || n.items.length >= NOTE.items) return;
      Notes.edit(at.c, at.id, (x) => x.items.splice(i + 1, 0, { t: "", d: false })); drawNote(i + 1);
    } else if (e.key === "Backspace" && !e.target.value) {
      e.preventDefault();
      Notes.edit(at.c, at.id, (x) => x.items.splice(i, 1)); drawNote(Math.max(0, i - 1));
    }
  });

  // The director's collector letter: who it reaches, the note on top, preview, and send (at most every three months).
  async function loadLetter() {
    const r = await api(`/show/${code}/letter`, { token });
    if (r.ok) { S.letter = r.data.letter; if (view() === "visitors") { lastHtml = ""; render(); } }
  }
  function letterCard() {
    const L = S.letter;
    if (!L) { setTimeout(loadLetter, 0); return ""; }
    const day = (ts) => new Date(ts).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
    const canSend = L.mailOn && (!L.nextAllowed || Date.now() >= L.nextAllowed);
    return `<form class="card" id="letter-form"><h3>Collector letter</h3>
      <p class="small">A short email a few times a year to visitors who ticked "send me the collector letter" and confirmed their email. Each person gets news only from artists they followed or saved. It never goes out more than once every ${L.minDays} days.</p>
      <div class="stats">${tile(L.subscribers, "signed up")}${tile(L.waiting, "waiting to confirm")}${tile(`${L.withNews}/${L.artists}`, "artists with news")}</div>
      <div class="field"><label class="label" for="lt-note">Your note at the top (optional)</label><textarea class="textarea" id="lt-note" maxlength="1200" rows="3" placeholder="Hello from Miami! Here's what the artists you loved have been making.">${esc(L.note)}</textarea></div>
      <p class="small"><b>${!L.mailOn ? "Email is off until a sender is set up for Show Chat." : L.sentAt ? `Last sent ${esc(day(L.sentAt))}. ${canSend ? "You can send the next one now." : `The next one can go out from ${esc(day(L.nextAllowed))}.`}` : "Not sent yet."}</b></p>
      <div class="btnrow"><button class="btn small ghost">Save note</button><button type="button" class="btn small ghost" data-act="letter-preview">Preview</button>${L.mailOn ? `<button type="button" class="btn small" data-act="letter-send" ${canSend ? "" : "disabled"}>Send the letter</button>` : ""}</div></form>`;
  }
  // Hold requests from visitors: the artist holds a piece for a day or two, or says no.
  function holdsRow() {
    if (S.me.role !== "artist" || !S.ins || !(S.ins.holds || []).length) return "";
    const n = S.ins.holds.filter((h) => h.status === "asked").length, held = S.ins.holds.filter((h) => h.status === "held").length;
    return `<button class="galrow" data-go="holds"><span class="grow"><b>Hold requests</b><span class="small">${n ? `${n} waiting for your answer` : held ? `${held} piece${held === 1 ? "" : "s"} on hold` : "Earlier requests"}</span></span>${n ? `<span class="badge red">${n}</span>` : `<span aria-hidden="true">›</span>`}</button>`;
  }
  function vHolds() {
    const i = S.ins;
    if (!i) { loadIns(); return `<section class="screen">${subBar("Hold requests", esc(S.show.name))}<div class="boot">Loading…</div></section>`; }
    const word = { asked: "Waiting for you", held: "On hold", declined: "Declined", released: "Released", lapsed: "Hold ended", sold: "Sold" };
    const row = (h) => {
      const fn = h.name ? h.name.split(/\s+/)[0] : "";
      const hi = `Hi${fn ? " " + fn : ""}, it's ${S.me.name} from ${S.show.name}, about ${h.title}.`;
      const acts = h.status === "asked" ? `<button type="button" class="btn small" data-act="hold" data-id="${esc(h.id)}" data-do="hold" data-hours="24">Hold 24 hours</button><button type="button" class="btn small ghost" data-act="hold" data-id="${esc(h.id)}" data-do="hold" data-hours="48">48 hours</button><button type="button" class="btn small ghost" data-act="hold" data-id="${esc(h.id)}" data-do="decline">Can't hold</button>`
        : h.status === "held" ? `<button type="button" class="btn small" data-act="hold" data-id="${esc(h.id)}" data-do="sold">Mark sold</button><button type="button" class="btn small ghost" data-act="hold" data-id="${esc(h.id)}" data-do="hold" data-hours="24">Extend 24 hours</button><button type="button" class="btn small ghost" data-act="hold" data-id="${esc(h.id)}" data-do="release">Release</button>` : "";
      const reach = `${h.phone ? `<a class="btn small ghost" href="${esc(smsHref(h.phone, hi))}">Text</a>` : ""}${h.email ? `<a class="btn small ghost" href="${esc(mailHref(h.email, `${h.title}, from ${S.me.name}`, `${hi}\n\n${S.me.name}`))}">Email</a>` : ""}`;
      return `<div class="card holdcard"><div class="holdhead"><b>${esc(h.title)}</b><span class="small">${esc(h.name)} · ${esc(word[h.status] || h.status)}${h.status === "held" ? ` until ${esc(holdWhen(h.until))}` : ""} · ${esc(fmtShort(h.created))}</span>${h.note ? `<span class="small">"${esc(h.note)}"</span>` : ""}</div>
        <div class="btnrow">${acts}${reach}</div></div>`;
    };
    const open = i.holds.filter((h) => h.status === "asked" || h.status === "held"), past = i.holds.filter((h) => !(h.status === "asked" || h.status === "held"));
    return `<section class="screen">${subBar("Hold requests", esc(S.show.name))}
      <div class="scroll"><div class="pad">
        <p class="hint">A hold shows the piece as <b>On hold</b> to other visitors until it ends. You get a reminder 2 hours before. Nothing is charged here.</p>
        ${open.length ? open.map(row).join("") : `<p class="small">No open requests.</p>`}
        ${past.length ? `<p class="label">Earlier</p>${past.map(row).join("")}` : ""}
      </div></div></section>`;
  }
  function commentsRow() {
    if (!canPost()) return "";
    const n = newComments(), total = S.comments.length;
    return `<button class="galrow" data-go="comments"><span class="grow"><b>Comments on your pieces</b><span class="small">${n ? `${n} new` : total ? `${total} comment${total === 1 ? "" : "s"}` : "When visitors comment on your work in the Gallery, it shows up here"}</span></span>${n ? `<span class="badge red">${n}</span>` : `<span aria-hidden="true">›</span>`}</button>`;
  }
  // Guest comments the quiet checks held back wait here for the director: approve to post, or remove.
  function heldRow() {
    if (!isDirector() || !S.held.length) return "";
    const n = S.held.length;
    return `<button class="galrow" data-go="held"><span class="grow"><b>Waiting for review</b><span class="small">${n} visitor comment${n === 1 ? "" : "s"} held back before posting</span></span><span class="badge red">${n}</span></button>`;
  }
  function vHeld() {
    const list = S.held;
    return `<section class="screen">${subBar("Waiting for review", "Visitor comments held back before posting")}
      <div class="scroll">${list.length ? `<p class="hint heldhint">Visitors' comments are checked before they show. These looked doubtful, so nobody else can see them yet. Approve to post one, or remove it.</p>` + list.map((c) => `<div class="held" data-hid="${esc(c.id)}">
        <div class="heldtop">${c.thumb ? `<img class="cover" src="${esc(imgUrl(code, c.thumb))}" alt="">` : ""}<span class="grow"><span class="small">${esc(c.pieceTitle || "Untitled")} · ${esc(c.artistName)} · ${ago(c.ts)}</span><span class="flag">${esc(c.flag || "Held")}</span></span></div>
        <p><b>${esc(c.name)}</b> ${esc(c.body)}</p>
        <div class="btnrow"><button class="btn small" data-act="held-ok" data-id="${esc(c.id)}">Approve and post</button><button class="btn small ghost danger" data-act="held-no" data-id="${esc(c.id)}">Remove</button></div></div>`).join("")
        : `<div class="empty"><h3>Nothing waiting</h3><p>Visitor comments that look like spam or are unkind wait here for you before anyone sees them. You'll get a notification when one does.</p></div>`}</div></section>`;
  }
  function vFeed() {
    ensureFeed();
    const mine = (canPost() && S.comments.length ? commentsRow() : "") + heldRow();
    const g = S.gallery, none = canPost() && !g.pieces.length ? `<button class="galrow" data-act="new-piece"><span class="grow"><b>${isDirector() ? "Post your own pieces" : "Post your first piece"}</b><span class="small">${isDirector() ? "Exhibiting too? Your work shows here like every artist's" : "Visitors can like them, comment and message you"}</span></span><span aria-hidden="true">›</span></button>` : "";
    return `<section class="screen root">${topBar("Gallery", canPost() ? `<button class="iconbtn" data-act="new-piece" aria-label="Post a new piece">${ICON.plus}</button>` : "")}${banners()}
      <div class="scroll" id="feedscroll">${mine}${none}${feedHtml(code, S.feed, feedCtx())}</div>${tabsHtml("feed")}</section>`;
  }
  function findPost(key) {
    const [aid, pid] = key.split(".");
    const fa = S.feed && S.feed.artists[aid], m = member(aid) || fa;
    let pc = S.feed && (S.feed.posts.find((p) => p.artist === aid && p.piece.id === pid) || {}).piece;
    if (!pc && aid === S.me.id) pc = S.gallery.pieces.find((x) => x.id === pid);
    return { aid, pid, a: m ? { ...(fa || {}), ...m } : null, pc };
  }
  function vPost(key) {
    const { aid, pid, a, pc } = findPost(key);
    if (!a || !pc) { ensureFeed(true); return vGone(S.feed ? "That piece isn't listed any more." : "Opening…"); }
    const ck = aid + "/" + pid;
    if (!(ck in commentCache)) { commentCache[ck] = null; loadComments(code, aid, pid).then(() => { lastHtml = ""; render(); }); }
    if (aid === S.me.id && S.comments.some((c) => c.piece === pid && c.ts > (S.read.comments || 0))) { S.read.comments = Math.max(S.read.comments || 0, ...S.comments.map((c) => c.ts)); saveRead(); }
    const ctx = { ...feedCtx(), mod: isDirector() || aid === S.me.id };
    return `<section class="screen">${subBar(esc(pc.title || "Untitled"), esc(a.name))}
      <div class="scroll">${postDetailHtml(code, a, pc, commentCache[ck], ctx)}${aid === S.me.id ? ownTools(pc) : ""}</div>${commentForm({ needName: false })}</section>`;
  }
  // Post a piece in one go: photo, title, price. It lands in the Gallery and on the QR page.
  function newPieceSheet() {
    let ph = null, busy = false;
    const w = openSheet(`<div class="sheet-hero"><h3>New piece</h3><p class="hint">It shows in the Gallery and on your QR page. Visitors can like it, comment and message you about it.</p></div>
      <form class="np" id="np-form"><button type="button" class="np-photo" id="np-pick" aria-label="Choose a photo">${PHOTO_ICON}<span>Take or choose a photo</span></button>
        <input class="input" id="np-title" maxlength="60" placeholder="Title" aria-label="Title" autocomplete="off">
        <div class="row2"><input class="input" id="np-price" maxlength="30" placeholder="Price, e.g. $1,200" aria-label="Price" autocomplete="off"><input class="input" id="np-note" maxlength="120" placeholder="Size or note" aria-label="Size or note" autocomplete="off"></div>
        <button class="btn" id="np-go" disabled>Post to the Gallery</button></form>`, { label: "New piece" });
    const pick = async () => {
      const got = await pickPhotoPair(); if (!got) return;
      ph = got; const b = w.querySelector("#np-pick"); b.innerHTML = `<img src="${got.thumb}" alt="Your photo"><span class="np-change">Change</span>`; b.classList.add("has");
      w.querySelector("#np-go").disabled = false; w.querySelector("#np-title").focus();
    };
    w.querySelector("#np-pick").onclick = pick;
    w.querySelector("#np-form").onsubmit = async (e) => {
      e.preventDefault(); if (!ph || busy) return;
      busy = true; const go = w.querySelector("#np-go"); go.disabled = true; go.textContent = "Posting…";
      const [a, b] = await Promise.all([uploadPhoto(code, token, ph.full), uploadPhoto(code, token, ph.thumb)]);
      if (!a.ok || !b.ok) { busy = false; go.disabled = false; go.textContent = "Try again"; return toast(a.status === 0 || b.status === 0 ? "No signal right now. Try again when you're connected." : a.data.error || b.data.error || "That photo couldn't be added."); }
      S.gallery.pieces.push({ id: "p" + uid().replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 10), img: a.data.id, thumb: b.data.id, title: w.querySelector("#np-title").value.trim(), price: w.querySelector("#np-price").value.trim(), note: w.querySelector("#np-note").value.trim(), sold: false });
      galRev++; closeSheet(); toast("Posted to the Gallery");
      await galSave(); ensureFeed(true); lastHtml = ""; render();
    };
    setTimeout(pick, 50);
  }
  function ownTools(pc) {
    return `<div class="owntools"><button class="btn small ghost" data-act="toggle-sold" data-pid="${esc(pc.id)}">${pc.sold ? "Mark available" : "Mark sold"}</button><button class="btn small ghost" data-go="booth">Edit title and price</button>${noteLink("piece", pc.id, `class="btn small ghost"`)}</div>`;
  }
  function vComments() {
    if (S.comments.length) { S.read.comments = Math.max(S.read.comments || 0, ...S.comments.map((c) => c.ts)); saveRead(); }
    const pcs = new Map(S.gallery.pieces.map((p) => [p.id, p]));
    return `<section class="screen">${subBar("Comments", "On your pieces in the Gallery")}
      <div class="scroll">${S.comments.length ? S.comments.map((c) => { const pc = pcs.get(c.piece); return `<button class="convo" data-go="post:${esc(S.me.id)}.${esc(c.piece)}">${pc ? `<img class="cover" src="${esc(imgUrl(code, pc.thumb || pc.img))}" alt="">` : avatar({ id: c.by, name: c.name })}<span class="who"><span class="top"><span class="nm">${esc(c.name)}</span>${kindTag(c)}<span class="time">${ago(c.ts)}</span></span><span class="pv">${esc((pc ? (pc.title || "Untitled") + ": " : "") + c.body)}</span></span></button>`; }).join("")
        : `<div class="empty"><h3>No comments yet</h3><p>Visitors see your pieces in the Gallery and can comment on them. You'll get a notification when they do.</p></div>`}</div></section>`;
  }
  function onComment(d) {
    if (d.removed) {
      S.comments = S.comments.filter((c) => c.id !== d.removed);
      const ck = d.artist + "/" + d.piece; if (commentCache[ck]) commentCache[ck] = commentCache[ck].filter((c) => c.id !== d.removed);
      const post = S.feed && S.feed.posts.find((p) => p.artist === d.artist && p.piece.id === d.piece);
      if (post) { post.comments = Math.max(0, post.comments - 1); post.recent = (post.recent || []).filter((c) => c.id !== d.removed); }
      save(); lastHtml = ""; return render();
    }
    const c = d.c, ck = c.artist + "/" + c.piece;
    if (commentCache[ck] && !commentCache[ck].some((x) => x.id === c.id)) commentCache[ck].push(c);
    const post = S.feed && S.feed.posts.find((p) => p.artist === c.artist && p.piece.id === c.piece);
    if (post && !(post.recent || []).some((x) => x.id === c.id)) { post.comments++; post.recent = [...(post.recent || []), c].slice(-2); }
    if (c.artist === S.me.id && c.by !== S.me.id && !S.comments.some((x) => x.id === c.id)) {
      S.comments.unshift(c); save();
      const here = view() === "post:" + c.artist + "." + c.piece;
      if (document.visibilityState === "visible" && !here) { Sound.ping(); const pc = S.gallery.pieces.find((x) => x.id === c.piece); toast(`${c.name} commented on ${pc && pc.title ? pc.title : "your piece"}: ${c.body}`.slice(0, 110), () => go(`post:${c.artist}.${c.piece}`)); }
    }
    lastHtml = ""; render();
  }
  async function postComment() {
    const key = view().slice(5), [aid, pid] = key.split(".");
    const el = $("#c-input"), body = el ? el.value.trim() : "";
    if (!body) return;
    const id = uid();
    el.value = ""; autosize(el);
    const r = await api(`/show/${code}/comment`, { method: "POST", token, body: { id, artist: aid, piece: pid, body } });
    if (!r.ok) { el.value = body; return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't post that."); }
    onComment({ c: r.data.comment });
    const sc = $(".scroll", app); if (sc) sc.scrollTop = sc.scrollHeight;
  }

  // ----- getting set up: a short checklist per role, ticked off by what the person has actually done -----
  function setupSteps() {
    const dir = isDirector(), st = store.get("asc.setup." + code, {});
    const alerts = { k: "alerts", done: S.alerts === "on", t: "Turn on notifications", d: dir ? "Know right away when an artist messages you." : "Get a buzz for buyer messages and comments.", act: `data-act="alerts-on"` };
    const home = { k: "home", done: isStandalone() || !!st.home, t: "Add Show Chat to your Home Screen", d: "Opens full screen like an app. On iPhone, notifications need it.", act: `data-act="install-step"` };
    if (dir) return [
      { k: "invite", done: S.members.filter((m) => m.role === "artist").length > 0 || !!st.invite, t: "Invite your artists", d: `Share the link, or tell them the code ${code}.`, act: `data-act="share-invite-step"` },
      { k: "cards", done: !!st.cards, t: "Print QR cards", d: "One per booth, so buyers can message artists. Visitor QR included.", act: `href="/s/${esc(code)}/cards" data-act="cards-step"` },
      { k: "ann", done: S.messages.some((m) => m.ch === "ann"), t: "Send your first announcement", d: "It buzzes every exhibitor's phone. You can include visitors.", act: `data-go="ann"` },
      alerts, home,
    ];
    return [
      { k: "photo", done: !!S.me.photo, t: "Add your photo", d: "So other artists and buyers recognise you.", act: `data-act="me-photo"` },
      { k: "pieces", done: S.gallery.pieces.length > 0, t: "Post your first piece", d: "It goes in the Gallery and on your QR page. Visitors can like it, comment and message you.", act: `data-act="new-piece"` },
      { k: "card", done: !!st.card, t: "Put your QR card at your booth", d: "Buyers scan it to message you. No app for them.", act: `href="/s/${esc(code)}/cards?only=me" data-act="card-step"` },
      alerts, home,
    ];
  }
  function setupCard() {
    if (S.read.setupDone) return "";
    const steps = setupSteps(), n = steps.filter((x) => x.done).length;
    if (n === steps.length) return "";
    return `<button class="setupcard" data-go="welcome"><span class="ring" style="--p:${Math.round((n / steps.length) * 100)}" aria-hidden="true"><span>${n}/${steps.length}</span></span><span class="grow"><b>Finish setting up</b><span class="small">Next: ${esc(steps.find((x) => !x.done).t)}</span></span><span aria-hidden="true">›</span></button>`;
  }
  function vWelcome() {
    const dir = isDirector(), steps = setupSteps(), n = steps.filter((x) => x.done).length;
    return `<section class="screen grouped">${subBar(dir ? "Set up your show" : "Get set up", esc(S.show.name))}
      <div class="scroll"><div class="pad">
        <div class="showcard"><span class="name">${esc(S.show.name)}</span><span class="meta">${esc([`Show code ${code}`, S.show.venue, S.show.dates].filter(Boolean).join(" · "))}</span></div>
        <div class="card list steplist"><p class="label">${n} of ${steps.length} done</p>
          ${steps.map((x) => `<${x.act.startsWith("href") ? "a" : "button type=\"button\""} class="step ${x.done ? "done" : ""}" ${x.act}><span class="tick" aria-hidden="true">${x.done ? ICON.check : ""}</span><span class="grow"><b>${esc(x.t)}</b><span class="small">${esc(x.d)}</span></span>${x.done ? `<span class="sr">Done</span>` : `<span aria-hidden="true" class="chev">›</span>`}</${x.act.startsWith("href") ? "a" : "button"}>`).join("")}
        </div>
        ${dir ? `<div class="card"><h3>Your sign-in link</h3><p class="hint">Keep it somewhere safe in case you switch phones. Anyone with it can post as you.</p><button class="btn small ghost" data-act="copy" data-text="${esc(myLink())}">Copy my director link</button></div>` : ""}
        <button class="btn" data-act="setup-close">${n === steps.length ? "All set. Go to the show" : "Go to the show chat"}</button>
        ${n < steps.length ? `<button class="btn plain" data-act="setup-hide">Hide this checklist</button>` : ""}
      </div></div></section>`;
  }

  // ----- render (keeps typing, focus and scroll position across updates) -----
  let lastHtml = "";
  function render(opts = {}) {
    const v = view();
    if (opts.soft && ["refer", "me", "people", "booth", "insights", "visitors", "comments", "holds", "news"].includes(v)) { updateBadges(); return; }
    // An open note is only redrawn on purpose, so typing is never interrupted.
    if (v.startsWith("note:") && app.dataset.view === v && !opts.note) { updateBadges(); return; }
    const prevScroller = $("#scroller");
    const listScroll = !prevScroller && $(".scroll", app), listTop = listScroll ? listScroll.scrollTop : 0;
    const wasAtBottom = !prevScroller || nearBottom(prevScroller);
    const prevTop = prevScroller ? prevScroller.scrollTop : 0;
    const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.draft : null;
    const sameView = app.dataset.view === v;
    // Scrolled up reading older messages? New ones from others show a pill instead of jumping you down.
    const chans = viewChans(v);
    let top = 0, fresh = 0;
    if (chans) for (const m of S.messages) if (chans.includes(m.ch) && m.from !== S.me.id && m.kind !== "system") { if (m.seq > top) top = m.seq; if (m.seq > seenSeq) fresh++; }
    if (!sameView || wasAtBottom || opts.stick) pill = 0;
    else if (top > seenSeq) pill += fresh;
    seenSeq = top;
    let html;
    if (v === "group") html = vGroup();
    else if (v === "dms") html = vDMs();
    else if (v === "groups") html = vGroups();
    else if (v === "newgroup") html = vNewGroup();
    else if (v === "buyers") html = vBuyers();
    else if (v === "ann" && isDirector()) html = vAnn();
    else if (v === "refer") html = vRefer();
    else if (v === "people") html = vPeople();
    else if (v === "me") html = vMe();
    else if (v === "welcome") html = vWelcome();
    else if (v === "booth") html = vBooth();
    else if (v === "insights") html = vInsights();
    else if (v === "holds") html = vHolds();
    else if (v === "news") html = vNews();
    else if (v === "notes" || v.startsWith("notes:")) html = vNotes();
    else if (v.startsWith("note:")) html = vNote();
    else if (v === "visitors" && isDirector()) html = vVisitors();
    else if (v === "feed") html = vFeed();
    else if (v === "comments") html = vComments();
    else if (v === "held" && isDirector()) html = vHeld();
    else if (v.startsWith("post:")) html = vPost(v.slice(5));
    else if (v.startsWith("dm:")) html = vDM(v.slice(3));
    else if (v.startsWith("buy:")) html = vBuyer(v.slice(4));
    else if (v.startsWith("ginfo:")) html = vGroupInfo(v.slice(6));
    else if (v.startsWith("g:")) html = vGroupChat(v.slice(2));
    else if (v.startsWith("p:")) html = vProfile(v.slice(2));
    else html = vGroup();
    if (sameView && html === lastHtml) { updateBadges(); return; }
    lastHtml = html;
    drawKeepingComposer(app, html, "form.composer", sameView);
    app.dataset.view = v;
    if (!sameView) animateIn(app, navAnim); else if (listScroll) { const ls = $(".scroll", app); if (ls && !$("#scroller")) ls.scrollTop = listTop; }
    navAnim = "";
    for (const el of $$("[data-draft]")) {
      const k = el.dataset.draft;
      if (el._bound) continue;
      el._bound = true;
      if (S.draft[k] != null) el.value = S.draft[k];
      el.addEventListener("input", () => { S.draft[k] = el.value; if (el.tagName === "TEXTAREA" && el.id === "compose-input") { autosize(el); sendTyping(k.slice(2), !el.value.trim()); } if (k === "refq") { S.refer.q = el.value; rerenderKeepFocus(); } if (k === "dmq") { S.dmq = el.value; rerenderKeepFocus(); } if (k === "ngq") { S.ng.q = el.value; rerenderKeepFocus(); } if (k === "notesq") { S.nq = el.value; rerenderKeepFocus(); } });
      if (k === active && document.activeElement !== el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch {} }
    }
    const ci = $("#compose-input"); if (ci) autosize(ci);
    noteDrawn();
    const sc = $("#scroller");
    if (sc) {
      sc.scrollTop = !sameView || wasAtBottom || opts.stick ? sc.scrollHeight : prevTop;
      stuck = nearBottom(sc);
      sc.addEventListener("scroll", () => {
        closeRxPick();
        stuck = nearBottom(sc);
        if (stuck && pill) { pill = 0; const p = $(".newpill"); if (p) p.remove(); lastHtml = ""; }
      }, { passive: true });
      // Photos load after the text: keep the newest message in view while they do.
      for (const img of $$("img", sc)) if (!img.complete) img.addEventListener("load", () => { if (stuck) sc.scrollTop = sc.scrollHeight; }, { once: true });
    }
    updateBadges();
    if (isIOS() && !isStandalone()) {
      // iPhone keeps a separate sign-in for Home Screen apps, so the address carries the key while adding it.
      const want = (v === "me" && S.alerts !== "on") || window.__keepKey;
      const has = new URLSearchParams(location.search).has("k");
      if (want && !has) history.replaceState(null, "", `/s/${code}?k=${token}#me`);
      else if (!want && has) history.replaceState(null, "", `/s/${code}${location.hash}`);
    }
  }
  function rerenderKeepFocus() { render(); }
  const nearBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  function autosize(el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 140) + "px"; }

  // ----- events -----
  app.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-go],[data-tab],[data-act],[data-to],[data-status],[data-urgent],[data-profile],[data-gpick],[data-gadd],[data-rx],[data-open-post],[data-c-del],[data-annvis]");
    if (!t) return;
    if (t.dataset.openPost) return go("post:" + t.dataset.openPost);
    if (t.dataset.annvis) { S.annVisitors = t.dataset.annvis === "1"; return render(); }
    if (t.dataset.cDel) {
      if (!confirm("Remove this comment?")) return;
      const r = await api(`/show/${code}/comment/delete`, { method: "POST", token, body: { id: t.dataset.cDel } });
      if (!r.ok) return toast(r.data.error || "Couldn't remove it.");
      const [aid, pid] = view().slice(5).split(".");
      return onComment({ removed: t.dataset.cDel, artist: aid, piece: pid });
    }
    if (t.tagName === "A" && t.getAttribute("href") === "#") e.preventDefault();
    if (t.dataset.go) { e.preventDefault(); return go(t.dataset.go); }
    if (t.dataset.tab) {
      // Tapping the tab you're on scrolls back to the top, like iOS.
      if (view() === t.dataset.tab) { const sc = $(".scroll", app); if (sc && t.dataset.tab !== "group") sc.scrollTo({ top: 0, behavior: "smooth" }); return; }
      navStack.length = 0; history.replaceState(null, "", "#" + t.dataset.tab); return render({ stick: true });
    }
    if (t.dataset.profile) return go("p:" + t.dataset.profile);
    if (t.dataset.rx) return react(Number(t.dataset.rseq), t.dataset.rx);
    if (t.dataset.gpick) { const id = t.dataset.gpick, l = S.ng.picked; S.ng.picked = l.includes(id) ? l.filter((x) => x !== id) : [...l, id]; return render(); }
    if (t.dataset.gadd) { const id = t.dataset.gadd, l = S.gadd; S.gadd = l.includes(id) ? l.filter((x) => x !== id) : [...l, id]; return render(); }
    if (t.dataset.to) { S.refer.to = t.dataset.to; return render(); }
    if (t.dataset.status) { S.refer.status = t.dataset.status; return render(); }
    if (t.dataset.urgent) { S.annUrgent = t.dataset.urgent === "1"; return render(); }
    const act = t.dataset.act;
    if (act === "back") { e.preventDefault(); return goBack(); }
    if (act.startsWith("note-")) { e.preventDefault(); return noteAct(act, t); }
    if (act === "to-bottom") { pill = 0; t.remove(); lastHtml = ""; const sc = $("#scroller"); if (sc) sc.scrollTo({ top: sc.scrollHeight, behavior: "smooth" }); return; }
    if (act === "me-photo") {
      const ph = await pickPhotoPair(); if (!ph) return;
      toast("Adding your photo…");
      const up = await uploadPhoto(code, token, ph.thumb);
      if (!up.ok) return toast(up.status === 0 ? "No signal right now. Try again when you're connected." : up.data.error || "That photo couldn't be added.");
      return saveMe({ photo: up.data.id }, "Photo saved");
    }
    if (act === "me-photo-del") return saveMe({ photo: "" }, "Photo removed");
    if (act === "g-add" || act === "g-remove") {
      const gid = t.dataset.gid, g = groupOf(gid); if (!g) return;
      const body = act === "g-add" ? { id: gid, add: S.gadd } : { id: gid, remove: [t.dataset.id] };
      if (act === "g-remove" && !confirm(`Remove ${nameOf(t.dataset.id)} from ${g.name}?`)) return;
      const r = await api(`/show/${code}/group/members`, { method: "POST", token, body });
      if (!r.ok) return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't change the group.");
      if (act === "g-add") S.gadd = [];
      putGroup(r.data.group); render(); sync(); return;
    }
    if (act === "g-leave") {
      const gid = t.dataset.gid, g = groupOf(gid); if (!g) return;
      if (!confirm(`Leave ${g.name}? You'll stop getting its messages${g.creator === S.me.id && g.members.length > 1 ? ", and someone else in it will look after it" : ""}.`)) return;
      const r = await api(`/show/${code}/group/leave`, { method: "POST", token, body: { id: gid } });
      if (!r.ok) return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't leave the group.");
      S.groups = S.groups.filter((x) => x.id !== gid); save();
      navStack.length = 0; toast(`You left ${g.name}`); location.hash = "groups"; sync(); return;
    }
    if (act === "unpin") { S.read.pin = Number(t.dataset.seq); saveRead(); return render(); }
    if (act === "alerts-dismiss") { S.read.alertsDismissed = true; saveRead(); return render(); }
    if (act === "alerts-banner" || act === "alerts-on") return alertsNudge();
    if (act === "install") return installSheet({ keyUrl: keyUrl() });
    if (act === "install-step") { const st = store.get("asc.setup." + code, {}); st.home = Date.now(); store.set("asc.setup." + code, st); installSheet({ keyUrl: keyUrl() }); return; }
    if (act === "share-invite-step") { const st = store.get("asc.setup." + code, {}); st.invite = Date.now(); store.set("asc.setup." + code, st); shareOrCopy(S.show.name, `Join the ${S.show.name} show chat. Code ${code}:`, `${origin}/s/${code}`); lastHtml = ""; return render(); }
    if (act === "cards-step" || act === "card-step") { const st = store.get("asc.setup." + code, {}); st[act === "cards-step" ? "cards" : "card"] = Date.now(); store.set("asc.setup." + code, st); return; }
    if (act === "setup-close") { navStack.length = 0; location.hash = "group"; return; }
    if (act === "setup-hide") { S.read.setupDone = true; saveRead(); navStack.length = 0; location.hash = "group"; return; }
    if (act === "new-piece") return newPieceSheet();
    if (act === "held-ok" || act === "held-no") {
      t.disabled = true;
      const r = await api(`/show/${code}/held/decide`, { method: "POST", token, body: { id: t.dataset.id, approve: act === "held-ok" } });
      if (!r.ok) { t.disabled = false; return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't do that."); }
      S.held = r.data.held || [];
      toast(act === "held-ok" ? "Approved. It's posted now." : "Removed");
      lastHtml = ""; return render();
    }
    if (act === "toggle-sold") {
      const pc = S.gallery.pieces.find((x) => x.id === t.dataset.pid); if (!pc) return;
      pc.sold = !pc.sold; galRev++; toast(pc.sold ? "Marked sold" : "Marked available"); await galSave(); ensureFeed(true); lastHtml = ""; return render();
    }
    if (act === "dm-new") { const i = $("#dm-q"); if (i) { i.focus(); return; } const l = $(".listlabel") || $(".convo"); if (l) l.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (act === "dm-piece") {
      const ch = dmCh(t.dataset.aid);
      if (!S.draft["c:" + ch]) S.draft["c:" + ch] = t.dataset.title ? `About ${t.dataset.title}: ` : "";
      return go("dm:" + t.dataset.aid);
    }
    if (act === "test-alert") {
      const reg = await navigator.serviceWorker.ready;
      reg.showNotification("Show Chat", { body: "Alerts are working on this phone.", icon: "/icon-192.png", badge: "/badge-96.png" });
      return;
    }
    if (act === "copy") return copyText(t.dataset.text);
    if (act === "all-booths") { S.allBooths = true; lastHtml = ""; return render(); }
    if (act === "map-add" || act === "map-del") {
      let body = { img: null };
      if (act === "map-add") {
        const ph = await new Promise((resolve) => { const input = document.createElement("input"); input.type = "file"; input.accept = "image/*"; input.onchange = async () => { const f = input.files && input.files[0]; if (!f) return resolve(null); try { resolve({ full: await blobToDataUrl(await compressImage(f, 2400, 0.85)), thumb: await blobToDataUrl(await compressImage(f, 900, 0.8)) }); } catch { resolve(null); } }; input.click(); });
        if (!ph) return;
        toast("Adding the map…");
        const [a, b] = await Promise.all([uploadPhoto(code, token, ph.full), uploadPhoto(code, token, ph.thumb)]);
        if (!a.ok || !b.ok) return toast(a.data.error || b.data.error || "Couldn't add the map. Check your signal.");
        body = { img: a.data.id, thumb: b.data.id };
      } else if (!confirm("Remove the show map from the visitor app?")) return;
      const r = await api(`/show/${code}/map`, { method: "POST", token, body });
      if (!r.ok) return toast(r.data.error || "Couldn't save the map.");
      toast(act === "map-add" ? "Map added. Visitors see it now." : "Map removed");
      return loadData();
    }
    if (act === "letter-preview") {
      const r = await api(`/show/${code}/letter/preview`, { method: "POST", token, body: { note: $("#lt-note") ? $("#lt-note").value : undefined } });
      if (!r.ok) return toast(r.data.error || "Couldn't make a preview.");
      const w = openSheet(`<div class="sheet-hero"><h3>Preview</h3><p class="small">Subject: ${esc(r.data.subject)}</p></div><iframe class="letterframe" title="Letter preview" sandbox=""></iframe>`, { label: "Letter preview" });
      const f = w.querySelector("iframe"); if (f) f.srcdoc = r.data.html;
      return;
    }
    if (act === "letter-send") {
      if (!confirm("Send the collector letter now? Each person who signed up gets news from the artists they liked. The next one can't go out for three months.")) return;
      const r = await api(`/show/${code}/letter/send`, { method: "POST", token, body: { note: $("#lt-note") ? $("#lt-note").value : undefined }, timeout: 120000 });
      if (!r.ok) return toast(r.data.error || "Couldn't send.");
      S.letter = r.data.letter; lastHtml = ""; render();
      return toast(`Sent to ${r.data.sent} ${r.data.sent === 1 ? "person" : "people"}${r.data.left ? `. ${r.data.left} left: press Send again` : ""}`);
    }
    if (act === "followup-send") {
      if (!confirm("Send the after-show emails now? Each visitor who asked gets their favorites once, and each artist gets their list once.")) return;
      const r = await api(`/show/${code}/followup/send`, { method: "POST", token, timeout: 90000 });
      toast(r.ok ? `Sent: ${r.data.followup.recaps} recap${r.data.followup.recaps === 1 ? "" : "s"} and ${r.data.followup.artists} artist list${r.data.followup.artists === 1 ? "" : "s"} so far` : r.data.error || "Couldn't send.");
      return loadData();
    }
    if (act === "hold") {
      const r = await api(`/show/${code}/hold/decide`, { method: "POST", token, body: { id: t.dataset.id, do: t.dataset.do, hours: Number(t.dataset.hours) || undefined } });
      if (!r.ok) return toast(r.data.error || "Couldn't save that. Check your signal.");
      const h = r.data.hold;
      toast({ held: `On hold until ${holdWhen(h.until)}. ${h.name.split(/\s+/)[0]} has been told.`, declined: `${h.name.split(/\s+/)[0]} has been told.`, released: "Released. It shows as available again.", sold: "Marked sold" }[h.status] || "Saved");
      return loadIns();
    }
    if (act === "sale-del") {
      if (!confirm("Remove this recorded sale?")) return;
      const r = await api(`/show/${code}/sale`, { method: "POST", token, body: { remove: t.dataset.id } });
      if (!r.ok) return toast(r.data.error || "Couldn't remove it.");
      return loadIns();
    }
    if (act === "gal-add-shot") return galAdd("shot");
    if (act === "gal-add-piece") return galAdd("piece");
    if (act === "gal-del-shot") { S.gallery.booth.splice(Number(t.dataset.i), 1); galRev++; render(); return galSave(); }
    if (act === "gal-del-piece") {
      const pc = S.gallery.pieces[Number(t.dataset.i)];
      if (!pc || !confirm(`Remove ${pc.title || "this piece"} from your QR page?`)) return;
      S.gallery.pieces.splice(Number(t.dataset.i), 1); galRev++; render(); return galSave();
    }
    if (act === "photo") {
      const form = t.closest("form"); const ch = form && form.dataset.compose;
      const photo = await pickPhoto(); if (!photo || !ch) return;
      const input = $("#compose-input"); const body = input ? input.value.trim() : "";
      if (input) { input.value = ""; S.draft["c:" + ch] = ""; }
      queue({ channel: ch, body, photo });
      return;
    }
    if (act === "send-thread") {
      const b = buyer(t.dataset.id); if (!b) return;
      const msgs = S.messages.filter((m) => m.ch === "buy:" + b.id);
      const nameOf = (id) => (id === S.me.id ? S.me.name : b.name || "You");
      const txt = transcript(code, msgs, nameOf, `Our conversation from ${S.show.name} (${S.me.name}${S.me.booth ? ", Booth " + S.me.booth : ""}):`, `Keep chatting here: ${buyerLink(b)}`);
      location.href = t.dataset.via === "email" ? mailHref(b.email, `Our conversation from ${S.show.name}`, txt) : smsHref(b.phone, txt);
      return;
    }
    if (act === "copy-buyer") { e.preventDefault(); const b = buyer(t.dataset.id); return b && copyText(buyerLink(b), "Their chat link is copied"); }
    if (act === "followed") { S.followup = null; setTimeout(render, 300); return; }
    if (act === "share-invite") return shareOrCopy(S.show.name, `Join the ${S.show.name} show chat. Code ${code}:`, `${origin}/s/${code}`);
    if (act === "leave") {
      if (Notes.pending(code)) await Notes.push(code);
      if (!confirm(`Sign out of this show on this phone? You'll need your sign-in link to get back in as yourself.${Notes.pending(code) ? " Some notes haven't been saved yet. They'll wait on this phone until you sign back in." : ""}`)) return;
      dropSession(code); location.href = "/?home"; return;
    }
    if (act === "link") {
      const m = member(t.dataset.id);
      const r = await api(`/show/${code}/member/link`, { method: "POST", token, body: { id: t.dataset.id } });
      if (!r.ok) return toast(r.data.error || "Couldn't make a link.");
      const link = `${origin}/s/${code}?k=${r.data.token}`;
      shareOrCopy(S.show.name, `${m ? m.name + ", h" : "H"}ere's your sign-in link for the ${S.show.name} show chat:`, link);
      toast("New link made. Their old sign-in stops working.");
    }
  });
  app.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === "c-form") return postComment();
    if (f.dataset.compose) {
      const ch = f.dataset.compose;
      const input = $("#compose-input");
      const body = input.value.trim();
      if (!body) return;
      input.value = ""; S.draft["c:" + ch] = ""; sendTyping(ch, true);
      if (ch.startsWith("buy:")) S.followup = { bid: ch.slice(4), text: body };
      queue({ channel: ch, body });
      input.focus();
      return;
    }
    if (f.id === "refer-form") {
      if (!S.refer.to) return;
      const to = member(S.refer.to);
      const toId = S.refer.to;
      queue({ channel: dmCh(toId), kind: "ref", body: (S.draft.refnote || "").trim(), meta: { to: toId, status: S.refer.status } });
      S.draft.refnote = ""; S.draft.refq = ""; S.refer = { to: null, status: "Walking over now", q: "" };
      toast(`Heads-up sent to ${to ? to.name : "them"}`);
      history.replaceState(null, "", "#dm:" + toId); render({ stick: true });
      return;
    }
    if (f.id === "ann-form") {
      const body = $("#ann-msg").value.trim();
      if (!body) return;
      S.draft.ann = "";
      queue({ channel: "ann", body, meta: { urgent: S.annUrgent, visitors: S.annVisitors } });
      if (S.annVisitors) toast("Sent to exhibitors and to visitors with show news on");
      return;
    }
    if (f.id === "me-form") {
      const body = { name: $("#me-name").value, booth: $("#me-booth").value, medium: $("#me-medium").value, instagram: $("#me-ig").value, bio: $("#me-bio").value, circleUrl: $("#me-circle") ? $("#me-circle").value : undefined, private: $("#me-private").checked };
      if ($("#me-phone")) { body.phone = $("#me-phone").value; body.email = $("#me-email").value; }
      return saveMe(body, "Saved");
    }
    if (f.id === "newgroup-form") {
      if (!S.ng.picked.length) return;
      const id = "g" + uid().replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 12);
      const btn = f.querySelector("button.btn"); if (btn) btn.disabled = true;
      const r = await api(`/show/${code}/group/create`, { method: "POST", token, body: { id, name: (S.draft.ngname || "").trim(), members: S.ng.picked } });
      if (btn) btn.disabled = false;
      if (!r.ok) return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't start the group.");
      putGroup(r.data.group);
      S.ng = { picked: [], q: "" }; S.draft.ngname = ""; S.draft.ngq = "";
      navStack.length = 0; navStack.push("groups");
      history.replaceState(null, "", "#g:" + r.data.group.id); render({ stick: true }); sync(); return;
    }
    if (f.id === "grename-form") {
      const gid = f.dataset.gid, name = $("#g-name").value.trim(); if (!name) return;
      const r = await api(`/show/${code}/group/rename`, { method: "POST", token, body: { id: gid, name } });
      if (!r.ok) return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't rename the group.");
      delete S.draft["gname:" + gid]; putGroup(r.data.group); toast("Renamed"); render(); sync(); return;
    }
    if (f.id === "sale-form") {
      const r = await api(`/show/${code}/sale`, { method: "POST", token, body: { piece: $("#sale-piece").value, amount: $("#sale-amount").value, source: $("#sale-source").value, title: $("#sale-title").value } });
      if (!r.ok) return toast(r.data.error || "Couldn't record the sale.");
      toast(r.data.sale.piece ? "Sale recorded and marked sold" : "Sale recorded");
      sync(); return loadIns();
    }
    if (f.id === "news-form") {
      const pieces = [...f.querySelectorAll('input[name="nw-pc"]:checked')].map((x) => x.value);
      if (pieces.length > 3) return toast("Pick up to 3 pieces");
      const r = await api(`/show/${code}/news`, { method: "POST", token, body: { text: $("#nw-text").value, next: $("#nw-next").value, pieces } });
      if (!r.ok) return toast(r.data.error || "Couldn't save. Check your signal.");
      S.news = r.data.news; toast("Saved. It goes in the next collector letter."); location.hash = "buyers"; return;
    }
    if (f.id === "letter-form") {
      const r = await api(`/show/${code}/letter`, { method: "POST", token, body: { note: $("#lt-note").value } });
      if (!r.ok) return toast(r.data.error || "Couldn't save.");
      S.letter = r.data.letter; return toast("Note saved");
    }
    if (f.id === "fu-form") {
      let tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
      const r = await api(`/show/${code}/show`, { method: "POST", token, body: { ends: $("#fu-ends").value, autoFollowup: $("#fu-auto").checked, tz } });
      if (!r.ok) return toast(r.data.error || "Couldn't save. Check your signal.");
      S.show = r.data.show; toast("Saved"); return loadData();
    }
    if (f.id === "show-form") {
      const r = await api(`/show/${code}/show`, { method: "POST", token, body: { name: $("#sh-name").value, venue: $("#sh-venue").value, dates: $("#sh-dates").value, artistsPost: $("#sh-artists").checked, commission: $("#sh-comm") ? $("#sh-comm").value : undefined } });
      if (!r.ok) return toast(r.data.error || "Couldn't save. Check your signal.");
      S.show = r.data.show; toast("Show details saved"); sync(); return;
    }
    if (f.id === "add-form") {
      const r = await api(`/show/${code}/member/add`, { method: "POST", token, body: { name: $("#add-name").value, booth: $("#add-booth").value, role: $("#add-dir").checked ? "director" : "artist" } });
      if (!r.ok) return toast(r.data.error || "Couldn't add them.");
      const link = `${origin}/s/${code}?k=${r.data.token}`;
      await sync(); render();
      shareOrCopy(S.show.name, `${r.data.member.name}, here's your sign-in link for the ${S.show.name} show chat:`, link);
    }
  });
  app.addEventListener("change", (e) => { if (e.target.id === "me-sound") { Sound.set(e.target.checked); if (e.target.checked) setTimeout(() => Sound.ping(), 50); } });
  app.addEventListener("keydown", (e) => {
    if (e.target.id === "compose-input" && e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) {
      e.preventDefault(); e.target.form.requestSubmit();
    }
  });

  function putGroup(g) {
    if (!g) return;
    const i = S.groups.findIndex((x) => x.id === g.id);
    if (i >= 0) S.groups[i] = g; else S.groups.push(g);
    save();
  }
  async function saveMe(body, done) {
    const r = await api(`/show/${code}/me`, { method: "POST", token, body });
    if (!r.ok) return toast(r.status === 0 ? "Couldn't save. Check your signal." : r.data.error || "Couldn't save.");
    S.me = r.data.me;
    const i = S.members.findIndex((x) => x.id === S.me.id);
    if (i >= 0) S.members[i] = { ...S.members[i], ...S.me };
    for (const k of Object.keys(S.draft)) if (k.startsWith("me:")) delete S.draft[k];
    save(); toast(done); render(); sync();
  }
  // Site pings (Art-Talk-Back#71): a private link the artist pastes into their site's Studio.
  document.addEventListener("click", async (e) => {
    const b = e.target.closest && e.target.closest("[data-ping-key]");
    if (!b) return;
    b.disabled = true;
    const r = await api(`/show/${code}/ping-key`, { method: "POST", token, body: {} });
    b.disabled = false;
    if (!r.ok) return toast(r.data.error || "Couldn't make the link. Check your signal.");
    const out = $("#me-ping");
    if (out) { out.hidden = false; out.value = r.data.url; out.select(); }
    try { await navigator.clipboard.writeText(r.data.url); toast("Copied. Paste it in Studio → Site → Ping now."); } catch { toast("Copy the link below into Studio → Site → Ping now."); }
  });
  // One reaction per person per message: tap the same one again to take it off.
  async function react(seq, e) {
    if (!seq) return;
    const before = (S.reactions[seq] || {})[S.me.id] || "";
    const next = before === e ? "" : e;
    applyReactions([{ seq, who: S.me.id, e: next }]);
    render({ soft: true });
    const r = await api(`/show/${code}/react`, { method: "POST", token, body: { seq, e: next } });
    if (r.status === 401) return signedOut();
    if (!r.ok) {
      applyReactions([{ seq, who: S.me.id, e: before }]); render({ soft: true });
      return toast(r.status === 0 ? "No signal right now. Try that again when you're connected." : r.data.error || "Couldn't add that reaction.");
    }
    save();
  }
  reactGestures(app, { mine: (seq) => (S.reactions[seq] || {})[S.me.id] || "", toggle: react });
  // Double-tap a picture to clap for it, like a heart on Instagram.
  postTaps(app, { open: (k) => go("post:" + k), like: (k) => { if (prxMine(code)[k] !== "clap") prxToggle(k, "clap"); } });
  edgeSwipeBack(app, () => (parentOf(view()) !== view() && !tabs().some(([t]) => t === view()) ? goBack : null));

  const keyUrl = () => `/s/${code}?k=${token}${location.hash}`;
  function alertsNudge() {
    const art = S.me.role === "artist";
    alertsSheet({
      title: "Never miss a buyer",
      text: art ? "Get a buzz when a buyer messages you, someone comments on your work, or another artist sends a buyer your way." : "Get a buzz for direct messages, group chats and replies.",
      preview: art ? { title: "Buyer message: Jordan", body: "Is the tall blue vase still available? Do you ship?" } : { title: S.show.name, body: "Maya Lindqvist: See you at load-in!" },
      enable: async () => { const r = await ensurePush(code, token, { ask: true }); S.alerts = r.ok ? "on" : "off"; render(); return r; },
      keyUrl: keyUrl(),
    });
  }
  async function turnOnAlerts() {
    const r = await ensurePush(code, token, { ask: true });
    S.alerts = r.ok ? "on" : "off";
    if (r.ok) toast("Alerts are on");
    else { toast(alertsHelp(r.reason)); const h = $("#alert-help"); if (h) h.textContent = alertsHelp(r.reason); if (r.reason === "ios-home") go("me"); }
    render();
  }

  // ----- start -----
  setManifest(`/s/${code}?k=${token}`, S.show.name);
  render({ stick: true });
  sync().then(() => { connect(); flush(); });
  if (S.alerts === "on") ensurePush(code, token).then((r) => { if (!r.ok && r.reason !== "offline") { S.alerts = "off"; render({ soft: true }); } });
  // First open from the Home Screen: offer notifications once, while the phone is in hand.
  if (S.alerts !== "on" && isStandalone() && !store.get("asc.nudged." + code, false) && pushSupported() && Notification.permission === "default") {
    store.set("asc.nudged." + code, Date.now()); setTimeout(alertsNudge, 900);
  }
}

// ---------- buyer page (from the QR card) ----------
async function Buyer(code, artistId) {
  const key = `${code}/${artistId}`;
  const k = takeKeyFromUrl();
  if (k) saveBuyer(key, { token: k });
  // Coming from the visitor app (?from=v), or straight from the booth's QR card. ?piece= opens with that piece picked.
  const qs = new URLSearchParams(location.search);
  const fromApp = qs.get("from") === "v", wantPiece = qs.get("piece") || null;
  if (fromApp || wantPiece) history.replaceState(null, "", location.pathname + location.hash);
  const V = visitorState(code);
  if (!V.S.via) V.S.via = fromApp ? "show" : "artist";
  const CK = "asc.bcache." + key;
  const cached = store.get(CK, {});
  AV_CODE = code;
  let typingUntil = 0, typingSentAt = 0;
  const B = { artist: cached.artist || null, show: cached.show || null, buyer: cached.buyer || null, gallery: cached.gallery || null, piece: null, reactions: cached.reactions || {}, messages: cached.messages || [], outbox: store.get("asc.boutbox." + key, []), online: true, alerts: pushSupported() && Notification.permission === "granted" ? "on" : "off" };
  let ws = null, backoff = 1000, openedAt = 0, flushing = false, lastHtml = "", sendTries = 0, retryTimer = null, lastPong = Date.now();

  let info = await api(`/show/${code}/artist?id=${artistId}`, { timeout: 10000 });
  if (!info.ok && info.status !== 404 && !B.artist) {
    // Weak signal at the booth: say so and keep trying by itself.
    app.innerHTML = `<section class="screen"><div class="empty"><h3>Waiting for signal</h3><p>This page will open by itself as soon as your phone connects.</p><button class="btn small" onclick="location.reload()">Try again</button></div></section>`;
    for (let i = 0; i < 40 && !info.ok && info.status !== 404; i++) {
      await new Promise((r) => { const t = setTimeout(r, retryDelay(i)); addEventListener("online", () => { clearTimeout(t); r(); }, { once: true }); });
      info = await api(`/show/${code}/artist?id=${artistId}`, { timeout: 10000 });
    }
  }
  if (info.ok) { B.artist = info.data.artist; B.show = info.data.show; if (info.data.gallery) B.gallery = info.data.gallery; }
  else if (!B.artist) {
    app.innerHTML = `<section class="screen"><div class="empty"><h3>${info.status === 404 ? "This card isn't active" : "Can't load this page"}</h3><p>${info.status === 404 ? "The artist may have left the show chat." : "Check your signal and try again."}</p><button class="btn small" onclick="location.reload()">Try again</button></div></section>`;
    return;
  }
  const A = () => B.artist;
  const first = () => (A().name || "the artist").split(/\s+/)[0];
  if (wantPiece && B.gallery && B.gallery.pieces.some((x) => x.id === wantPiece)) B.piece = wantPiece;
  V.visit({ artist: artistId, via: fromApp ? "list" : "qr" });
  V.on(() => { lastHtml = ""; render(); });
  const boothN = () => normBooth(A().booth);
  function bFavBtn() {
    const n = V.S.favs.length;
    return `<a class="favbtn" href="/v/${esc(code)}#saved" aria-label="Your favorites, ${n} saved">${HEART(n > 0)}<span>${n}</span></a>`;
  }
  function boothHeart() {
    const on = V.isFav("b:" + boothN());
    return boothN() ? `<button type="button" class="heart ${on ? "on" : ""}" data-bfav-booth aria-pressed="${on}" aria-label="${on ? "Saved. Tap to remove" : "Save this booth"}">${HEART(on)}</button>` : "";
  }
  const sess = () => buyerSessions()[key];
  const saveCache = () => store.set(CK, { artist: B.artist, show: B.show, buyer: B.buyer, gallery: B.gallery, reactions: B.reactions, messages: B.messages.slice(-500) });
  const meId = () => (B.buyer && B.buyer.id) || "";
  function setReaction(x) {
    const map = B.reactions[x.seq] || (B.reactions[x.seq] = {});
    if (x.e) map[x.who] = x.e; else delete map[x.who];
    if (!Object.keys(map).length) delete B.reactions[x.seq];
  }
  const saveOutbox = () => store.set("asc.boutbox." + key, B.outbox);
  document.title = `Message ${A().name}`;

  function merge(list) {
    const have = new Set(B.messages.map((m) => m.seq));
    let added = false;
    for (const m of list || []) if (!have.has(m.seq)) { B.messages.push(m); added = true; }
    if (added) {
      B.messages.sort((a, b) => a.seq - b.seq);
      const ids = new Set(list.map((m) => m.id));
      B.outbox = B.outbox.filter((o) => !ids.has(o.id)); saveOutbox(); saveCache();
    }
    return added;
  }
  async function sync() {
    const s = sess(); if (!s) return;
    const r = await api(`/show/${code}/buyer/sync?since=0`, { token: s.token });
    if (r.status === 401) { const all = buyerSessions(); delete all[key]; store.set("asc.buyers", all); render(); return; }
    if (!r.ok) { B.online = r.status !== 0; return render(); }
    B.online = true; B.buyer = r.data.buyer; if (r.data.artist) B.artist = r.data.artist; if (r.data.gallery) B.gallery = r.data.gallery;
    if (r.data.reactions) { B.reactions = {}; for (const x of r.data.reactions) setReaction(x); }
    merge(r.data.messages); saveCache(); render();
  }
  async function flush() {
    const s = sess(); if (flushing || !B.outbox.length) return;
    flushing = true;
    while (B.outbox.length) {
      const item = B.outbox[0];
      if (item.photo && !s) break;
      if (item.photo && s) {
        const up = await uploadPhoto(code, s.token, item.photo);
        if (!up.ok) { if (up.status === 0 || up.status >= 500 || up.status === 429) { B.online = up.status !== 0; break; } B.outbox.shift(); saveOutbox(); toast(up.data.error || "That photo couldn't be sent."); continue; }
        item.meta = { img: up.data.id }; delete item.photo; saveOutbox();
      }
      let r;
      if (!s) r = await api(`/show/${code}/buyer/start`, { method: "POST", body: { ...item, artist: artistId } });
      else r = await api(`/show/${code}/buyer/send`, { method: "POST", token: s.token, body: item });
      if (r.ok) {
        sendTries = 0; B.online = true;
        if (!s && r.data.token) { saveBuyer(key, { token: r.data.token }); B.buyer = r.data.buyer; setManifest(`/b/${code}/${artistId}?k=${r.data.token}`, `${A().name}`); connect(); }
        B.outbox.shift(); saveOutbox(); merge([r.data.message]);
        if (!s) { flushing = false; return flush(); }
        continue;
      }
      if (r.status === 0 || r.status >= 500 || r.status === 429) { B.online = r.status !== 0; break; }
      B.outbox.shift(); saveOutbox(); toast(r.data.error || "That message couldn't be sent.");
    }
    flushing = false;
    clearTimeout(retryTimer);
    if (B.outbox.length) retryTimer = setTimeout(flush, retryDelay(sendTries++));
    render();
  }
  function connect() {
    const s = sess(); if (!s || (ws && ws.readyState <= 1)) return;
    ws = new WebSocket(`${WS_BASE}/api/show/${code}/ws?t=${encodeURIComponent(s.token)}`);
    ws.onopen = () => { openedAt = Date.now(); lastPong = Date.now(); sync(); flush(); ws.send(JSON.stringify({ t: "vis", v: document.visibilityState === "visible" })); };
    ws.onmessage = (e) => {
      lastPong = Date.now(); if (e.data === "pong") return;
      let d; try { d = JSON.parse(e.data); } catch { return; }
      if (d.t === "typing") { if (d.who === artistId) { typingUntil = d.stop ? 0 : Date.now() + 6000; render(); if (!d.stop) setTimeout(render, 6100); } return; }
      if (d.t === "msg" && d.m.from === artistId) typingUntil = 0;
      if (d.t === "msg" && merge([d.m])) {
        const sc = $("#scroller"), away = sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight >= 80;
        render();
        if (d.m.from === artistId) {
          Sound.ping();
          if (away) toast(`New reply from ${first()}`, () => { const s2 = $("#scroller"); if (s2) s2.scrollTo({ top: s2.scrollHeight, behavior: "smooth" }); });
        }
      } else if (d.t === "gallery") { B.gallery = d.g; saveCache(); render(); }
      else if (d.t === "react") { setReaction(d); saveCache(); render(); }
    };
    ws.onclose = () => { ws = null; if (openedAt && Date.now() - openedAt > 15000) backoff = 1000; openedAt = 0; setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 20000); };
  }
  setInterval(() => {
    // A socket that stopped answering on flaky wifi gets closed, so it reconnects instead of sitting silent.
    if (ws && ws.readyState === 1) { if (Date.now() - lastPong > 70000) { try { ws.close(); } catch {} return; } ws.send("ping"); }
    else if (sess()) { sync(); connect(); }
  }, 20000);
  document.addEventListener("visibilitychange", () => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "vis", v: document.visibilityState === "visible" })); if (document.visibilityState === "visible") { sync(); flush(); connect(); } });
  addEventListener("online", () => { B.online = true; sendTries = 0; flush(); sync(); connect(); });
  addEventListener("offline", () => { B.online = false; render(); });

  // The artist's page reads like an Instagram profile: photo, counts, bio, then their work.
  function head() {
    const a = A(), g = B.gallery || { booth: [], pieces: [] };
    const nc = g.pieces.reduce((n, pc) => n + (cCount(pc.id) || 0), 0), sold = g.pieces.filter((x) => x.sold).length;
    return `<div class="ig-head">${a.photo ? `<button type="button" class="profphoto" data-photo="${esc(imgUrl(code, a.photo))}" aria-label="Open photo">${avatar(a, "xl")}</button>` : avatar(a, "xl")}
        <div class="ig-stats"><span><b>${g.pieces.length}</b><span>piece${g.pieces.length === 1 ? "" : "s"}</span></span><span><b>${nc}</b><span>comment${nc === 1 ? "" : "s"}</span></span><span><b>${a.booth ? esc(a.booth) : sold}</b><span>${a.booth ? "booth" : "sold"}</span></span></div></div>
      <div class="ig-name"><h3>${esc(a.name)}</h3><div class="md">${esc([a.medium, B.show && B.show.name].filter(Boolean).join(" · "))}</div></div>
      ${a.bio ? `<p class="ig-bio">${linkify(a.bio)}</p>` : ""}
      <div class="ig-btns"><button type="button" class="btn small" data-focus-msg>Message</button>${sessions()[code] ? "" : followBtn(V, a)}${a.instagram ? `<a class="btn small ghost" href="https://instagram.com/${encodeURIComponent(a.instagram)}" target="_blank" rel="noopener">@${esc(a.instagram)}</a>` : ""}${boothHeart()}</div>`;
  }
  // Comment counts per piece come from the show's gallery feed.
  let FEED = feedCache[code] || store.get("asc.feed." + code, null);
  const cCount = (pid) => { const p = FEED && FEED.posts.find((x) => x.artist === artistId && x.piece.id === pid); return p ? p.comments : 0; };
  loadFeed(code).then((d) => { if (d) { FEED = d; lastHtml = ""; render(); } });
  const pctx = () => ({
    me: sessions()[code] ? sessions()[code].id : (V.S.me || {}).id, mod: !!(sessions()[code] && sessions()[code].id === artistId), canLike: true,
    liked: (aid, pid) => V.isFav(`p:${aid}:${pid}`), own: (id) => !!(sessions()[code] && sessions()[code].id === id),
    dm: (a, pc) => `href="#" data-ask="${esc(pc.id)}"`, dmLabel: `Ask ${first()} about this`,
    rx: (key) => { const p = bPost(key); return p ? p.rx : null; },
    hold: sessions()[code] ? null : (a, pc) => holdBtn(V, artistId, pc, "btn small ghost dmbtn"),
  });
  const bPost = (key) => { const [aid, pid] = key.split("."); return FEED && FEED.posts.find((x) => x.artist === aid && x.piece.id === pid); };
  let drawPost = null;
  PRX_CTX = { code, token: () => (sessions()[code] ? sessions()[code].token : V.ensure()), post: bPost, redraw: () => { if (drawPost) drawPost(); } };
  // Tap a piece: it opens as a post with its comments, in a sheet over the page.
  function openPost(pid) {
    const pc = pieceById(pid); if (!pc) return;
    const ck = artistId + "/" + pid;
    const draw = () => {
      if (!SHEET || SHEET.pid !== pid) return;
      const box = SHEET.el.querySelector(".postwrap");
      if (box) box.innerHTML = postDetailHtml(code, A(), pc, commentCache[ck], pctx());
    };
    const needName = !sessions()[code] && !(V.S.me || {}).name;
    const w = openSheet(`<div class="postwrap">${postDetailHtml(code, A(), pc, commentCache[ck], pctx())}</div>${commentForm({ needName })}`, { cls: "post-sheet", label: pc.title || "Piece" });
    SHEET.pid = pid; drawPost = draw;
    loadComments(code, artistId, pid).then(draw);
    w.addEventListener("click", async (e) => {
      const hb = e.target.closest("[data-hold]");
      if (hb) { closeSheet(true); return holdFlow(V, A(), pc); }
      const ask = e.target.closest("[data-ask]");
      if (ask) { e.preventDefault(); closeSheet(); B.piece = ask.dataset.ask; render(); const box = $("#b-msg") || $("#b-input"); if (box) { box.focus(); box.scrollIntoView({ block: "center", behavior: "smooth" }); } return; }
      const lk = e.target.closest("[data-like]");
      if (lk) { likePiece(pid); return draw(); }
      const del = e.target.closest("[data-c-del]");
      if (del) {
        if (!confirm("Remove this comment?")) return;
        const tk = sessions()[code] ? sessions()[code].token : V.S.token;
        const r = await api(`/show/${code}/comment/delete`, { method: "POST", token: tk, body: { id: del.dataset.cDel } });
        if (!r.ok) return toast(r.data.error || "Couldn't remove it.");
        commentCache[ck] = (commentCache[ck] || []).filter((c) => c.id !== del.dataset.cDel); draw();
      }
    });
    w.addEventListener("submit", async (e) => {
      e.preventDefault();
      const el = w.querySelector("#c-input"), nm = w.querySelector("#c-name"), body = el.value.trim();
      if (!body) return;
      if (nm && !nm.value.trim()) { nm.focus(); return toast("Add your name so the artist knows who's commenting"); }
      const t = sessions()[code] ? sessions()[code].token : await V.ensure();
      if (!t) return toast("No signal right now. Try again when you're connected.");
      const r = await sendComment(code, t, { id: uid(), artist: artistId, piece: pid, body, name: nm ? nm.value.trim() : "" }, w.querySelector("#c-form"));
      if (!r.ok) return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't post that.");
      if (nm) { V.S.me = { ...(V.S.me || {}), name: nm.value.trim() }; nm.remove(); }
      el.value = "";
      if (r.data.held) return toast(HELD_NOTE);
      commentCache[ck] = [...(commentCache[ck] || []), r.data.comment];
      const post = FEED && FEED.posts.find((x) => x.artist === artistId && x.piece.id === pid); if (post) post.comments++;
      draw(); lastHtml = ""; render();
      const sh = w.querySelector(".sheet"); if (sh) sh.scrollTop = sh.scrollHeight;
    });
  }
  function likePiece(pid) {
    const pc = pieceById(pid); if (!pc) return;
    const hk = `p:${artistId}:${pc.id}`, on = !V.isFav(hk);
    V.setFav({ type: "piece", artist: artistId, piece: pc.id, on }, { type: "piece", booth: boothN(), artist: { id: artistId, name: A().name, booth: A().booth }, piece: { id: pc.id, title: pc.title, price: pc.price, sold: pc.sold, img: pc.img, thumb: pc.thumb || pc.img } });
    if (on) toast("Saved to your favorites");
  }
  function igButton() {
    const a = A();
    return a.instagram ? `<a class="btn igbtn" href="https://ig.me/m/${encodeURIComponent(a.instagram)}" target="_blank" rel="noopener">Message @${esc(a.instagram)} on Instagram</a>` : "";
  }
  const pieceById = (id) => (id && B.gallery && B.gallery.pieces.find((x) => x.id === id)) || null;
  function galleryHtml(grid) {
    const g = B.gallery;
    if (!g || (!g.booth.length && !g.pieces.length)) return "";
    const shots = g.booth.length ? `<div class="bstrip">${g.booth.map((x, i) => `<button type="button" class="bshot" data-photo="${esc(imgUrl(code, x.img))}" aria-label="Open booth photo ${i + 1}"><img src="${esc(imgUrl(code, x.thumb || x.img))}" alt="${esc(A().name)}'s booth" loading="lazy"></button>`).join("")}</div>` : "";
    const pcs = g.pieces.map((pc) => {
      const on = B.piece === pc.id, title = pc.title || "Untitled";
      const hk = `p:${artistId}:${pc.id}`, hon = V.isFav(hk);
      const nc = cCount(pc.id);
      return `<div class="pcard ${on ? "on" : ""} ${pc.sold ? "sold" : ""}"><div class="pimgwrap"><button type="button" class="pimg" data-open-piece="${esc(pc.id)}" aria-label="Open ${esc(title)} and its comments"><img src="${esc(imgUrl(code, pc.thumb || pc.img))}" alt="${esc(title)}" loading="lazy">${pc.sold ? `<span class="soldtag">Sold</span>` : holdTag(pc)}${nc ? `<span class="ccount">${ICON.comment}${nc}</span>` : ""}</button><button type="button" class="heart ${hon ? "on" : ""}" data-bfav="${esc(pc.id)}" aria-pressed="${hon}" aria-label="${hon ? "Saved. Tap to remove" : "Save " + esc(title)}">${HEART(hon)}</button></div>
        <span class="pt">${esc(title)}</span>${pc.price || pc.note ? `<span class="pp">${esc([pc.price, pc.note].filter(Boolean).join(" · "))}</span>` : ""}
        <button type="button" class="btn small ${on ? "" : "ghost"}" data-piece="${esc(pc.id)}" aria-pressed="${on}">${on ? "Asking about this" : "Ask about this"}</button>${sessions()[code] ? "" : holdBtn(V, artistId, pc, "btn small plain")}</div>`;
    }).join("");
    return `<div class="gallery">${shots ? `<p class="label">At the booth</p>${shots}` : ""}${pcs ? `<p class="label">${grid ? "Tap a piece to ask about it" : "Pieces"}</p><div class="${grid ? "pgrid" : "pstrip"}">${pcs}</div>` : ""}</div>`;
  }
  function pieceChip() {
    const pc = pieceById(B.piece);
    if (!pc) return "";
    return `<div class="pchip"><img src="${esc(imgUrl(code, pc.thumb || pc.img))}" alt=""><span class="grow">About <b>${esc(pc.title || "this piece")}</b></span><button type="button" data-piece-clear aria-label="Don't attach this piece">✕</button></div>`;
  }
  function pendingPiece(o) {
    const pc = pieceById(o.pieceId);
    return pc ? `<span class="pref"><img src="${esc(imgUrl(code, pc.thumb || pc.img))}" alt=""><span>About <b>${esc(pc.title || "this piece")}</b></span></span>` : "";
  }
  function takePiece(item) {
    const pc = pieceById(B.piece);
    if (pc) { item.pieceId = pc.id; item.piece = pc.title || "this piece"; }
    B.piece = null;
    return item;
  }
  function thread() {
    const items = B.messages.map((m) => {
      if (m.kind === "move") return `<p class="sys moved">${esc(m.body.replace(/^.*? moved/, "You moved"))}</p>`;
      const mine = m.from !== artistId;
      const pills = rxPills(m.seq, B.reactions[m.seq], meId(), (id) => (id === meId() ? "You" : id === artistId ? A().name : ""));
      return `<div class="msg ${mine ? "me" : ""}" data-seq="${m.seq}">${mine ? "" : avatar(A(), "sm")}<div class="body rxz">${pieceCard(code, m)}${m.meta && m.meta.img ? photoHtml(imgUrl(code, m.meta.img)) : ""}${m.body ? `<div class="bubble">${pieceInline(m)}${linkify(m.body)}</div>` : ""}${pills}<span class="state">${mine ? "You" : esc(first())} · ${fmtDay(m.ts)} ${fmtTime(m.ts)}</span></div></div>`;
    }).join("") + (typingUntil > Date.now() ? `<div class="msg typing" role="status">${avatar(A(), "sm")}<div class="body"><div class="bubble dots" aria-hidden="true"><i></i><i></i><i></i></div><span class="state">${esc(first())} is typing</span></div></div>` : "") + B.outbox.map((o) => `<div class="msg me pending"><div class="body">${pendingPiece(o)}${o.photo ? photoHtml(o.photo) : ""}${o.body ? `<div class="bubble">${linkify(o.body)}</div>` : ""}<span class="state">${B.online ? "Sending…" : "Waiting for signal, it'll send by itself"}</span></div></div>`).join("");
    return `<div class="msgs" style="padding:0">${items}</div>`;
  }

  function carryOn() {
    const a = A(), b = B.buyer || {};
    const opts = [];
    if (a.phone || b.phone) opts.push(["text", a.phone ? `Text ${esc(first())}` : `Have ${esc(first())} text me`]);
    const autoMail = B.show && B.show.mail && b.email;
    if (a.email || b.email) opts.push(["email", autoMail ? "Carry on by email" : a.email ? `Email ${esc(first())}` : `Have ${esc(first())} email me`]);
    if (a.instagram) opts.push(["instagram", "Instagram DM"]);
    if (!opts.length) return "";
    return `<div class="card carry"><p class="label">Rather carry on somewhere else?</p>
      <div class="btnrow">${opts.map(([k, l]) => `<button type="button" class="btn small ${k === "instagram" ? "igbtn" : "ghost"}" data-move="${k}">${l}</button>`).join("")}</div>
      <label class="check"><input type="checkbox" id="move-all" checked> Bring the whole conversation, photos included</label></div>`;
  }
  async function moveTo(to) {
    const a = A(), b = B.buyer || {}, s = sess();
    const all = !!($("#move-all") && $("#move-all").checked);
    const me = b.name || "a buyer";
    const link = `${SITE}/b/${code}/${artistId}?k=${s.token}`;
    const nameOf = (id) => (id === artistId ? a.name : b.name || "Me");
    const txt = all
      ? transcript(code, B.messages, nameOf, `Hi ${first()}, it's ${me} from your QR card at ${B.show ? B.show.name : "the show"}. Here's our conversation so far:`, `Our chat: ${link}`)
      : `Hi ${first()}, it's ${me} from your QR card at ${B.show ? B.show.name : "the show"}.`;
    api(`/show/${code}/buyer/move`, { method: "POST", token: s.token, body: { id: uid(), to, all } }).then((r) => { if (r.ok) { merge([r.data.message]); B.buyer = r.data.buyer; saveCache(); render(); } });
    if (to === "instagram") {
      try { navigator.clipboard.writeText(txt); } catch {}
      window.open(`https://ig.me/m/${encodeURIComponent(a.instagram)}`, "_blank", "noopener");
      toast(all ? "Conversation copied. Paste it into the Instagram chat." : "Opening Instagram");
      return;
    }
    if (to === "email" && B.show && B.show.mail && b.email) { toast(`Sent to ${b.email}. ${first()}'s replies will come there too.`); return; }
    if (to === "text" && a.phone) { location.href = smsHref(a.phone, txt); return; }
    if (to === "email" && a.email) { location.href = mailHref(a.email, `From ${me}: ${B.show ? B.show.name : "your QR card"}`, txt); return; }
    toast(`Done. ${first()} will ${to === "text" ? "text" : "email"} you${all ? " the whole conversation" : ""}.`);
  }

  function render() {
    const s = sess();
    const active = document.activeElement ? document.activeElement.id : null;
    const keep = {}; for (const el of $$("input,textarea", app)) keep[el.id] = el.value;
    const prev = $("#scroller");
    const atBottom = !prev || prev.scrollHeight - prev.scrollTop - prev.clientHeight < 80;
    let html;
    if (!s && !B.outbox.length) {
      html = `<section class="screen"><div class="scroll"><form class="pad" id="start">
        ${head()}
        ${galleryHtml(true)}
        <div class="field"><label class="label" for="b-msg">Message ${esc(first())}</label>${pieceChip()}<textarea class="textarea" id="b-msg" required maxlength="2000" placeholder="${pieceById(B.piece) ? "Is it still available? Do you ship?" : "Is the blue piece still available? Do you ship?"}"></textarea></div>
        <div class="oq"><p class="label" style="color:var(--accent)">How should ${esc(first())} reply?</p>
          <div class="field"><label class="label" for="b-phone">Your phone, for a text back</label><input class="input" id="b-phone" type="tel" autocomplete="tel" maxlength="30" placeholder="(305) 555-0100" value="${esc((V.S.me || {}).phone || "")}"></div>
          <div class="field"><label class="label" for="b-email">Or your email</label><input class="input" id="b-email" type="email" autocomplete="email" maxlength="120" placeholder="you@email.com" value="${esc((V.S.me || {}).email || "")}"></div>
          <div class="field"><label class="label" for="b-name">Your name</label><input class="input" id="b-name" autocomplete="name" maxlength="60" value="${esc((V.S.me || {}).name || "")}"></div>
          <p class="small">Both are optional. ${B.show && B.show.mail ? "If you add an email, replies come there too, and they" : "Replies"} also show on this page, so you can keep chatting here any time.</p></div>
        <button class="btn" id="b-go">Send to ${esc(first())}</button>
        ${igButton() ? `<div class="or">or</div>${igButton()}` : ""}
        <p class="small" style="text-align:center">No account or app needed. Only ${esc(first())} sees your message.</p>
      </form></div></section>`;
    } else {
      const b = B.buyer || {};
      const needContact = !b.phone && !b.email;
      html = `<section class="screen">
        <div class="appbar"><div class="grow"><h2>${esc(A().name)}</h2><div class="sub">${esc([A().booth ? "Booth " + A().booth : "", B.show && B.show.name].filter(Boolean).join(" · "))}</div></div>${bFavBtn()}${A().instagram ? `<a class="iconbtn" href="https://ig.me/m/${encodeURIComponent(A().instagram)}" target="_blank" rel="noopener" aria-label="Message on Instagram"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg></a>` : ""}</div>
        ${!B.online ? `<div class="banner warn" style="margin-top:8px"><span class="grow">No signal. Your message will send when you're back.</span></div>` : ""}
        <div class="scroll" id="scroller"><div class="pad">
          ${galleryHtml(false)}
          ${thread()}
          ${needContact && s ? `<form class="oq" id="contact"><p class="label" style="color:var(--accent)">Get ${esc(first())}'s reply by text</p><input class="input" id="c-phone" type="tel" autocomplete="tel" placeholder="Your phone" maxlength="30"><input class="input" id="c-email" type="email" autocomplete="email" placeholder="Or your email" maxlength="120"><button class="btn small">Save</button></form>` : ""}
          ${s && B.alerts !== "on" && (pushSupported() || isIOS()) ? `<button class="btn ghost small" id="b-alerts">${ICON.bell} Get a notification when ${esc(first())} replies</button>` : ""}
          ${s && !sessions()[code] && !V.follows(artistId) ? `<button class="btn ghost small" data-follow>Follow ${esc(first())} for news of new work</button>` : ""}
          ${s ? carryOn() : ""}
          ${s ? `<button class="btn ghost small" id="b-save">Save this conversation (copy your private link)</button>` : ""}
        </div></div>
        ${B.piece ? `<div class="chipwrap">${pieceChip()}</div>` : ""}
        <form class="composer" id="b-compose"><button class="photobtn" type="button" id="b-photo" aria-label="Send a photo">${PHOTO_ICON}</button><div class="pill"><textarea class="input" rows="1" id="b-input" placeholder="Message ${esc(first())}" aria-label="Message"></textarea><button class="send" aria-label="Send">${ICON.send}</button></div></form>
      </section>`;
    }
    if (html === lastHtml) return;
    lastHtml = html;
    drawKeepingComposer(app, html, "#b-compose", true);
    const sc = $("#scroller"); if (sc && atBottom) sc.scrollTop = sc.scrollHeight;
    for (const [id, v] of Object.entries(keep)) { const el = document.getElementById(id); if (el && v && !el.value) el.value = v; }
    if (active) { const el = document.getElementById(active); if (el && document.activeElement !== el) el.focus(); }
  }

  app.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (e.target.id === "start") {
      const body = $("#b-msg").value.trim(); if (!body) return;
      B.outbox.push(takePiece({ id: uid(), body, name: $("#b-name").value, phone: $("#b-phone").value, email: $("#b-email").value }));
      B.buyer = { name: $("#b-name").value, phone: $("#b-phone").value, email: $("#b-email").value };
      Sound.sent(); saveOutbox(); lastHtml = ""; render(); flush();
    } else if (e.target.id === "b-compose") {
      const el = $("#b-input"); const body = el.value.trim(); if (!body) return;
      el.value = ""; Sound.sent(); buyerTyping(true); B.outbox.push(takePiece({ id: uid(), body })); saveOutbox(); render(); flush();
    } else if (e.target.id === "contact") {
      const r = await api(`/show/${code}/buyer/me`, { method: "POST", token: sess().token, body: { phone: $("#c-phone").value, email: $("#c-email").value } });
      if (r.ok) { B.buyer = r.data.buyer; saveCache(); toast(`Saved. ${first()} can text or email you now.`); render(); } else toast(r.data.error || "Couldn't save. Check your signal.");
    }
  });
  async function react(seq, e) {
    const s = sess(); if (!s || !seq || !meId()) return;
    const before = (B.reactions[seq] || {})[meId()] || "";
    const next = before === e ? "" : e;
    setReaction({ seq, who: meId(), e: next }); render();
    const r = await api(`/show/${code}/react`, { method: "POST", token: s.token, body: { seq, e: next } });
    if (!r.ok) { setReaction({ seq, who: meId(), e: before }); render(); toast(r.status === 0 ? "No signal right now. Try that again when you're connected." : r.data.error || "Couldn't add that reaction."); }
    else saveCache();
  }
  reactGestures(app, { mine: (seq) => (B.reactions[seq] || {})[meId()] || "", toggle: react });
  function buyerTyping(stop) {
    if (!ws || ws.readyState !== 1 || !meId()) return;
    const now = Date.now();
    if (stop) { if (!typingSentAt) return; typingSentAt = 0; }
    else { if (now - typingSentAt < 2500) return; typingSentAt = now; }
    try { ws.send(JSON.stringify({ t: "typing", ch: "buy:" + meId(), stop })); } catch {}
  }
  app.addEventListener("input", (e) => { if (e.target.id === "b-input") buyerTyping(!e.target.value.trim()); });
  app.addEventListener("click", async (e) => {
    const rp = e.target.closest("[data-rx]");
    if (rp) return react(Number(rp.dataset.rseq), rp.dataset.rx);
    const hf = e.target.closest("[data-bfav]");
    if (hf) {
      const pc = pieceById(hf.dataset.bfav); if (!pc) return;
      const hk = `p:${artistId}:${pc.id}`, on = !V.isFav(hk);
      V.setFav({ type: "piece", artist: artistId, piece: pc.id, on }, { type: "piece", booth: boothN(), artist: { id: artistId, name: A().name, booth: A().booth }, piece: { id: pc.id, title: pc.title, price: pc.price, sold: pc.sold, img: pc.img, thumb: pc.thumb || pc.img } });
      if (on) toast("Saved to your favorites");
      return;
    }
    if (e.target.closest("[data-follow]")) return followFlow(V, A(), B.show || {});
    const hb = e.target.closest("[data-hold]");
    if (hb) { const pc = pieceById(hb.dataset.hold.split(".")[1]); if (pc) holdFlow(V, A(), pc); return; }
    if (e.target.closest("[data-bfav-booth]")) {
      const n = boothN(), on = !V.isFav("b:" + n);
      V.setFav({ type: "booth", booth: n, artist: artistId, on }, { type: "booth", booth: n, artist: { id: artistId, name: A().name, booth: A().booth } });
      if (on) toast("Booth saved to your favorites");
      return;
    }
    const mv = e.target.closest("[data-move]");
    if (mv) return moveTo(mv.dataset.move);
    const op = e.target.closest("[data-open-piece]");
    if (op) return openPost(op.dataset.openPiece);
    if (e.target.closest("[data-focus-msg]")) { const box = $("#b-msg") || $("#b-input"); if (box) { box.focus(); box.scrollIntoView({ block: "center", behavior: "smooth" }); } return; }
    const pk = e.target.closest("[data-piece]");
    if (pk) {
      B.piece = B.piece === pk.dataset.piece ? null : pk.dataset.piece;
      render();
      const box = $("#b-msg") || $("#b-input");
      if (box && B.piece) { box.focus(); box.scrollIntoView({ block: "center", behavior: "smooth" }); }
      return;
    }
    if (e.target.closest("[data-piece-clear]")) { B.piece = null; render(); return; }
    if (e.target.closest("#b-photo")) {
      const photo = await pickPhoto(); if (!photo) return;
      B.outbox.push(takePiece({ id: uid(), body: "", photo })); saveOutbox(); render(); flush(); return;
    }
    if (e.target.id === "b-alerts") {
      alertsSheet({
        title: `Know when ${first()} replies`, text: "Your phone buzzes when there's a reply, even with this page closed.",
        preview: { title: `${A().name} replied`, body: "Yes it is! I ship anywhere in the US." },
        enable: async () => { const r = await ensurePush(code, sess().token, { ask: true }); B.alerts = r.ok ? "on" : "off"; render(); return r; },
        keyUrl: `/b/${code}/${artistId}?k=${sess().token}`,
      });
    }
    if (e.target.id === "b-save") copyText(`${SITE}/b/${code}/${artistId}?k=${sess().token}`, "Private link copied. Save it to come back to this chat.");
  });

  render();
  if (V.S.token) V.sync();
  if (sess()) { setManifest(`/b/${code}/${artistId}?k=${sess().token}`, A().name); sync(); connect(); flush(); if (B.alerts === "on") ensurePush(code, sess().token); }
  else if (B.outbox.length) flush();
}

// ---------- visitors: walk the show, heart what they like, no account ----------
const HEART = (on) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4 7.2 4c2 0 3.6 1.1 4.8 2.8C13.2 5.1 14.8 4 16.8 4c3.6 0 5.8 3.6 4.5 7.1-1.8 4.8-9.3 9.4-9.3 9.4z"/></svg>`;
// Same rule as the server: "booth b-012", "B12" and "b 12" are all booth B12.
function normBooth(v) {
  return String(v == null ? "" : v).toUpperCase().replace(/^\s*BOOTH\s*/, "").replace(/[^A-Z0-9]/g, "").replace(/(^|[A-Z])0+(?=\d)/g, "$1").slice(0, 12);
}
const favKey = (f) => (f.type === "piece" ? `p:${f.artist}:${f.piece}` : f.type === "booth" ? `b:${normBooth(f.booth)}` : `s:${f.sid}`);
const visitorStates = {};
// One visitor per show on this phone: favorites show at once and sync in the background, even on bad fair wifi.
function visitorState(code) {
  if (visitorStates[code]) return visitorStates[code];
  const K = "asc.v." + code;
  const S = Object.assign({ token: null, me: null, favs: [], ops: [], via: "", holds: [] }, store.get(K, {}));
  let flushing = false, tries = 0, timer = null, starting = null;
  const listeners = new Set();
  const save = () => store.set(K, { token: S.token, me: S.me, favs: S.favs, ops: S.ops, via: S.via, holds: S.holds });
  const emit = () => { for (const fn of listeners) try { fn(); } catch {} };
  const memberHere = () => !!sessions()[code];
  async function ensure(via = "show") {
    if (S.token) return S.token;
    if (!starting) starting = api(`/show/${code}/visitor/start`, { method: "POST", body: { via: S.via || via } }).then((r) => {
      starting = null;
      if (r.ok) { S.token = r.data.token; S.me = r.data.visitor; save(); }
      return S.token;
    });
    return starting;
  }
  function applyOps(list) {
    const map = new Map(list.map((f) => [f.k, f]));
    for (const o of S.ops) { if (o.body.on === false) map.delete(o.k); else map.set(o.k, { ...(map.get(o.k) || {}), ...o.local, k: o.k, pending: true }); }
    return [...map.values()];
  }
  async function sync() {
    if (!S.token) return;
    const r = await api(`/show/${code}/visitor/me`, { token: S.token });
    if (r.status === 401) { S.token = null; S.me = null; save(); return; }
    if (!r.ok) return;
    S.me = r.data.visitor; S.favs = applyOps(r.data.favs); S.holds = r.data.holds || []; save(); emit();
  }
  async function flush() {
    if (flushing || !S.ops.length) return;
    flushing = true; clearTimeout(timer);
    while (S.ops.length) {
      const o = S.ops[0];
      if (!(await ensure())) break;
      if (o.photo) {
        const [a, b] = await Promise.all([uploadPhoto(code, S.token, o.photo), uploadPhoto(code, S.token, o.thumb || o.photo)]);
        if (!a.ok || !b.ok) { if ([0, 429].includes(a.status) || a.status >= 500 || [0, 429].includes(b.status) || b.status >= 500) break; S.ops.shift(); S.favs = S.favs.filter((f) => f.k !== o.k); save(); emit(); toast("That photo couldn't be saved."); continue; }
        o.body.img = b.data.id; delete o.photo; delete o.thumb; save();
      }
      const r = await api(`/show/${code}/visitor/fav`, { method: "POST", token: S.token, body: o.body });
      if (r.ok) {
        tries = 0; S.ops.shift();
        const i = S.favs.findIndex((f) => f.k === o.k);
        const still = S.ops.some((x) => x.k === o.k);
        if (!still) {
          if (r.data.fav) { if (i >= 0) S.favs[i] = r.data.fav; else S.favs.push(r.data.fav); }
          else if (i >= 0) S.favs.splice(i, 1);
        }
        save(); emit(); continue;
      }
      if (r.status === 401) { S.token = null; save(); continue; }
      if (r.status === 0 || r.status >= 500 || r.status === 429) break;
      S.ops.shift(); save();
      if (o.body.on !== false) { S.favs = S.favs.filter((f) => f.k !== o.k); emit(); }
      toast(r.data.error || "That couldn't be saved.");
    }
    flushing = false;
    if (S.ops.length) timer = setTimeout(flush, retryDelay(tries++));
  }
  // body: {type, artist, piece, booth, sid, note, on}; local: what to show right away.
  function setFav(body, local, extra = {}) {
    const k = favKey(body);
    S.ops.push({ k, body, local: { ...local, k }, ...extra });
    if (body.on === false) S.favs = S.favs.filter((f) => f.k !== k);
    else { const i = S.favs.findIndex((f) => f.k === k); const v = { ...(i >= 0 ? S.favs[i] : {}), ...local, k, pending: true }; if (i >= 0) S.favs[i] = v; else S.favs.push(v); }
    save(); emit(); flush();
    return k;
  }
  const isFav = (k) => S.favs.some((f) => f.k === k);
  function visit(body) {
    if (memberHere()) return;
    ensure(body.via === "qr" ? "artist" : "show").then((t) => { if (t) api(`/show/${code}/visitor/visit`, { method: "POST", token: t, body }); });
  }
  async function update(body) {
    const t = await ensure();
    if (!t) return { ok: false, data: { error: "No connection. Try again when you have signal." } };
    const r = await api(`/show/${code}/visitor/me`, { method: "POST", token: t, body });
    if (r.ok) { S.me = r.data.visitor; save(); emit(); }
    return r;
  }
  function adopt(k) { if (k && k !== S.token) { S.token = k; save(); } }
  const follows = (aid) => !!(S.me && (S.me.follows || []).some((x) => x.id === aid));
  async function follow(aid, on, extra = {}) {
    const t = await ensure();
    if (!t) return { ok: false, data: { error: "No signal right now. Try again when you're connected." } };
    const r = await api(`/show/${code}/visitor/follow`, { method: "POST", token: t, body: { artist: aid, on, ...extra } });
    if (r.ok) { S.me = r.data.visitor; save(); emit(); }
    return r;
  }
  // The newest hold request this visitor made for a piece, if any.
  const holdOf = (aid, pid) => (S.holds || []).find((h) => h.artist === aid && h.piece === pid) || null;
  async function hold(body) {
    const t = await ensure();
    if (!t) return { ok: false, data: { error: "No signal right now. Try again when you're connected." } };
    const r = await api(`/show/${code}/visitor/hold`, { method: "POST", token: t, body });
    if (r.ok) { S.holds = [r.data.hold, ...(S.holds || []).filter((h) => h.id !== r.data.hold.id)]; save(); emit(); sync(); }
    return r;
  }
  addEventListener("online", () => { tries = 0; flush(); sync(); });
  const api_ = { S, ensure, sync, flush, setFav, isFav, visit, update, adopt, follows, follow, holdOf, hold, on: (fn) => listeners.add(fn), off: (fn) => listeners.delete(fn), link: () => (S.token ? `${SITE}/v/${code}?k=${S.token}#saved` : "") };
  visitorStates[code] = api_;
  if (S.ops.length) setTimeout(flush, 300);
  return api_;
}

// Follow an artist with just an email: one tap when we already have it, otherwise a short sheet that asks.
function followBtn(V, a, cls = "btn small") {
  const on = V.follows(a.id);
  return `<button type="button" class="${cls} ${on ? "ghost" : ""} followbtn" data-follow="${esc(a.id)}" aria-pressed="${on}">${on ? "Following" : "Follow"}</button>`;
}
// Ask to hold: the button's words follow the request (asked, held for you, on hold for someone else).
function holdWhen(ts) { return new Date(ts).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }); }
function holdBtn(V, aid, pc, cls = "btn small ghost") {
  if (pc.sold) return "";
  const h = V.holdOf(aid, pc.id);
  if (h && h.status === "asked") return `<button type="button" class="${cls} holdbtn" disabled>Hold asked</button>`;
  if (h && h.status === "held" && h.until > Date.now()) return `<button type="button" class="${cls} holdbtn" disabled>Held for you</button>`;
  if (pc.held) return `<button type="button" class="${cls} holdbtn" disabled>On hold</button>`;
  return `<button type="button" class="${cls} holdbtn" data-hold="${esc(aid + "." + pc.id)}">Ask to hold</button>`;
}
function holdStatusText(h) {
  if (!h) return "";
  return { asked: "You asked the artist to hold this", held: h.until > Date.now() ? `Held for you until ${holdWhen(h.until)}` : "Your hold has ended", declined: "The artist couldn't hold this", released: "The artist released the hold", lapsed: "Your hold has ended", sold: "Marked sold" }[h.status] || "";
}
function holdFlow(V, a, pc) {
  const first = String(a.name || "the artist").split(/\s+/)[0];
  const me = V.S.me || {};
  const w = openSheet(`<form class="followform" id="hold-form"><div class="sheet-hero"><h3>Ask ${esc(first)} to hold it</h3><p class="hint"><b>${esc(pc.title || "Untitled")}</b>${pc.price ? ` · ${esc(pc.price)}` : ""}<br>${esc(first)} gets it on their phone and can hold it for a day or two. Nothing is charged.</p></div>
    <div class="field"><label class="label" for="hd-name">Your name</label><input class="input" id="hd-name" autocomplete="name" maxlength="60" required value="${esc(me.name || "")}"></div>
    <div class="row2"><div class="field"><label class="label" for="hd-phone">Phone</label><input class="input" id="hd-phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(me.phone || "")}"></div>
    <div class="field"><label class="label" for="hd-email">Or email</label><input class="input" id="hd-email" type="email" autocomplete="email" maxlength="120" value="${esc(me.email || "")}"></div></div>
    <div class="field"><label class="label" for="hd-note">Note (optional)</label><input class="input" id="hd-note" maxlength="160" placeholder="I'll be back at 3pm with my partner"></div>
    <p class="small">Only ${esc(first)} sees your details. You'll hear back here${pushSupported() ? " and by notification if they're on" : ""}.</p>
    <button class="btn" id="hd-go">Send hold request</button><button type="button" class="btn plain" data-sheet-close>Not now</button></form>`, { label: "Ask to hold " + (pc.title || "") });
  const form = w.querySelector("#hold-form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = (id) => form.querySelector(id).value.trim();
    if (!val("#hd-phone") && !val("#hd-email")) return toast(`Add a phone or email so ${first} can reach you`);
    const btn = form.querySelector("#hd-go"); btn.disabled = true;
    const r = await V.hold({ artist: a.id, piece: pc.id, name: val("#hd-name"), phone: val("#hd-phone"), email: val("#hd-email"), note: val("#hd-note") });
    btn.disabled = false;
    if (!r.ok) return toast(r.data.error || "Couldn't send that. Check your signal.");
    closeSheet(); toast(`Sent. ${first} will answer on their phone.`);
  });
}
const LETTER_WORDS = (showName) => `Send me the ${showName || "show"} collector letter: a short note a few times a year with new work from artists I liked. No ads. Leave anytime.`;
async function followFlow(V, a, show = {}) {
  const mailOn = !!show.mail;
  const first = String(a.name || "the artist").split(/\s+/)[0];
  const fail = (r) => toast(r.data.error || "Couldn't do that. Check your signal.");
  if (V.follows(a.id)) {
    if (!confirm(`Stop following ${a.name}?`)) return;
    const r = await V.follow(a.id, false);
    return r.ok ? toast(`You stopped following ${first}`) : fail(r);
  }
  const done = () => toast(`Following ${first}. You'll hear when there's new work.${mailOn && !(V.S.me || {}).confirmed ? " Check your email to confirm." : ""}`);
  if ((V.S.me || {}).email) { const r = await V.follow(a.id, true); return r.ok ? done() : fail(r); }
  const me = V.S.me || {};
  const w = openSheet(`<form class="followform" id="follow-form"><div class="sheet-hero"><h3>Follow ${esc(a.name)}</h3><p class="hint">Hear when ${esc(first)} has new work or a new show. Just your email, no account.</p></div>
    <div class="field"><label class="label" for="fl-email">Email</label><input class="input" id="fl-email" type="email" autocomplete="email" maxlength="120" required placeholder="you@email.com"></div>
    <div class="field"><label class="label" for="fl-name">Your name (optional)</label><input class="input" id="fl-name" autocomplete="name" maxlength="60" value="${esc(me.name || "")}"></div>
    <p class="small">${esc(first)} will see your email. You can stop following any time.</p>
    ${/^https:\/\//.test(a.circleUrl || "") ? `<p class="small"><a href="${esc(a.circleUrl)}" target="_blank" rel="noopener">Join ${esc(first)}'s collector circle</a> for show dates, early previews and private showings.</p>` : ""}
    ${me.letter ? "" : `<label class="check"><input type="checkbox" id="fl-letter"> ${esc(LETTER_WORDS(show.name))}</label>`}
    <button class="btn" id="fl-go">Follow ${esc(first)}</button><button type="button" class="btn plain" data-sheet-close>Not now</button></form>`, { label: "Follow " + a.name });
  const form = w.querySelector("#follow-form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("#fl-go"); btn.disabled = true;
    const lt = form.querySelector("#fl-letter");
    const r = await V.follow(a.id, true, { email: form.querySelector("#fl-email").value.trim(), name: form.querySelector("#fl-name").value.trim(), letter: !!(lt && lt.checked) });
    btn.disabled = false;
    if (!r.ok) return fail(r);
    closeSheet(); done();
  });
}

async function Visitor(code) {
  const V = visitorState(code);
  const k = takeKeyFromUrl();
  if (k) V.adopt(k);
  if (!V.S.via) { V.S.via = "show"; }
  // The link in the welcome email confirms the address.
  if (new URLSearchParams(location.search).get("confirm")) {
    history.replaceState(null, "", location.pathname + location.hash);
    if (V.S.token) api(`/show/${code}/visitor/confirm`, { method: "POST", token: V.S.token }).then((r) => { if (r.ok) { V.S.me = r.data.visitor; toast("Thanks, your email is confirmed"); V.sync(); } });
  }
  const CK = "asc.vinfo." + code;
  const info = store.get(CK, {});
  const I = { show: info.show || null, booths: info.booths || [], news: info.news || [], booth: info.boothCache || {}, online: true };
  let lastHtml = "";
  async function loadInfo() {
    const r = await api(`/show/${code}/visit/info`, { timeout: 10000 });
    if (r.ok) { I.show = r.data.show; I.booths = r.data.booths; I.news = r.data.news || []; I.online = true; store.set(CK, { show: I.show, booths: I.booths, news: I.news, boothCache: I.booth }); }
    else { I.online = false; if (r.status === 404) I.missing = true; }
    return r;
  }
  if (!I.show) {
    app.innerHTML = `<section class="screen"><div class="boot">Opening the show…</div></section>`;
    let r = await loadInfo();
    for (let i = 0; i < 40 && !r.ok && r.status !== 404; i++) {
      app.innerHTML = `<section class="screen"><div class="empty"><h3>Waiting for signal</h3><p>This page opens by itself as soon as your phone connects.</p></div></section>`;
      await new Promise((res) => { const t = setTimeout(res, retryDelay(i)); addEventListener("online", () => { clearTimeout(t); res(); }, { once: true }); });
      r = await loadInfo();
    }
    if (!r.ok) { app.innerHTML = `<section class="screen"><div class="empty"><h3>${r.status === 404 ? "No show with that code" : "Can't reach Show Chat"}</h3><p>${r.status === 404 ? "Check the code on your ticket or the show sign." : "Check your signal and try again."}</p><button class="btn small" onclick="location.reload()">Try again</button></div></section>`; return; }
  } else loadInfo().then(() => render());
  setManifest(`/v/${code}`, I.show.name);

  const view = () => decodeURIComponent(location.hash.slice(1));
  const go = (h) => { location.hash = h; };
  const first = (n) => String(n || "the artist").split(/\s+/)[0];
  const favs = () => V.S.favs;
  const count = () => favs().length;
  const thumbSrc = (f) => (f.local ? f.local : f.type === "piece" && f.piece && f.piece.thumb ? imgUrl(code, f.piece.thumb) : f.img ? imgUrl(code, f.img) : "");
  const artistLink = (a, piece) => `/b/${code}/${a.id}?from=v${piece ? "&piece=" + encodeURIComponent(piece) : ""}`;

  async function loadBooth(n) {
    const r = await api(`/show/${code}/visit/booth?b=${encodeURIComponent(n)}`, { timeout: 10000 });
    if (r.ok) { I.booth[n] = r.data; store.set(CK, { show: I.show, booths: I.booths, boothCache: I.booth }); }
    else if (!I.booth[n]) I.booth[n] = { booth: n, error: r.status === 0 ? "offline" : "error" };
    render();
  }

  const fav = () => `<a class="favbtn" href="#saved" data-vgo="saved" aria-label="Your favorites, ${count()} saved">${HEART(count() > 0)}<span>${count()}</span></a>`;
  function bar(title, sub, back) {
    if (!back) return `<div class="appbar large"><div class="grow"><div class="sub">${sub}</div><h2>${title}</h2></div>${fav()}</div>`;
    const label = { home: "Show", saved: "Saved", feed: "Gallery" }[back] || "Back";
    return `<div class="appbar nav"><a class="backbtn" href="#${back === "home" ? "" : back}" data-vgo="${back === "home" ? "" : back}" aria-label="Back">${ICON.back}<span>${label}</span></a><div class="grow"><h2>${title}</h2>${sub ? `<div class="sub">${sub}</div>` : ""}</div><div class="navx">${fav()}</div></div>`;
  }
  const vtabs = (cur) => tabBar([["home", "Show", 0], ["feed", "Gallery", 0], ["saved", "Saved", 0]], cur, "data-vtab");
  // Who comments: an exhibitor signed in on this phone comments as themselves; everyone else as a visitor.
  const memberSess = () => sessions()[code];
  const vctx = () => ({
    me: memberSess() ? memberSess().id : (V.S.me || {}).id, mod: false, canLike: !memberSess(),
    liked: (aid, pid) => V.isFav(`p:${aid}:${pid}`), own: (id) => !!memberSess() && memberSess().id === id,
    dm: (a, pc) => `href="${esc(artistLink(a, pc.id))}"`, dmLabel: "",
    rx: (key) => { const p = feedPost(key); return p ? p.rx : null; },
    hold: memberSess() ? null : (a, pc) => holdBtn(V, a.id, pc, "btn small ghost dmbtn"),
  });
  let FEED = feedCache[code] || store.get("asc.feed." + code, null), feedAt = 0;
  const feedPost = (key) => { const [aid, pid] = key.split("."); return FEED && FEED.posts.find((x) => x.artist === aid && x.piece.id === pid); };
  PRX_CTX = { code, token: () => (memberSess() ? memberSess().token : V.ensure()), post: feedPost, redraw: () => { lastHtml = ""; render(); } };
  function ensureFeed(force) { if (!force && FEED && Date.now() - feedAt < 30000) return; feedAt = Date.now(); loadFeed(code).then((d) => { if (d) { FEED = d; lastHtml = ""; render(); } }); }
  function vFeed() {
    ensureFeed();
    return `<section class="screen root">${bar("Gallery", esc(I.show.name))}<div class="scroll">${feedHtml(code, FEED, vctx())}</div>${vtabs("feed")}</section>`;
  }
  function postOf(key) {
    const [aid, pid] = key.split(".");
    const p = FEED && FEED.posts.find((x) => x.artist === aid && x.piece.id === pid);
    return { aid, pid, a: FEED && FEED.artists[aid], pc: p && p.piece };
  }
  function vPost(key) {
    const { aid, pid, a, pc } = postOf(key);
    if (!a || !pc) { ensureFeed(true); return `<section class="screen">${bar("Gallery", "", "feed")}<div class="empty"><p>${FEED ? "That piece isn't listed any more." : "Opening…"}</p></div></section>`; }
    const ck = aid + "/" + pid;
    if (!(ck in commentCache)) { commentCache[ck] = null; loadComments(code, aid, pid).then(() => { lastHtml = ""; render(); }); }
    const needName = !memberSess() && !(V.S.me || {}).name;
    return `<section class="screen">${bar(esc(pc.title || "Untitled"), esc(a.name), "feed")}<div class="scroll">${postDetailHtml(code, a, pc, commentCache[ck], vctx())}</div>${commentForm({ needName })}</section>`;
  }
  function toggleLike(key, only) {
    const { aid, pid, a, pc } = postOf(key);
    if (!a || !pc || memberSess()) return;
    const k = `p:${aid}:${pid}`, on = !V.isFav(k);
    if (only && !on) return;
    V.setFav({ type: "piece", artist: aid, piece: pid, on }, { type: "piece", booth: normBooth(a.booth), artist: { id: aid, name: a.name, booth: a.booth }, piece: { id: pc.id, title: pc.title, price: pc.price, sold: pc.sold, img: pc.img, thumb: pc.thumb || pc.img } });
    if (on) toast("Liked and saved to your favorites");
  }
  async function postComment() {
    const key = view().slice(2), [aid, pid] = key.split(".");
    const el = $("#c-input"), body = el ? el.value.trim() : "", nm = $("#c-name");
    if (!body) return;
    if (nm && !nm.value.trim()) { nm.focus(); return toast("Add your name so the artist knows who's commenting"); }
    const t = memberSess() ? memberSess().token : await V.ensure();
    if (!t) return toast("No signal right now. Try again when you're connected.");
    const r = await sendComment(code, t, { id: uid(), artist: aid, piece: pid, body, name: nm ? nm.value.trim() : "" }, $("#c-form"));
    if (!r.ok) return toast(r.status === 0 ? "No signal right now. Try again when you're connected." : r.data.error || "Couldn't post that.");
    if (nm && !memberSess()) { V.S.me = { ...(V.S.me || {}), name: nm.value.trim() }; }
    el.value = "";
    if (r.data.held) { lastHtml = ""; render(); return toast(HELD_NOTE); }
    const ck = aid + "/" + pid; commentCache[ck] = [...(commentCache[ck] || []), r.data.comment];
    const post = FEED && FEED.posts.find((x) => x.artist === aid && x.piece.id === pid);
    if (post) { post.comments++; post.recent = [...(post.recent || []), r.data.comment].slice(-2); }
    lastHtml = ""; render();
    const sc = $(".scroll", app); if (sc) sc.scrollTop = sc.scrollHeight;
    if (!memberSess() && pushSupported() && Notification.permission === "default" && !store.get("asc.vnudge." + code, 0)) {
      store.set("asc.vnudge." + code, Date.now());
      setTimeout(() => newsSheet(`Get a notification when ${(postOf(key).a || {}).name || "the artist"} replies`), 600);
    }
  }
  function newsSheet(title) {
    alertsSheet({
      title: title || "Get show news",
      text: "A buzz when an artist replies to you, and news from the show like talks and last-day deals. Nothing else.",
      preview: { title: I.show.name, body: "Live painting at 4pm by the entrance!" },
      enable: async () => { const t = await V.ensure(); if (!t) return { ok: false, reason: "offline" }; const r = await ensurePush(code, t, { ask: true }); if (r.ok) { store.set("asc.vpush." + code, 1); render(); } return r; },
      keyUrl: V.S.token ? `/v/${code}?k=${V.S.token}${location.hash}` : "",
    });
  }
  function showSub() { return esc([I.show.venue, I.show.dates].filter(Boolean).join(" · ")); }
  function recapCard() {
    const me = V.S.me || {};
    if (me.email || me.phone || !count()) return "";
    return `<a class="card tint recapcard" href="#me" data-vgo="me"><b>Get your favorites after the fair</b><span class="small">Add your email and you'll get one email with everything you saved, with prices and a button to message each artist.</span></a>`;
  }
  function newsHtml() {
    const n = I.news || [];
    const pushOn = pushSupported() && Notification.permission === "granted" && store.get("asc.vpush." + code, 0);
    return `${n.length ? `<div class="news" id="news"><p class="label">From the show</p>${n.slice(0, 3).map((x) => `<div class="newsitem ${x.urgent ? "urgent" : ""}"><span class="small">${esc(fmtDay(x.ts))} ${esc(fmtTime(x.ts))}</span><div class="tx">${linkify(x.body)}</div></div>`).join("")}</div>` : ""}
      ${pushOn ? "" : `<button type="button" class="galrow" data-vnews><span class="bi" aria-hidden="true">${ICON.bell}</span><span class="grow"><b>Get show news</b><span class="small">A notification when artists reply to you, and news from ${esc(I.show.name)}</span></span><span aria-hidden="true">›</span></button>`}`;
  }
  function vHome() {
    const recent = favs().filter(thumbSrc).slice(-6).reverse();
    return `<section class="screen root grouped">${bar(esc(I.show.name), showSub() || "Show guide")}
      <div class="scroll"><div class="pad">
        ${store.get("asc.vintro", 0) ? "" : `<div class="card intro"><button type="button" class="introx" data-vintro aria-label="Hide this">✕</button><b>Welcome to ${esc(I.show.name)}</b>
          <ol class="introsteps"><li><span class="bi" aria-hidden="true">${ICON.tFeed}</span><span>Browse the <b>Gallery</b>. Double-tap a piece to like it.</span></li><li><span class="bi" aria-hidden="true">${ICON.comment}</span><span>Comment, or <b>message the artist</b> directly. They get it on their phone.</span></li><li><span class="bi" aria-hidden="true">${ICON.tSaved}</span><span>Tap ${HEART(false)} to <b>save</b> favorites so you can find them later.</span></li></ol></div>`}
        ${newsHtml()}
        ${FEED && FEED.posts.length ? `<a class="card favsum" href="#feed" data-vgo="feed"><span class="grow"><b>Gallery</b><span class="small">${FEED.posts.length} piece${FEED.posts.length === 1 ? "" : "s"} from the artists. Like, comment, or message the artist.</span></span><span class="favthumbs">${FEED.posts.slice(0, 4).map((p) => `<img src="${esc(imgUrl(code, p.piece.thumb || p.piece.img))}" alt="">`).join("")}</span><span aria-hidden="true">›</span></a>` : ""}
        <form class="card boothform" id="v-booth"><label class="label" for="v-b">Go to a booth</label>
          <div class="boothrow"><input class="input code" id="v-b" maxlength="14" autocomplete="off" autocapitalize="characters" inputmode="text" placeholder="BOOTH #" required><button class="btn">Go</button></div>
          <p class="hint">Or scan the QR code at a booth with your phone's camera. Tap ${HEART(false)} on anything you like to save it.</p></form>
        ${I.show.map ? `<div class="card"><p class="label">Show map</p><button type="button" class="mapimg" data-photo="${esc(imgUrl(code, I.show.map.img))}" aria-label="Open the show map"><img src="${esc(imgUrl(code, I.show.map.thumb || I.show.map.img))}" alt="Map of ${esc(I.show.name)}" loading="lazy"></button><p class="small">Tap to zoom. Find a booth number, then type it above.</p></div>` : ""}
        ${count() ? `<a class="card favsum" href="#saved" data-vgo="saved"><span class="grow"><b>Your favorites</b><span class="small">${count()} saved</span></span>${recent.length ? `<span class="favthumbs">${recent.map((f) => `<img src="${esc(thumbSrc(f))}" alt="">`).join("")}</span>` : ""}<span aria-hidden="true">›</span></a>` : ""}
        ${recapCard()}
        ${I.booths.length ? `<div><p class="label" style="margin-bottom:6px">Booths with photos and messaging</p>${I.booths.map((b) => `<a class="person" href="#b=${esc(b.n)}" data-vgo="b=${esc(b.n)}" style="text-decoration:none;color:inherit">${b.cover ? `<img class="cover" src="${esc(imgUrl(code, b.cover))}" alt="" loading="lazy">` : avatar(b)}<span class="who"><span class="nm">${esc(b.name)} <span class="booth">${esc(b.booth)}</span></span>${b.medium ? `<span class="md">${esc(b.medium)}</span>` : ""}</span>${V.isFav("b:" + b.n) || favs().some((f) => f.booth === b.n) ? `<span class="hearted">${HEART(true)}</span>` : ""}</a>`).join("")}</div>` : ""}
        <p class="small" style="text-align:center">No account or app needed. Your favorites stay on this phone.${isStandalone() ? "" : ` <a href="#" data-vinstall>Add to Home Screen</a>`}</p>
      </div></div>${vtabs("home")}</section>`;
  }
  function heartBtn(k, attrs, label) {
    const on = V.isFav(k);
    return `<button type="button" class="heart ${on ? "on" : ""}" ${attrs} aria-pressed="${on}" aria-label="${on ? "Saved. Tap to remove" : esc(label)}">${HEART(on)}</button>`;
  }
  function snapsFor(n) {
    const list = favs().filter((f) => f.type === "snap" && f.booth === n);
    return `<div class="galgrid">${list.map((f) => `<div class="galtile"><button type="button" class="galimg" data-photo="${esc(f.local || imgUrl(code, f.img))}" aria-label="Open your photo"><img src="${esc(thumbSrc(f))}" alt="" loading="lazy"></button><button type="button" class="galx" data-unsnap="${esc(f.k)}" aria-label="Remove this photo">✕</button></div>`).join("")}<button type="button" class="galadd" data-snap="${esc(n)}">${PHOTO_ICON}<br>Take a photo</button></div>`;
  }
  function vBooth(n) {
    const d = I.booth[n];
    if (!d) { loadBooth(n); return `<section class="screen">${bar("Booth " + esc(n), esc(I.show.name), "home")}<div class="boot">Finding the booth…</div></section>`; }
    if (!d.fresh) { d.fresh = true; loadBooth(n).then(() => { if (I.booth[n]) I.booth[n].fresh = true; }); V.visit({ booth: n, artist: d.artist ? d.artist.id : "", via: V.S.lastVia || "booth" }); V.S.lastVia = ""; }
    if (d.error && !d.artist && !d.booth) return `<section class="screen">${bar("Booth " + esc(n), esc(I.show.name), "home")}<div class="empty"><p>${d.error === "offline" ? "No signal right now. This opens by itself when you're back." : "Couldn't load this booth."}</p></div></section>`;
    const a = d.artist, g = d.gallery;
    const boothFav = heartBtn("b:" + n, `data-fav-booth="${esc(n)}"`, "Save this booth");
    if (!a) {
      const bf = favs().find((f) => f.k === "b:" + n);
      return `<section class="screen">${bar("Booth " + esc(n), esc(I.show.name), "home")}
        <div class="scroll"><div class="pad">
          <div class="card"><div class="boothhead"><span class="grow"><h3>Booth ${esc(n)}</h3><span class="small">This artist isn't on Show Chat yet</span></span>${boothFav}</div>
            <p class="hint">Save the booth and take photos of what you like, so you can find it after the fair.</p>
            ${bf ? `<input class="input" id="v-note" maxlength="120" placeholder="Artist's name, or what you liked" value="${esc(bf.note || "")}" aria-label="Note for this booth">` : ""}</div>
          <div class="card"><p class="label">Your photos from this booth</p>${snapsFor(n)}<p class="small">Only you see these.</p></div>
        </div></div></section>`;
    }
    const pcs = g && g.pieces.length ? `<p class="label">Pieces</p><div class="pgrid">${g.pieces.map((pc) => {
      const pk = `p:${a.id}:${pc.id}`, title = pc.title || "Untitled";
      return `<div class="pcard ${pc.sold ? "sold" : ""}"><div class="pimgwrap"><button type="button" class="pimg" data-photo="${esc(imgUrl(code, pc.img))}" aria-label="Open photo of ${esc(title)}"><img src="${esc(imgUrl(code, pc.thumb || pc.img))}" alt="${esc(title)}" loading="lazy">${pc.sold ? `<span class="soldtag">Sold</span>` : holdTag(pc)}</button>${heartBtn(pk, `data-fav-piece="${esc(pc.id)}" data-artist="${esc(a.id)}"`, "Save " + title)}</div>
        <span class="pt">${esc(title)}</span>${pc.price || pc.note ? `<span class="pp">${esc([pc.price, pc.note].filter(Boolean).join(" · "))}</span>` : ""}
        <a class="btn small ghost" href="${esc(artistLink(a, pc.id))}">Ask about this</a>${memberSess() ? "" : holdBtn(V, a.id, pc, "btn small plain")}</div>`;
    }).join("")}</div>` : `<p class="hint">${esc(first(a.name))} hasn't added piece photos yet. You can take your own.</p>`;
    return `<section class="screen">${bar(esc(a.name), esc(["Booth " + (a.booth || n), a.medium].filter(Boolean).join(" · ")), "home")}
      <div class="scroll"><div class="pad">
        <div class="boothhead">${avatar(a, "lg")}<span class="grow"><h3>${esc(a.name)}</h3><span class="small">${esc(a.medium || "")}</span></span>${boothFav}</div>
        ${g && g.booth.length ? `<div class="bstrip">${g.booth.map((x) => `<button type="button" class="bshot" data-photo="${esc(imgUrl(code, x.img))}" aria-label="Open booth photo"><img src="${esc(imgUrl(code, x.thumb || x.img))}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}
        <div class="msgfollow"><a class="btn" href="${esc(artistLink(a))}">Message ${esc(first(a.name))}</a>${memberSess() ? "" : followBtn(V, a, "btn")}</div>
        <div class="gallery">${pcs}</div>
        <div class="card"><p class="label">Your own photos</p>${snapsFor(n)}</div>
      </div></div></section>`;
  }
  function vSaved() {
    const groups = new Map();
    for (const f of favs()) {
      const key = f.booth || (f.artist && normBooth(f.artist.booth)) || "?";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    const keys = [...groups.keys()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const body = keys.map((n) => {
      const list = groups.get(n);
      const a = (list.find((f) => f.artist) || {}).artist || (I.booths.find((b) => b.n === n) ? { id: I.booths.find((b) => b.n === n).id, name: I.booths.find((b) => b.n === n).name, booth: I.booths.find((b) => b.n === n).booth } : null);
      const items = list.filter((f) => f.type !== "booth").map((f) => {
        if (f.type === "piece") {
          const pc = f.piece || {};
          return `<div class="favitem ${pc.sold ? "sold" : ""}"><button type="button" class="pimg" ${pc.img ? `data-photo="${esc(imgUrl(code, pc.img))}"` : ""} aria-label="Open photo">${thumbSrc(f) ? `<img src="${esc(thumbSrc(f))}" alt="" loading="lazy">` : ""}${pc.sold ? `<span class="soldtag">Sold</span>` : ""}</button>
            <span class="pt">${esc(pc.gone ? "No longer listed" : pc.title || "Untitled")}</span>${pc.price ? `<span class="pp">${esc(pc.price)}</span>` : ""}${a && V.holdOf(a.id, pc.id) ? `<span class="pp holdnote">${esc(holdStatusText(V.holdOf(a.id, pc.id)))}</span>` : ""}
            <span class="favacts">${a && !pc.gone ? `<a class="linkbtn plain" href="${esc(artistLink(a, pc.id))}">Ask</a>` : ""}<button type="button" class="linkbtn" data-unfav="${esc(f.k)}">Remove</button></span></div>`;
        }
        return `<div class="favitem"><button type="button" class="pimg" data-photo="${esc(f.local || imgUrl(code, f.img))}" aria-label="Open your photo"><img src="${esc(thumbSrc(f))}" alt="" loading="lazy"></button><span class="pt">Your photo</span><span class="favacts"><button type="button" class="linkbtn" data-unfav="${esc(f.k)}">Remove</button></span></div>`;
      }).join("");
      const bf = list.find((f) => f.type === "booth");
      return `<div class="favgroup"><div class="favhead"><a href="#b=${esc(n)}" data-vgo="b=${esc(n)}" class="grow" style="color:inherit;text-decoration:none"><b>${esc(a ? a.name : "Booth " + n)}</b> <span class="booth">${esc(a && a.booth ? a.booth : n)}</span>${!a ? `<span class="small"> Not on Show Chat yet</span>` : ""}${bf && bf.note ? `<span class="small"> · ${esc(bf.note)}</span>` : ""}</a>${a ? `<a class="btn small ghost" href="${esc(artistLink(a))}">Message</a>` : ""}</div>
        ${items ? `<div class="favgrid">${items}</div>` : `<p class="small">You saved this booth.</p>`}</div>`;
    }).join("");
    return `<section class="screen root grouped">${bar("Your favorites", esc(I.show.name))}
      <div class="scroll"><div class="pad">
        ${recapCard()}
        ${count() ? body : `<div class="empty"><h3>Nothing saved yet</h3><p>Tap ${HEART(false)} on a piece or a booth and it shows up here.</p><a class="btn small" href="#" data-vgo="">Go to a booth</a></div>`}
        ${count() && (V.S.me || {}).email ? `<p class="small">${(V.S.me || {}).recap ? `After the fair you'll get these at ${esc(V.S.me.email)}.` : ""} <a href="#me" data-vgo="me">Change</a></p>` : ""}
      </div></div>${vtabs("saved")}</section>`;
  }
  function vMe() {
    const me = V.S.me || {};
    const fresh = !me.email && !me.phone;
    return `<section class="screen">${bar("After the fair", esc(I.show.name), "saved")}
      <div class="scroll"><form class="pad" id="v-me">
        <p class="hint">Leave your email and you'll get one email after the fair with everything you saved: photos, prices, what's sold, and a button to message each artist.</p>
        <div class="field"><label class="label" for="vm-email">Email</label><input class="input" id="vm-email" type="email" autocomplete="email" maxlength="120" value="${esc(me.email || "")}" placeholder="you@email.com"></div>
        <div class="row2"><div class="field"><label class="label" for="vm-phone">Phone (optional)</label><input class="input" id="vm-phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(me.phone || "")}"></div>
        <div class="field"><label class="label" for="vm-name">Name (optional)</label><input class="input" id="vm-name" autocomplete="name" maxlength="60" value="${esc(me.name || "")}"></div></div>
        <label class="check"><input type="checkbox" id="vm-recap" ${fresh || me.recap ? "checked" : ""}> Email me my favorites after the fair</label>
        <label class="check"><input type="checkbox" id="vm-artists" ${me.shareArtists ? "checked" : ""}> Let the artists I saved get in touch with me</label>
        <label class="check"><input type="checkbox" id="vm-show" ${me.shareShow ? "checked" : ""}> Share my contact with ${esc(I.show.name)} for future show news</label>
        <label class="check"><input type="checkbox" id="vm-letter" ${me.letter ? "checked" : ""}> ${esc(LETTER_WORDS(I.show.name))}</label>
        ${me.letter && !me.confirmed && I.show.mail ? `<p class="small">The letter starts once you tap the confirm link we emailed you.</p>` : ""}
        <p class="small">Each one is up to you. Artists and the show only see your contact if you tick their box.</p>
        <button class="btn">Save</button>
        ${(me.follows || []).length ? `<div class="card"><p class="label">Artists you follow</p>${me.follows.map((a) => `<div class="insrow"><span class="grow"><b>${esc(a.name)}</b>${a.booth ? ` <span class="booth">${esc(a.booth)}</span>` : ""}</span><button type="button" class="linkbtn" data-unfollow="${esc(a.id)}">Stop following</button></div>`).join("")}<p class="small">They see your email and can send you news of new work.</p></div>` : ""}
        ${V.S.token ? `<div class="card"><p class="label">Your favorites on another phone</p><p class="small">This private link opens your favorites anywhere. Keep it to yourself.</p><button type="button" class="btn small ghost" data-vcopy>Copy my private link</button></div>` : ""}
      </form></div></section>`;
  }

  let prevV = view();
  function render() {
    const v = view();
    const keep = {}; for (const el of $$("input,textarea", app)) if (el.id && el.type !== "checkbox") keep[el.id] = el.value;
    const active = document.activeElement ? document.activeElement.id : null;
    const sc = $(".scroll", app); const top = sc ? sc.scrollTop : 0;
    let html;
    if (v.startsWith("b=")) html = vBooth(normBooth(v.slice(2)));
    else if (v === "saved") html = vSaved();
    else if (v === "me") html = vMe();
    else if (v === "feed") html = vFeed();
    else if (v.startsWith("p=")) html = vPost(v.slice(2));
    else html = vHome();
    if (html === lastHtml) return;
    const same = app.dataset.vview === v;
    const ckeep = same && $("#c-input") ? { v: $("#c-input").value, n: $("#c-name") && $("#c-name").value } : null;
    lastHtml = html; app.innerHTML = html; app.dataset.vview = v;
    if (!same) { const root = ["", "home", "feed", "saved"]; animateIn(app, root.includes(v) && root.includes(prevV) ? "" : root.includes(v) ? "pop" : "push"); }
    prevV = v;
    if (ckeep) { const ci = $("#c-input"); if (ci) ci.value = ckeep.v; const cn = $("#c-name"); if (cn && ckeep.n) cn.value = ckeep.n; }
    if (same) { for (const [id, val] of Object.entries(keep)) { const el = document.getElementById(id); if (el) el.value = val; } const s2 = $(".scroll", app); if (s2) s2.scrollTop = top; if (active) { const el = document.getElementById(active); if (el) el.focus(); } }
  }
  V.on(render);
  addEventListener("hashchange", render);
  addEventListener("online", () => { loadInfo().then(render); });

  app.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-vgo],[data-fav-booth],[data-fav-piece],[data-unfav],[data-unsnap],[data-snap],[data-vcopy],[data-vtab],[data-like],[data-open-post],[data-c-del],[data-vnews],[data-vinstall],[data-vintro],[data-follow],[data-unfollow],[data-hold]");
    if (!t) return;
    if (t.dataset.follow) { const d = I.booth[normBooth(view().slice(2))] || {}; if (d.artist) followFlow(V, d.artist, I.show); return; }
    if (t.dataset.hold) {
      const [aid, pid] = t.dataset.hold.split(".");
      const d = I.booth[normBooth(view().slice(2))] || {};
      if (d.artist && d.artist.id === aid && d.gallery) { const pc = d.gallery.pieces.find((x) => x.id === pid); if (pc) return holdFlow(V, d.artist, pc); }
      const { a, pc } = postOf(t.dataset.hold); if (a && pc) holdFlow(V, a, pc);
      return;
    }
    if (t.dataset.unfollow) { const a = ((V.S.me || {}).follows || []).find((x) => x.id === t.dataset.unfollow); if (a) followFlow(V, a, I.show); return; }
    if (t.dataset.vintro !== undefined) { store.set("asc.vintro", Date.now()); const c = t.closest(".intro"); if (c) c.remove(); return; }
    if (t.dataset.vtab) { const to = t.dataset.vtab === "home" ? "" : t.dataset.vtab; if (view() === to || (to === "" && view() === "home")) { const sc = $(".scroll", app); if (sc) sc.scrollTo({ top: 0, behavior: "smooth" }); return; } history.replaceState(null, "", location.pathname + location.search + (to ? "#" + to : "")); return render(); }
    if (t.dataset.like) return toggleLike(t.dataset.like);
    if (t.dataset.openPost) return go("p=" + t.dataset.openPost);
    if (t.dataset.vnews !== undefined) return newsSheet();
    if (t.dataset.vinstall !== undefined) { e.preventDefault(); return installSheet({ keyUrl: V.S.token ? `/v/${code}?k=${V.S.token}` : "" }); }
    if (t.dataset.cDel) {
      if (!confirm("Remove this comment?")) return;
      const tk = memberSess() ? memberSess().token : V.S.token;
      const r = await api(`/show/${code}/comment/delete`, { method: "POST", token: tk, body: { id: t.dataset.cDel } });
      if (!r.ok) return toast(r.data.error || "Couldn't remove it.");
      const [aid, pid] = view().slice(2).split(".");
      const ck = aid + "/" + pid; if (commentCache[ck]) commentCache[ck] = commentCache[ck].filter((c) => c.id !== t.dataset.cDel);
      const post = FEED && FEED.posts.find((x) => x.artist === aid && x.piece.id === pid);
      if (post) { post.comments = Math.max(0, post.comments - 1); post.recent = (post.recent || []).filter((c) => c.id !== t.dataset.cDel); }
      lastHtml = ""; return render();
    }
    if (t.dataset.vgo !== undefined) { e.preventDefault(); if (t.dataset.vgo.startsWith("b=")) V.S.lastVia = view() === "saved" ? "fav" : "list"; return go(t.dataset.vgo); }
    if (t.dataset.favBooth) {
      const n = t.dataset.favBooth, d = I.booth[n] || {}, a = d.artist;
      V.setFav({ type: "booth", booth: n, artist: a ? a.id : "", on: !V.isFav("b:" + n) }, { type: "booth", booth: n, artist: a ? { id: a.id, name: a.name, booth: a.booth } : null, note: "" });
      if (V.isFav("b:" + n)) toast("Booth saved to your favorites");
      return;
    }
    if (t.dataset.favPiece) {
      const n = normBooth(view().slice(2)), d = I.booth[n] || {}, a = d.artist; if (!a) return;
      const pc = d.gallery.pieces.find((x) => x.id === t.dataset.favPiece); if (!pc) return;
      const k = `p:${a.id}:${pc.id}`, on = !V.isFav(k);
      V.setFav({ type: "piece", artist: a.id, piece: pc.id, on }, { type: "piece", booth: n, artist: { id: a.id, name: a.name, booth: a.booth }, piece: { id: pc.id, title: pc.title, price: pc.price, sold: pc.sold, img: pc.img, thumb: pc.thumb || pc.img } });
      if (on && navigator.vibrate) try { navigator.vibrate(15); } catch {}
      return;
    }
    if (t.dataset.unfav || t.dataset.unsnap) {
      const key = t.dataset.unfav || t.dataset.unsnap, f = favs().find((x) => x.k === key); if (!f) return;
      if (f.type === "snap" && !confirm("Remove this photo from your favorites?")) return;
      const body = f.type === "piece" ? { type: "piece", artist: f.artist.id, piece: f.piece.id } : f.type === "booth" ? { type: "booth", booth: f.booth } : { type: "snap", sid: key.slice(2) };
      V.setFav({ ...body, on: false }, {});
      return;
    }
    if (t.dataset.snap) {
      const n = t.dataset.snap, d = I.booth[n] || {}, a = d.artist;
      const ph = await pickPhotoPair(); if (!ph) return;
      const sid = uid().replace(/[^A-Za-z0-9-]/g, "").slice(0, 36);
      V.setFav({ type: "snap", sid, booth: n, artist: a ? a.id : "", on: true }, { type: "snap", booth: n, local: ph.thumb, artist: a ? { id: a.id, name: a.name, booth: a.booth } : null }, { photo: ph.full, thumb: ph.thumb });
      toast("Photo saved to your favorites");
      return;
    }
    if (t.dataset.vcopy !== undefined) copyText(V.link(), "Private link copied");
  });
  let noteTimer = null;
  app.addEventListener("input", (e) => {
    if (e.target.id !== "v-note") return;
    const n = normBooth(view().slice(2)), val = e.target.value;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => V.setFav({ type: "booth", booth: n, note: val, on: true }, { type: "booth", booth: n, note: val }), 700);
  });
  postTaps(app, { open: (k) => go("p=" + k), like: (k) => toggleLike(k, true) });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && view().startsWith("p=")) { const [aid, pid] = view().slice(2).split("."); loadComments(code, aid, pid).then(() => { lastHtml = ""; render(); }); } });
  app.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (e.target.id === "c-form") return postComment();
    if (e.target.id === "v-booth") {
      const n = normBooth($("#v-b").value); if (!n) return;
      V.S.lastVia = "booth"; if (I.booth[n]) I.booth[n].fresh = false;
      return go("b=" + n);
    }
    if (e.target.id === "v-me") {
      const email = $("#vm-email").value.trim();
      const r = await V.update({ email, phone: $("#vm-phone").value, name: $("#vm-name").value, recap: $("#vm-recap").checked, shareArtists: $("#vm-artists").checked, shareShow: $("#vm-show").checked, letter: $("#vm-letter").checked });
      if (!r.ok) return toast(r.data.error || "Couldn't save. Check your signal.");
      toast(email && $("#vm-recap").checked ? "Saved. Your favorites come to your email after the fair." : "Saved");
      go("saved");
    }
  });
  render();
  ensureFeed();
  if (V.S.token) V.sync(); else V.ensure("show");
  // Coming back to the app: fresh favorites and holds, and the booth on screen (a piece may be on hold or sold now).
  document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible") return; if (V.S.token) V.sync(); if (view().startsWith("b=")) loadBooth(normBooth(view().slice(2))); });
  V.flush();
}

// ---------- printable QR cards ----------
async function Cards(code) {
  const q = new URLSearchParams(location.search);
  const s = sessions()[code];
  if (!s) { location.replace(`/s/${code}`); return; }
  app.innerHTML = `<div class="boot">Making cards…</div>`;
  const r = await api(`/show/${code}/sync?since=999999999`, { token: s.token });
  const cached = store.get("asc.cache." + code, {});
  const data = r.ok ? r.data : cached;
  if (!data || !data.members) { app.innerHTML = `<div class="empty"><p>Can't load the artists. Check your signal.</p></div>`; return; }
  const only = q.get("only") === "me";
  const visitorOnly = q.get("visitor") === "1";
  const claims = (q.get("claim") || "").split(",").map((x) => normBooth(x)).filter(Boolean).slice(0, 60);
  const list = only ? data.members.filter((m) => m.id === data.me.id) : data.members.filter((m) => m.role === "artist");
  const showJoin = !only && data.me.role === "director";
  const origin = SITE;
  const card = (m) => {
    const url = `${origin}/b/${code}/${m.id}`;
    return `<div class="qrcard"><span class="show">${esc(data.show.name)}</span><span class="qn">${esc(m.name)}</span>${m.booth ? `<span class="qb">Booth ${esc(m.booth)}</span>` : ""}
      ${qrSvg(url)}<span class="qs">Scan to message me</span><span class="qt">Ask about a piece, prices or shipping, or save the ones you love.<br>No app or account needed.</span>${m.instagram ? `<span class="qt">Instagram @${esc(m.instagram)}</span>` : ""}<span class="qu">${esc(url.replace(/^https?:\/\//, ""))}</span></div>`;
  };
  const joinCard = () => {
    const url = `${origin}/s/${code}`;
    return `<div class="qrcard"><span class="show">${esc(data.show.name)}</span><span class="qn">Exhibitors: join the show chat</span>${qrSvg(url)}<span class="qs">Show code ${esc(code)}</span><span class="qt">Group chat, direct messages, buyer referrals and announcements.</span><span class="qu">${esc(url.replace(/^https?:\/\//, ""))}</span></div>`;
  };
  const visitorCard = () => {
    const url = `${origin}/v/${code}`;
    return `<div class="qrcard"><span class="show">${esc(data.show.name)}</span><span class="qn">Save your favorites</span>${qrSvg(url)}<span class="qs">Scan to open the show app</span><span class="qt">Type a booth number or scan a booth's code, tap ♥ on what you love, and get your list after the fair.<br>No app or account needed.</span><span class="qu">${esc(url.replace(/^https?:\/\//, ""))}</span></div>`;
  };
  let claimCounts = {};
  if (claims.length) {
    const rs = await Promise.all(claims.map((b) => api(`/show/${code}/visit/claim?b=${encodeURIComponent(b)}`)));
    rs.forEach((r, i) => { if (r.ok) claimCounts[claims[i]] = r.data.savers; });
  }
  const claimCard = (b) => {
    const url = `${origin}/s/${code}?booth=${encodeURIComponent(b)}`, n = claimCounts[b] || 0;
    return `<div class="qrcard"><span class="show">${esc(data.show.name)} · Booth ${esc(b)}</span><span class="qn">${n ? `${n} visitor${n === 1 ? "" : "s"} saved your work` : "Visitors are saving booths"}</span>${qrSvg(url)}<span class="qs">Scan to claim your booth</span><span class="qt">Free. See what they saved, add your pieces, and get buyer messages from your own QR card.</span><span class="qu">${esc(url.replace(/^https?:\/\//, ""))}</span></div>`;
  };
  if (visitorOnly || claims.length) {
    app.style.maxWidth = "none"; app.style.height = "auto";
    app.innerHTML = `<div class="print-page"><div class="print-tools">
      <div style="display:flex;gap:10px;align-items:center"><a class="iconbtn" href="/s/${esc(code)}#visitors" aria-label="Back">${ICON.back}</a><h1 class="display" style="font-size:26px">${claims.length ? "Booth claim cards" : "Visitor QR"}</h1></div>
      <p class="hint">${claims.length ? "Hand one to each booth. Scanning it opens Show Chat with their booth number filled in." : "Print this for tickets, the entrance and the map. Four per letter-size page."}</p>
      <div class="btnrow"><button class="btn small" onclick="print()">Print</button></div></div>
      <div class="cards">${claims.length ? claims.map(claimCard).join("") : [1, 2, 3, 4].map(visitorCard).join("")}</div></div>`;
    return;
  }
  app.style.maxWidth = "none"; app.style.height = "auto";
  app.innerHTML = `<div class="print-page"><div class="print-tools">
      <div style="display:flex;gap:10px;align-items:center"><a class="iconbtn" href="/s/${esc(code)}" aria-label="Back">${ICON.back}</a><h1 class="display" style="font-size:26px">${only ? "Your QR card" : "QR cards for every artist"}</h1></div>
      <p class="hint">${only ? "Show this on your phone, or print it for your booth." : "Four cards per letter-size page. Print, cut on the dashed lines and put one at each booth."} Each card opens a page where buyers can message that artist.</p>
      <div class="btnrow"><button class="btn small" onclick="print()">Print</button></div>
      ${!list.length ? `<p class="hint">No artists have joined yet.</p>` : ""}
    </div><div class="cards">${list.map(card).join("")}${showJoin ? joinCard() + visitorCard() : ""}</div></div>`;
}

// ---------- boot ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
route();
