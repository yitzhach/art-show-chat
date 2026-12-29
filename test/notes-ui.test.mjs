// Screen checks for Notes (jsdom), against a running server: npx wrangler dev --port 8787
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
  w.eval(qrJs + "\nwindow.qrcode = qrcode;");
  w.eval(appJs);
  return w;
}
const q = (w, sel) => w.document.querySelector(sel);
const click = (w, sel) => { const el = q(w, sel); if (!el) throw new Error("no " + sel); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true })); };
const type = (w, sel, v) => { const el = q(w, sel); if (!el) throw new Error("no " + sel); el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
const text = (w) => w.document.getElementById("app").textContent;
const to = async (w, hash) => { w.location.hash = hash; w.dispatchEvent(new w.Event("hashchange")); await sleep(700); };
const until = async (f, ms = 8000) => { for (let t = 0; t < ms; t += 100) { if (f()) return true; await sleep(100); } return false; };
async function j(path, o = {}) {
  const r = await fetch(BASE + "/api" + path, { method: o.method || "GET", headers: { "content-type": "application/json", ...(o.t ? { authorization: "Bearer " + o.t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const newCode = (a) => a + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const [c1, c2] = [newCode("T"), newCode("U")];
const dir = (await j("/create", { method: "POST", body: { name: "Red Dot Miami", director: "Isaac", code: c1 } })).data;
await j("/create", { method: "POST", body: { name: "Art Palm Beach", director: "Isaac", code: c2 } });
const maya = (await j(`/show/${c1}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;
const maya2 = (await j(`/show/${c2}/join`, { method: "POST", body: { name: "Maya Lin", booth: "410" } })).data;
await j(`/show/${c1}/buyer/start`, { method: "POST", body: { artist: maya.me.id, artistId: maya.me.id, name: "Pat Jones", phone: "305-555-0100", body: "Is it available?" } });
const bid = (await j(`/show/${c1}/sync?since=0&r=0`, { t: maya.token })).data.buyers[0].id;
const list = async (c, t) => (await j(`/show/${c}/notes`, { t })).data.notes;
const sess = JSON.stringify({ [c1]: { token: maya.token, id: maya.me.id, name: "Maya Lin", role: "artist", showName: "Red Dot Miami" }, [c2]: { token: maya2.token, id: maya2.me.id, name: "Maya Lin", role: "artist", showName: "Art Palm Beach" } });

const a = browser(`/s/${c1}#buyers`, { "asc.sessions": sess }); await sleep(1800);
ok(!!q(a, '[data-go="notes"]') && text(a).includes("Pat Jones") && text(a).includes("Is it available?"), "Buyers has a Notes row, with the buyer chats still there");
await to(a, "buy:" + bid);
ok(!!q(a, '.contactbar [data-act="note-new"]') && !!q(a, "#compose-input"), "a buyer's chat has Add a note, and still has the reply box");
click(a, '.contactbar [data-act="note-new"]');
ok(await until(() => q(a, ".notetitle")) && text(a).includes("Buyer: Pat Jones"), "it opens a note already linked to that buyer");
type(a, ".notetitle", "Wants a <pair>"); type(a, ".notebody", "About 20 in. tall");
click(a, '[data-act="note-item-add"]'); type(a, '[data-nt="item"][data-i="0"]', "Quote shipping");
q(a, '[data-nt="item"][data-i="0"]').dispatchEvent(new a.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
ok(!!q(a, '[data-nt="item"][data-i="1"]'), "Enter in the checklist starts the next item");
const saved = () => q(a, "#note-state") && q(a, "#note-state").textContent === "Saved";
ok(await until(saved), "it saves by itself and says so");
let notes = await list(c1, maya.token);
ok(notes.length === 1 && notes[0].title === "Wants a <pair>" && notes[0].items[0].t === "Quote shipping" && notes[0].pin.id === bid, "the server has the whole note");

a.__net = false;
type(a, ".notebody", "Written with no signal");
ok(await until(() => /No signal/.test(q(a, "#note-state").textContent)), "with no signal it says the note is saved on this phone");
ok(a.localStorage.getItem(`asc.notes.${c1}.${maya.me.id}`).includes("Written with no signal"), "and it really is");
a.__net = true; a.dispatchEvent(new a.Event("online"));
ok(await until(saved, 12000) && (await list(c1, maya.token))[0].body === "Written with no signal", "it goes to the server when signal returns");

await j(`/show/${c1}/notes`, { method: "POST", t: maya.token, body: { ...(await list(c1, maya.token))[0], title: "From the iPad", edit: "ipad" } });
type(a, ".notetitle", "From the phone"); await sleep(400);
ok(await until(() => /copy/.test(q(a, ".notetitle").value) && saved()), "a note changed on two phones opens as a copy");
notes = (await list(c1, maya.token)).map((n) => n.title).sort();
ok(notes.join() === "From the iPad,From the phone (copy)", "and both versions are kept");

await j(`/show/${c2}/notes`, { method: "POST", t: maya2.token, body: { id: "note-palm-0001", title: "Load-in Thursday", rev: 0 } });
const b = browser(`/s/${c1}#notes`, { "asc.sessions": sess });
ok(await until(() => b.document.querySelectorAll(".noterow").length === 3), "one list shows notes from both shows, on another phone too");
ok(text(b).includes("Art Palm Beach") && text(b).includes("Load-in Thursday"), "each note says which show it's from");
click(b, `[data-go="note:${c2}.note-palm-0001"]`);
ok(await until(() => q(b, ".notetitle")) && q(b, ".notetitle").value === "Load-in Thursday", "a note from the other show opens here");
click(b, '[data-act="note-del"]');
await sleep(1500);
ok((await list(c2, maya2.token)).length === 0 && (await list(c1, maya.token)).length === 2, "deleting it removes only that one");

const d = browser(`/s/${c1}#visitors`, { "asc.sessions": JSON.stringify({ [c1]: { token: dir.token, id: dir.me.id, name: "Isaac", role: "director", showName: "Red Dot Miami" } }) }); await sleep(1800);
ok(!!q(d, '[data-go="notes"]') && text(d).includes("Live today"), "the director has a Notes row under Live today");
await to(d, "notes"); await sleep(800);
ok(!q(d, ".noterow") && text(d).includes("No notes yet"), "and sees none of the artists' notes");

console.log(fails ? `\n${fails} notes screen check(s) failed.` : "\nAll notes screen checks passed.");
process.exit(fails ? 1 : 0);
