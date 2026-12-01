// After-show follow-up: the director's settings, the schedule and the screen (jsdom), against a running server: npx wrangler dev --port 8787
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

const code = "U" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const dir = (await j("/create", { method: "POST", body: { name: "Red Dot Miami", director: "Isaac", code } })).data;
const maya = (await j(`/show/${code}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;

let r = await j(`/show/${code}/show`, { method: "POST", t: dir.token, body: { ends: "2026-12-07", tz: "America/New_York" } });
ok(r.data.show.ends === "2026-12-07" && r.data.show.tz === "America/New_York" && r.data.show.autoFollowup === true, "the director sets the last day; automatic follow-up is on by default");
let d = (await j(`/show/${code}/data`, { t: dir.token })).data;
ok(new Date(d.followup.at).toISOString() === "2026-12-08T14:00:00.000Z", "follow-up is scheduled for 9 AM the next morning, Miami time");
r = await j(`/show/${code}/show`, { method: "POST", t: dir.token, body: { ends: "next tuesday", tz: "Not/AZone" } });
ok(r.data.show.ends === "" && r.data.show.tz === "America/New_York", "a date that isn't a date clears it, and an unknown time zone is ignored");
ok((await j(`/show/${code}/show`, { method: "POST", t: maya.token, body: { ends: "2026-12-07" } })).status === 403, "only the director sets it");
ok((await j(`/show/${code}/followup/send`, { method: "POST", t: maya.token })).status === 403, "only the director can send it");

// The Visitors tab card
const sess = JSON.stringify({ [code]: { token: dir.token, id: dir.me.id, name: "Isaac", role: "director", showName: "Red Dot Miami" } });
const w = browser(`/s/${code}#visitors`, { "asc.sessions": sess }); await sleep(1800);
ok(text(w).includes("After the show") && text(w).includes("Last day of the show") && /Email is off|Add the last day/.test(text(w)), "the director's Visitors tab has an After the show card that says what will happen");
w.document.getElementById("fu-ends").value = "2026-12-07";
submit(w, "#fu-form"); await sleep(1200);
d = (await j(`/show/${code}/data`, { t: dir.token })).data;
ok(d.show.ends === "2026-12-07" && !!d.show.tz, "saving the card stores the last day with the phone's time zone");

console.log(fails ? `\n${fails} follow-up check(s) failed.` : "\nAll follow-up checks passed.");
process.exit(fails ? 1 : 0);
