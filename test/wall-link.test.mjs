// The wall link: an artist's website on their profile, and a "Try my work on this wall" button on a buyer's room photo
// that opens the artist's site with that photo, which the site can fetch (CORS). Against a running server (npm run dev).
import { JSDOM } from "jsdom";
import fs from "node:fs";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
const html = fs.readFileSync("public/index.html", "utf8").replace(/<script[^>]*><\/script>/g, "");
const appJs = fs.readFileSync("public/app.js", "utf8");
const qrJs = fs.readFileSync("public/vendor/qrcode.js", "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } else console.log("ok -", m); };
const call = async (path, { method = "GET", body, token } = {}) => {
  const r = await fetch(BASE + "/api" + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

function browser(path, storage = {}, { tall = false } = {}) {
  const dom = new JSDOM(html, { url: BASE + path, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  w.fetch = (u, o) => fetch(String(u).startsWith("data:") ? u : new URL(u, BASE), o);
  w.WebSocket = WebSocket;
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  Object.defineProperty(w, "crypto", { value: globalThis.crypto });
  w.HTMLFormElement.prototype.requestSubmit = function () { this.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); };
  w.Element.prototype.scrollIntoView = () => {};
  w.Element.prototype.scrollTo = function (o) { this.scrollTop = o.top; };
  w.confirm = () => true;
  if (tall) {
    // jsdom has no layout: pretend the chat is long enough to scroll.
    const tops = new WeakMap();
    Object.defineProperty(w.HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return this.id === "scroller" ? 2000 : 0; } });
    Object.defineProperty(w.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return this.id === "scroller" ? 500 : 0; } });
    Object.defineProperty(w.Element.prototype, "scrollTop", { configurable: true, get() { return tops.get(this) || 0; }, set(v) { tops.set(this, Math.max(0, Math.min(v, (this.scrollHeight || 0) - (this.clientHeight || 0)))); } });
  }
  w.eval(qrJs + "\nwindow.qrcode = qrcode;");
  w.eval(appJs);
  return w;
}
const $ = (w, sel) => w.document.querySelector(sel);
const $$ = (w, sel) => [...w.document.querySelectorAll(sel)];
const text = (w) => w.document.getElementById("app").textContent;
const click = (w, sel) => { const el = typeof sel === "string" ? $(w, sel) : sel; if (!el) throw new Error("nothing to click: " + sel); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true })); };
const fire = (w, el, type) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, cancelable: true }));
const submit = (w, sel) => $(w, sel).dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
const type = (w, sel, v) => { const el = $(w, sel); el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
const badge = (w, tab) => { const b = $(w, `[data-tab="${tab}"] .badge`); return b ? Number(b.textContent) : 0; };
const go = async (w, hash, ms = 300) => { w.location.hash = hash; await sleep(ms); };


const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const upload = async (t) => (await (await fetch(`${BASE}/api/show/${code}/upload`, { method: "POST", headers: { "content-type": "image/jpeg", authorization: "Bearer " + t }, body: JPEG })).json()).id;
// jsdom has no camera or canvas: a tap on a photo button "picks" a small JPEG.
function fakePhotos(w) {
  w.compressImage = async (f) => f;
  w.HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return;
    const file = new w.File([JPEG], "wall.jpg", { type: "image/jpeg" });
    Object.defineProperty(this, "files", { value: [file], configurable: true });
    this.onchange && this.onchange();
  };
}
const wsOpen = (t) => new Promise((res, rej) => { const s = new WebSocket(`${BASE.replace("http", "ws")}/api/show/${code}/ws?t=${encodeURIComponent(t)}`); const got = []; s.got = got; s.onmessage = (e) => { try { got.push(JSON.parse(e.data)); } catch {} }; s.onopen = () => res(s); s.onerror = rej; });

const code = "W" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
let r = await call("/create", { method: "POST", body: { name: "Wall Link Show", director: "Isaac", code } });
r = await call(`/show/${code}/join`, { method: "POST", body: { name: "Maya Lindqvist", booth: "A14" } });
const maya = { token: r.data.token, id: r.data.me.id, name: "Maya Lindqvist", role: "artist" };
const sess = (p) => ({ "asc.sessions": { [code]: { token: p.token, id: p.id, name: p.name, role: p.role, showName: "Wall Link Show" } } });

// ---- API: the website field ----
assert(r.data.me.site === "", "a new artist has no website yet");
for (const bad of ["javascript:alert(1)", "http://maya.example", "https://user:pw@maya.example", "https://maya.example:8443", "not a site"]) {
  r = await call(`/show/${code}/me`, { method: "POST", token: maya.token, body: { site: bad } });
  assert(r.status === 400, `"${bad}" isn't taken as a website`);
}
r = await call(`/show/${code}/me`, { method: "POST", token: maya.token, body: { site: "mayaceramics.com/" } });
assert(r.status === 200 && r.data.me.site === "https://mayaceramics.com", "a bare domain becomes an https address with no trailing slash");
r = await call(`/show/${code}/me`, { method: "POST", token: maya.token, body: { bio: "Jars" } });
assert(r.data.me.site === "https://mayaceramics.com", "saving something else keeps the website");
r = await call(`/show/${code}/me`, { method: "POST", token: maya.token, body: { site: "" } });
assert(r.data.me.site === "", "the website can be cleared");
await call(`/show/${code}/me`, { method: "POST", token: maya.token, body: { site: "https://mayaceramics.com" } });

// ---- API: a buyer's room photo, and CORS on photos ----
r = await call(`/show/${code}/buyer/start`, { method: "POST", body: { id: "w1", artist: maya.id, body: "Would the jar suit my wall?", name: "Dana" } });
const dana = { token: r.data.token, id: r.data.buyer.id };
const room = await upload(dana.token);
await call(`/show/${code}/buyer/send`, { method: "POST", token: dana.token, body: { id: "w2", body: "", meta: { img: room } } });
const res = await fetch(`${BASE}/api/show/${code}/img/${room}`, { headers: { origin: "https://mayaceramics.com" } });
assert(res.status === 200 && res.headers.get("access-control-allow-origin") === "*", "a photo can be fetched from the artist's site (CORS)");
const res404 = await fetch(`${BASE}/api/show/${code}/img/nothere`);
assert(res404.status === 404, "a made-up photo address still isn't found");

// ---- screens ----
const M = browser(`/s/${code}#buy:${dana.id}`, sess(maya));
await sleep(1500);
const btn = $(M, ".wallbtn");
const want = `https://mayaceramics.com/works?room=${encodeURIComponent(`${BASE}/api/show/${code}/img/${room}`)}`;
assert(btn && btn.textContent === "Try my work on this wall", "the buyer's room photo has a Try my work on this wall button");
assert(btn.getAttribute("href") === want && btn.target === "_blank" && btn.rel === "noopener", "it opens Maya's site with the photo's address");
assert($$(M, ".wallbtn").length === 1, "only the buyer's photo gets the button, not text messages");
const mine = await upload(maya.token);
await call(`/show/${code}/send`, { method: "POST", token: maya.token, body: { id: "w3", channel: "buy:" + dana.id, body: "", meta: { img: mine } } });
await sleep(1200);
assert($$(M, ".wallbtn").length === 1, "Maya's own photo doesn't get the button");

await go(M, "me", 500);
assert($(M, "#me-site") && $(M, "#me-site").value === "https://mayaceramics.com", "the You screen shows the website");
$(M, "#me-site").value = "";
submit(M, "#me-form"); await sleep(900);
await go(M, "buy:" + dana.id, 900);
assert(!$(M, ".wallbtn"), "with no website, there's no button");
await go(M, "me", 500);
$(M, "#me-site").value = "http://bad.example";
submit(M, "#me-form"); await sleep(900);
r = await call(`/show/${code}/sync?since=0`, { token: maya.token });
assert(r.data.me.site === "", "a bad address from the You screen isn't saved");

console.log("\nAll wall link checks passed.");
process.exit(0);
