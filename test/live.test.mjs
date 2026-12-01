// The director's Live card: today's numbers, busiest booths, recent moments, and live updates (jsdom), against a running server: npx wrangler dev --port 8787
import { JSDOM } from "jsdom";
import fs from "node:fs";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
const html = fs.readFileSync("public/index.html", "utf8").replace(/<script[^>]*><\/script>/g, "");
const appJs = fs.readFileSync("public/app.js", "utf8");
const qrJs = fs.readFileSync("public/vendor/qrcode.js", "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"} - ${m}`); if (!c) fails++; };
function browser(path, storage = {}) {
  const dom = new JSDOM(html, { url: BASE + path, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  w.__net = true;
  w.fetch = (u, o) => (w.__net || String(u).startsWith("data:") ? fetch(String(u).startsWith("data:") ? u : new URL(u, BASE), o) : Promise.reject(new TypeError("offline")));
  w.WebSocket = WebSocket;
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.confirm = () => true;
  Object.defineProperty(w, "crypto", { value: globalThis.crypto });
  w.HTMLFormElement.prototype.requestSubmit = function () { this.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); };
  w.eval(qrJs + "\nwindow.qrcode = qrcode;");
  w.eval(appJs);
  return w;
}
const submit = (w, sel) => w.document.querySelector(sel).dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
const click = (w, sel) => { const el = w.document.querySelector(sel); if (!el) throw new Error("no " + sel); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); };
const text = (w) => w.document.getElementById("app").textContent;
async function j(path, o = {}) {
  const r = await fetch(BASE + "/api" + path, { method: o.method || "GET", headers: { "content-type": "application/json", ...(o.t ? { authorization: "Bearer " + o.t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const upload = async (show, t) => (await (await fetch(`${BASE}/api/show/${show}/upload`, { method: "POST", headers: { "content-type": "image/jpeg", authorization: "Bearer " + t }, body: JPEG })).json()).id;

const code = "L" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const dir = (await j("/create", { method: "POST", body: { name: "Red Dot Miami", director: "Isaac", code } })).data;
const maya = (await j(`/show/${code}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;
const omar = (await j(`/show/${code}/join`, { method: "POST", body: { name: "Omar Ruiz", booth: "C3" } })).data;
await j(`/show/${code}/me`, { method: "POST", t: omar.token, body: { name: "Omar Ruiz", booth: "C3", privateStats: true } });
const img = await upload(code, maya.token);
await j(`/show/${code}/gallery`, { method: "POST", t: maya.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase", price: "$1,800" }] } });
const vs = [];
for (let i = 0; i < 3; i++) vs.push((await j(`/show/${code}/visitor/start`, { method: "POST", body: {} })).data);
for (const v of vs) await j(`/show/${code}/visitor/visit`, { method: "POST", t: v.token, body: { booth: "B12", via: "qr" } });
await j(`/show/${code}/visitor/visit`, { method: "POST", t: vs[0].token, body: { booth: "C3", via: "booth" } });
await j(`/show/${code}/visitor/fav`, { method: "POST", t: vs[0].token, body: { type: "piece", artist: maya.me.id, piece: "pvase00001" } });
await j(`/show/${code}/visitor/follow`, { method: "POST", t: vs[1].token, body: { artist: maya.me.id, email: "f@example.com" } });
await j(`/show/${code}/visitor/hold`, { method: "POST", t: vs[2].token, body: { artist: maya.me.id, piece: "pvase00001", name: "Kim", phone: "1" } });
await j(`/show/${code}/sale`, { method: "POST", t: maya.token, body: { piece: "pvase00001", amount: "1800", markSold: false } });

let d = (await j(`/show/${code}/data`, { t: dir.token })).data;
const x = d.live.today;
ok(x.visitors === 3 && x.visits === 4 && x.saves >= 2 && x.follows === 1 && x.holds === 1, "today's numbers count visitors, booth visits, saves, follows and hold requests");
ok(x.sales === 0, "a sale Maya didn't share isn't counted for the show");
ok(d.live.top[0].booth === "B12" && d.live.top[0].name === "Maya Lin" && d.live.top[0].visitors === 3, "the busiest booth today is Maya's");
ok(d.live.top.find((b) => b.booth === "C3").name === "", "Omar kept his name out of the show's report, so his booth shows without it");
ok(d.live.recent.length > 0 && d.live.recent.every((e) => !("title" in e) && !("visitor" in e)), "recent moments name booths only: no piece titles or visitors");
ok((await j(`/show/${code}/data`, { t: maya.token })).status === 403, "only the director sees it");
await j(`/show/${code}/me`, { method: "POST", t: maya.token, body: { name: "Maya Lin", booth: "B12", shareSales: true } });
d = (await j(`/show/${code}/data`, { t: dir.token })).data;
ok(d.live.today.sales === 1 && d.live.today.salesAmount === 180000, "once Maya shares her sales, today's sales count it");

// The screen, and a live update
const sess = JSON.stringify({ [code]: { token: dir.token, id: dir.me.id, name: "Isaac", role: "director", showName: "Red Dot Miami" } });
const w = browser(`/s/${code}#visitors`, { "asc.sessions": sess }); await sleep(2000);
ok(text(w).includes("Live today") && text(w).includes("visitors today") && text(w).includes("Busiest booths today") && text(w).includes("Maya Lin"), "the Visitors tab opens with the Live today card");
const before = w.document.querySelector("#live .stat b").textContent;
const v4 = (await j(`/show/${code}/visitor/start`, { method: "POST", body: {} })).data;
await j(`/show/${code}/visitor/visit`, { method: "POST", t: v4.token, body: { booth: "C3", via: "qr" } });
await sleep(6500);
ok(Number(w.document.querySelector("#live .stat b").textContent) === Number(before) + 1, "a new visitor shows up on the open Live card by itself");

console.log(fails ? `\n${fails} live check(s) failed.` : "\nAll live checks passed.");
process.exit(fails ? 1 : 0);
