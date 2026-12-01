// Screen checks for Ask to hold (jsdom), against a running server: npx wrangler dev --port 8787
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

const code = "K" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
await j("/create", { method: "POST", body: { name: "Red Dot Miami", director: "Isaac", code } });
const maya = (await j(`/show/${code}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12", medium: "Ceramics" } })).data;
const img = await upload(code, maya.token);
await j(`/show/${code}/gallery`, { method: "POST", t: maya.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase", price: "$1,800" }] } });

// A visitor asks Maya to hold the vase from her booth page.
const v = browser(`/v/${code}#b=B12`); await sleep(1200);
const hb = () => v.document.querySelector(".pcard .holdbtn");
ok(!!hb() && hb().textContent.trim() === "Ask to hold", "each piece on the booth page has Ask to hold under Ask about this");
click(v, "[data-hold]"); await sleep(300);
const form = v.document.querySelector("#hold-form");
ok(!!form && /Ask Maya to hold it/.test(form.textContent) && /Tall blue vase/.test(form.textContent) && /Nothing is charged/.test(form.textContent), "a sheet names the piece and says nothing is charged");
v.document.getElementById("hd-name").value = "Pat";
v.document.getElementById("hd-phone").value = "305-555-0100";
v.document.getElementById("hd-note").value = "Back at 3pm";
form.dispatchEvent(new v.Event("submit", { bubbles: true, cancelable: true })); await sleep(1200);
ok(hb() && hb().textContent.trim() === "Hold asked" && hb().disabled, "after sending, the button says Hold asked");
v.location.hash = "saved"; v.dispatchEvent(new v.Event("hashchange")); await sleep(500);
ok(text(v).includes("Tall blue vase") && text(v).includes("You asked the artist to hold this"), "the vase is in the visitor's favorites with the request's status");

// Maya answers from the Buyers tab.
const sess = JSON.stringify({ [code]: { token: maya.token, id: maya.me.id, name: "Maya Lin", role: "artist", showName: "Red Dot Miami" } });
const a = browser(`/s/${code}#buyers`, { "asc.sessions": sess }); await sleep(1800);
ok(text(a).includes("Hold requests") && text(a).includes("1 waiting for your answer"), "Maya's Buyers tab shows one hold request waiting");
a.location.hash = "holds"; a.dispatchEvent(new a.Event("hashchange")); await sleep(900);
ok(text(a).includes("Tall blue vase") && text(a).includes("Pat") && text(a).includes("Back at 3pm") && !!a.document.querySelector('a[href^="sms:"]'), "the request shows who asked, their note, and a Text button");
click(a, '[data-act="hold"][data-hours="24"]'); await sleep(1500);
ok(text(a).includes("On hold until") && text(a).includes("Mark sold") && text(a).includes("Release"), "after Hold 24 hours it shows as on hold, with Mark sold and Release");

// Visitors see it on hold; Pat sees it's held for them.
v.location.hash = "b=B12"; v.dispatchEvent(new v.Event("hashchange")); await sleep(300);
v.dispatchEvent(new v.Event("online")); v.document.dispatchEvent(new v.Event("visibilitychange")); await sleep(1500);
ok(hb() && hb().textContent.trim() === "Held for you" && !!v.document.querySelector(".holdtag"), "Pat's booth page shows On hold, and Held for you");
const other = browser(`/v/${code}#b=B12`); await sleep(1500);
const ob = other.document.querySelector(".pcard .holdbtn");
ok(ob && ob.textContent.trim() === "On hold" && ob.disabled, "another visitor sees On hold and can't ask again");

console.log(fails ? `\n${fails} hold screen check(s) failed.` : "\nAll hold screen checks passed.");
process.exit(fails ? 1 : 0);
