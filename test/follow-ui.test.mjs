// Screen checks for Follow (jsdom), against a running server: npx wrangler dev --port 8787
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

const code = "G" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
await j("/create", { method: "POST", body: { name: "Red Dot Miami", director: "Isaac", code } });
const maya = (await j(`/show/${code}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12", medium: "Ceramics" } })).data;
const omar = (await j(`/show/${code}/join`, { method: "POST", body: { name: "Omar Ruiz", booth: "C3" } })).data;

// A visitor opens Maya's booth and follows her with just an email.
const v = browser(`/v/${code}#b=B12`); await sleep(1200);
const btn = () => v.document.querySelector("[data-follow]");
ok(!!btn() && btn().textContent.trim() === "Follow", "Maya's booth page has a Follow button next to Message");
click(v, "[data-follow]"); await sleep(300);
const sheet = v.document.querySelector("#follow-form");
ok(!!sheet && /Follow Maya Lin/.test(sheet.textContent) && /Maya will see your email/.test(sheet.textContent), "with no email on file, a short sheet asks for one and says Maya will see it");
v.document.getElementById("fl-email").value = "pat@example.com";
sheet.dispatchEvent(new v.Event("submit", { bubbles: true, cancelable: true })); await sleep(900);
ok(btn() && btn().textContent.trim() === "Following", "after following, the button says Following");
const vs = JSON.parse(v.localStorage.getItem("asc.v." + code));
ok(((await j(`/show/${code}/insights`, { t: maya.token })).data.followers) === 1, "Maya's numbers show the new follower");

// Omar's booth: one tap, since the email is already on file.
v.location.hash = "b=C3"; v.dispatchEvent(new v.Event("hashchange")); await sleep(1200);
click(v, "[data-follow]"); await sleep(900);
ok(!v.document.querySelector("#follow-form") && btn().textContent.trim() === "Following", "following a second artist is one tap");

// The visitor's settings list who they follow, and they can stop.
v.location.hash = "me"; v.dispatchEvent(new v.Event("hashchange")); await sleep(400);
ok(text(v).includes("Artists you follow") && text(v).includes("Maya Lin") && text(v).includes("Omar Ruiz"), "the After the fair page lists the artists they follow");
click(v, `[data-unfollow="${maya.me.id}"]`); await sleep(900);
ok(!text(v).includes("Maya Lin") && text(v).includes("Omar Ruiz"), "Stop following removes Maya");

// The artist's QR card page (the booth QR) has Follow too, on the same phone.
const b = browser(`/b/${code}/${omar.me.id}`, { ["asc.v." + code]: JSON.stringify(vs) }); await sleep(1500);
const bb = b.document.querySelector("[data-follow]");
ok(!!bb && bb.textContent.trim() === "Following", "scanning Omar's booth QR shows Follow, already on for this visitor");

// The confirm link from the welcome email.
const c = browser(`/v/${code}?k=${vs.token}&confirm=1#me`); await sleep(1500);
const me = (await j(`/show/${code}/visitor/me`, { t: vs.token })).data;
ok(me.visitor.confirmed === true && !c.location.search.includes("confirm"), "opening the confirm link confirms the email and tidies the address bar");

console.log(fails ? `\n${fails} follow screen check(s) failed.` : "\nAll follow screen checks passed.");
process.exit(fails ? 1 : 0);
