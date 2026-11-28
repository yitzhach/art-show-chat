// Messenger-style touches: quick replies, "Seen" signs and photos both ways (a buyer's first message can be a photo),
// through the API and on phone screens (jsdom), against a running server (npm run dev).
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

const code = "M" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
let r = await call("/create", { method: "POST", body: { name: "Red Dot Messenger", director: "Isaac", code, dates: "Dec 3 to 7", venue: "Mana Wynwood" } });
const dirTok = r.data.token;
await call(`/show/${code}/show`, { method: "POST", token: dirTok, body: { dates: "Dec 3 to 7", venue: "Mana Wynwood" } });
r = await call(`/show/${code}/join`, { method: "POST", body: { name: "Maya Lindqvist", booth: "A14", medium: "Ceramics" } });
const maya = { token: r.data.token, id: r.data.me.id, name: "Maya Lindqvist", role: "artist" };
r = await call(`/show/${code}/join`, { method: "POST", body: { name: "Leo Park", booth: "B2", medium: "Prints" } });
const leo = { token: r.data.token, id: r.data.me.id, name: "Leo Park", role: "artist" };
r = await call(`/show/${code}/join`, { method: "POST", body: { name: "Ana Ruiz", booth: "C3" } });
const ana = { token: r.data.token, id: r.data.me.id, name: "Ana Ruiz", role: "artist" };
const sess = (p) => ({ "asc.sessions": { [code]: { token: p.token, id: p.id, name: p.name, role: p.role, showName: "Red Dot Messenger" } } });
const p1 = await upload(maya.token);
await call(`/show/${code}/gallery`, { method: "POST", token: maya.token, body: { booth: [], pieces: [{ id: "pjar1", img: p1, thumb: p1, title: "Tall blue jar", price: "$1,200" }] } });

// ---- API: a first message that's only a photo ----
r = await call(`/show/${code}/buyer/start`, { method: "POST", body: { id: "pf1", artist: maya.id, body: "", name: "Dana" } });
assert(r.status === 400, "an empty first message still isn't allowed");
r = await call(`/show/${code}/buyer/start`, { method: "POST", body: { id: "pf1", artist: maya.id, body: "", photoNext: true, name: "Dana", phone: "305 555 0100" } });
assert(r.status === 200 && r.data.token && r.data.message === null, "a buyer can open a chat with just a photo");
const dana = { token: r.data.token, id: r.data.buyer.id };
r = await call(`/show/${code}/buyer/start`, { method: "POST", body: { id: "pf1", artist: maya.id, body: "", photoNext: true, name: "Dana" } });
assert(r.data.buyer && r.data.buyer.id === dana.id, "a resend after a dropped connection gets the same chat, not a second buyer");
const wall = await upload(dana.token);
r = await call(`/show/${code}/buyer/send`, { method: "POST", token: dana.token, body: { id: "pf2", body: "", meta: { img: wall } } });
assert(r.status === 200 && r.data.message.meta.img === wall, "the buyer's wall photo goes through");
r = await call(`/show/${code}/sync?since=0`, { token: maya.token });
const chD = "buy:" + dana.id;
assert(r.data.buyers.some((b) => b.id === dana.id) && r.data.messages.some((m) => m.ch === chD && m.meta && m.meta.img === wall), "the artist gets the buyer and the photo");
const artistPhoto = await upload(maya.token);
r = await call(`/show/${code}/send`, { method: "POST", token: maya.token, body: { id: "pf3", channel: chD, body: "Here it is in my studio", meta: { img: artistPhoto } } });
const mayaPhotoSeq = r.data.message.seq;
r = await call(`/show/${code}/buyer/sync?since=0`, { token: dana.token });
assert(r.data.messages.some((m) => m.meta && m.meta.img === artistPhoto), "and the artist can send a photo back");

// ---- API: "Seen" ----
r = await call(`/show/${code}/read`, { method: "POST", token: dana.token, body: { ch: chD, seq: mayaPhotoSeq } });
assert(r.data.ok === true, "the buyer marks the artist's reply read");
r = await call(`/show/${code}/sync?since=0`, { token: maya.token });
assert(r.data.reads.some((x) => x.ch === chD && x.who === dana.id && x.seq === mayaPhotoSeq), "the artist sees how far the buyer has read");
r = await call(`/show/${code}/read`, { method: "POST", token: maya.token, body: { ch: chD, seq: 999999 } });
r = await call(`/show/${code}/buyer/sync?since=0`, { token: dana.token });
assert(r.data.reads.some((x) => x.who === maya.id && x.seq === mayaPhotoSeq), "the buyer sees the artist's read, capped at the chat's newest message");
r = await call(`/show/${code}/read`, { method: "POST", token: leo.token, body: { ch: chD, seq: mayaPhotoSeq } });
assert(r.data.ok === false, "another artist can't mark someone else's buyer chat read");
r = await call(`/show/${code}/read`, { method: "POST", token: leo.token, body: { ch: "group", seq: 1 } });
assert(r.data.ok === false, "the Show chat keeps no read receipts");
r = await call(`/show/${code}/read`, { method: "POST", token: dana.token, body: { ch: "buy:bsomeoneelse", seq: 1 } });
assert(r.data.ok === false, "a buyer can only mark their own chat");
r = await call(`/show/${code}/sync?since=0`, { token: leo.token });
assert(!r.data.reads.some((x) => x.ch === chD), "other artists never see another artist's buyer reads");

// ---- live: a DM read arrives over the socket ----
const dmCh = "dm:" + [maya.id, leo.id].sort().join(":");
r = await call(`/show/${code}/send`, { method: "POST", token: maya.token, body: { id: "d1", channel: dmCh, body: "Can you watch my booth at 2?" } });
const d1 = r.data.message.seq;
const mws = await wsOpen(maya.token), lws = await wsOpen(leo.token);
lws.send(JSON.stringify({ t: "read", ch: dmCh, seq: d1 }));
await sleep(500);
assert(mws.got.some((x) => x.t === "read" && x.ch === dmCh && x.who === leo.id && x.seq === d1), "Maya's phone hears right away that Leo read her DM");
mws.close(); lws.close();

// ---- screens: the artist ----
const M = browser(`/s/${code}#dm:${leo.id}`, sess(maya));
await sleep(1300);
assert($(M, ".seen-by") && /^Seen/.test($(M, ".seen-by").textContent), "Maya sees \"Seen\" under her DM to Leo");
const L = browser(`/s/${code}#dms`, sess(leo));
await sleep(900);
await call(`/show/${code}/send`, { method: "POST", token: maya.token, body: { id: "d2", channel: dmCh, body: "Thanks!" } });
await sleep(500);
assert(!$(M, ".seen-by"), "a new message isn't marked seen until Leo opens it");
await go(L, `dm:${maya.id}`, 900);
assert($(M, ".seen-by") && $(M, ".seen-by").textContent.startsWith("Seen"), "it turns to Seen when Leo opens the chat, without a reload");

// groups say who
r = await call(`/show/${code}/group/create`, { method: "POST", token: maya.token, body: { id: "gmsgtest01", name: "Aisle A", members: [leo.id, ana.id] } });
r = await call(`/show/${code}/send`, { method: "POST", token: maya.token, body: { id: "g1", channel: "g:gmsgtest01", body: "Coffee at 11?" } });
await call(`/show/${code}/read`, { method: "POST", token: leo.token, body: { ch: "g:gmsgtest01", seq: r.data.message.seq } });
await go(M, "g:gmsgtest01", 900);
assert($(M, ".seen-by") && $(M, ".seen-by").textContent === "Seen by Leo", "in a group it says who has seen it");
await call(`/show/${code}/read`, { method: "POST", token: ana.token, body: { ch: "g:gmsgtest01", seq: r.data.message.seq } });
await sleep(400);
assert($(M, ".seen-by").textContent === "Seen by everyone", "and Seen by everyone once all have");
await go(M, "group", 400);
assert(!$(M, ".seen-by"), "no read signs in the Show chat");

// quick replies in a buyer chat, with the piece's price
await call(`/show/${code}/buyer/send`, { method: "POST", token: dana.token, body: { id: "pq1", body: "How much is it?", pieceId: "pjar1" } });
await go(M, chD, 900);
const chips = $$(M, ".quick .qr").map((b) => b.textContent); if (process.env.DEBUG) console.log(JSON.stringify(chips));
assert(chips.includes("Tall blue jar is $1,200.") && chips.some((c) => c.includes("Booth A14")) && chips.some((c) => c.includes("photo of your wall")), "the artist gets quick replies, including the price of the piece asked about");
type(M, "#compose-input", "Hi Dana!");
click(M, $$(M, ".quick .qr").find((b) => b.textContent === "Tall blue jar is $1,200."));
assert($(M, "#compose-input").value === "Hi Dana! Tall blue jar is $1,200.", "a tap adds the reply to the box, to edit before sending");
submit(M, "form.composer"); await sleep(700);
r = await call(`/show/${code}/buyer/sync?since=0`, { token: dana.token });
assert(r.data.messages.some((m) => m.body === "Hi Dana! Tall blue jar is $1,200."), "and sends when she taps Send");
fakePhotos(M);
click(M, "[data-act='photo']"); await sleep(1200);
r = await call(`/show/${code}/buyer/sync?since=0`, { token: dana.token });
assert(r.data.messages.filter((m) => m.from === maya.id && m.meta && m.meta.img).length === 2, "the artist's photo button sends a photo to the buyer");

// ---- screens: a new visitor, photo first ----
const V = browser(`/b/${code}/${maya.id}`, {});
fakePhotos(V);
await sleep(1200);
const vchips = $$(V, ".quick .qr").map((b) => b.textContent);
assert(vchips.includes("Is it still available?") && vchips.includes("Do you ship?") && vchips.some((c) => c.includes("my wall")), "the first screen offers quick replies");
click(V, $$(V, ".quick .qr").find((b) => b.textContent === "Do you ship?"));
assert($(V, "#b-msg").value === "Do you ship?", "on the first screen a quick reply goes in the message box");
$(V, "#b-msg").value = "";
click(V, "[data-qr-wall]"); await sleep(600);
assert($(V, ".startphoto img") && $(V, "#b-msg").value === "Would this work on my wall?", "the wall quick reply adds a photo and a question");
$(V, "#b-msg").value = "";
$(V, "#b-phone").value = "305 555 0199"; $(V, "#b-name").value = "Sam";
submit(V, "#start"); await sleep(2500);
r = await call(`/show/${code}/sync?since=0`, { token: maya.token });
const sam = r.data.buyers.find((b) => b.name === "Sam");
assert(sam && r.data.messages.some((m) => m.ch === "buy:" + sam.id && m.from === sam.id && m.meta && m.meta.img && !m.body), "a visitor can send just a photo as their very first message");
assert(text(V).includes("Message Maya") || $(V, "#b-compose"), "the visitor lands in the chat");

// in the chat: chips send at once, show dates, and Seen by the artist
const vq = $$(V, ".quick .qr").map((b) => b.textContent);
assert(vq.includes("Show dates and booth"), "the chat has a Show dates quick reply");
click(V, "[data-qr-when]"); await sleep(200);
assert($(V, ".whencard") && text(V).includes("Dec 3 to 7") && text(V).includes("Booth A14"), "it shows the show dates and the booth right away, with nothing sent");
click(V, $$(V, ".quick .qr").find((b) => b.textContent === "Is it still available?")); await sleep(1200);
r = await call(`/show/${code}/sync?since=0`, { token: maya.token });
const samLast = r.data.messages.filter((m) => m.ch === "buy:" + sam.id).pop();
assert(samLast.body === "Is it still available?", "in the chat a quick reply sends at once");
await call(`/show/${code}/read`, { method: "POST", token: maya.token, body: { ch: "buy:" + sam.id, seq: samLast.seq } });
await sleep(700);
assert($(V, ".seen-by") && $(V, ".seen-by").textContent.startsWith("Seen by Maya"), "the visitor sees when Maya has read it");
click(V, "[data-qr-wall]"); await sleep(1500);
r = await call(`/show/${code}/sync?since=0`, { token: maya.token });
const wallMsg = r.data.messages.filter((m) => m.ch === "buy:" + sam.id).pop();
assert(wallMsg.body === "Would this work on my wall?" && wallMsg.meta && wallMsg.meta.img, "the wall quick reply sends a photo with the question");
assert(!$(V, ".seen-by"), "Seen goes away when there's a newer message Maya hasn't read");
// the visitor reading Maya's reply tells Maya
await call(`/show/${code}/send`, { method: "POST", token: maya.token, body: { id: "sr1", channel: "buy:" + sam.id, body: "Lovely wall. It would fit." } });
await sleep(1200);
r = await call(`/show/${code}/sync?since=0`, { token: maya.token });
const myReply = r.data.messages.filter((m) => m.ch === "buy:" + sam.id).pop();
assert(r.data.reads.some((x) => x.ch === "buy:" + sam.id && x.who === sam.id && x.seq >= myReply.seq), "the open buyer page tells Maya it has seen her reply");

console.log("\nAll Messenger-style checks passed.");
process.exit(0);
