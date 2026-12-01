// Screen checks for the collector letter (jsdom), against a running server: npx wrangler dev --port 8787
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

const code = "Q" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const dir = (await j("/create", { method: "POST", body: { name: "Red Dot Miami", director: "Isaac", code } })).data;
const maya = (await j(`/show/${code}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;
const img = await upload(code, maya.token);
await j(`/show/${code}/gallery`, { method: "POST", t: maya.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase", price: "$1,800" }] } });

// Visitor: the box is separate, unticked, and in plain words.
const v = browser(`/v/${code}#b=B12`); await sleep(1200);
click(v, "[data-follow]"); await sleep(300);
const fl = v.document.getElementById("fl-letter");
ok(!!fl && fl.checked === false && /a short note a few times a year/.test(fl.parentElement.textContent) && /No ads/.test(fl.parentElement.textContent), "the Follow sheet has its own unticked letter box, in plain words");
v.document.getElementById("fl-email").value = "pat@example.com";
v.document.querySelector("#follow-form").dispatchEvent(new v.Event("submit", { bubbles: true, cancelable: true })); await sleep(900);
v.location.hash = "me"; v.dispatchEvent(new v.Event("hashchange")); await sleep(400);
const vl = v.document.getElementById("vm-letter");
ok(!!vl && vl.checked === false, "after following without ticking it, the letter is still off in settings");
vl.checked = true; submit(v, "#v-me"); await sleep(900);
const vs = JSON.parse(v.localStorage.getItem("asc.v." + code));
ok((await j(`/show/${code}/visitor/me`, { t: vs.token })).data.visitor.letter === true, "ticking it in settings signs them up");

// Artist: What's new
const asess = JSON.stringify({ [code]: { token: maya.token, id: maya.me.id, name: "Maya Lin", role: "artist", showName: "Red Dot Miami" } });
const a = browser(`/s/${code}#buyers`, { "asc.sessions": asess }); await sleep(1800);
ok(text(a).includes("What's new, for collectors"), "Maya's Buyers tab has What's new, for collectors");
a.location.hash = "news"; a.dispatchEvent(new a.Event("hashchange")); await sleep(900);
a.document.getElementById("nw-text").value = "A new cobalt series this winter.";
a.document.querySelector('input[name="nw-pc"]').checked = true;
submit(a, "#news-form"); await sleep(900);
const news = (await j(`/show/${code}/news`, { t: maya.token })).data.news;
ok(news.text === "A new cobalt series this winter." && news.pieces[0] === "pvase00001", "she writes her note and picks a piece");

// Director: the letter card
const dsess = JSON.stringify({ [code]: { token: dir.token, id: dir.me.id, name: "Isaac", role: "director", showName: "Red Dot Miami" } });
const d = browser(`/s/${code}#visitors`, { "asc.sessions": dsess }); await sleep(2200);
ok(text(d).includes("Collector letter") && text(d).includes("waiting to confirm") && text(d).includes("artists with news") && text(d).includes("never goes out more than once every 90 days"), "the director's Visitors tab has the Collector letter card with who it reaches and the 90-day rule");
ok(!d.document.querySelector('[data-act="letter-send"]'), "with email off, there's no Send button");

console.log(fails ? `\n${fails} letter screen check(s) failed.` : "\nAll letter screen checks passed.");
process.exit(fails ? 1 : 0);
