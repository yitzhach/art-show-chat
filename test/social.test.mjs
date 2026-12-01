// Gallery feed, comments on pieces, and announcements that also reach visitors. Needs the dev server: npx wrangler dev --port 8787
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"} - ${m}`); if (!c) fails++; };
async function j(path, o = {}) {
  const r = await fetch(BASE + "/api" + path, { method: o.method || (o.body ? "POST" : "GET"), headers: { "content-type": "application/json", ...(o.t ? { authorization: "Bearer " + o.t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const upload = async (show, t) => (await (await fetch(`${BASE}/api/show/${show}/upload`, { method: "POST", headers: { "content-type": "image/jpeg", authorization: "Bearer " + t }, body: JPEG })).json()).id;

const code = "S" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "K");
const dir = (await j("/create", { body: { name: "Red Dot Miami", director: "Isaac", code } })).data;
const maya = (await j(`/show/${code}/join`, { body: { name: "Maya Lin", booth: "B12", medium: "Ceramics" } })).data;
const theo = (await j(`/show/${code}/join`, { body: { name: "Theo Park", booth: "C3" } })).data;
const img = await upload(code, maya.token);
await j(`/show/${code}/gallery`, { t: maya.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase", price: "$1,800" }, { id: "pbowl00002", img, title: "Ash bowl" }] } });

// The feed is public, like the QR page
let f = await j(`/show/${code}/feed`);
ok(f.status === 200 && f.data.posts.length === 2, "the feed lists every piece at the show");
ok(f.data.artists[maya.me.id] && f.data.artists[maya.me.id].name === "Maya Lin" && !("phone" in f.data.artists[maya.me.id]), "the feed shows the artist without their phone or email");
ok(f.data.posts.every((p) => p.comments === 0), "no comments yet");

// A visitor comments; a name is needed the first time
const v = (await j(`/show/${code}/visitor/start`, { body: {} })).data;
let r = await j(`/show/${code}/comment`, { t: v.token, body: { artist: maya.me.id, piece: "pvase00001", body: "Gorgeous glaze!" } });
ok(r.status === 400 && /name/.test(r.data.error), "a visitor without a name is asked for one");
r = await j(`/show/${code}/comment`, { t: v.token, body: { id: "c1x", artist: maya.me.id, piece: "pvase00001", body: "Gorgeous glaze!", name: "Jordan" } });
ok(r.status === 200 && r.data.comment.name === "Jordan" && r.data.comment.kind === "visitor", "the visitor's comment is posted under their name");
const again = await j(`/show/${code}/comment`, { t: v.token, body: { id: "c1x", artist: maya.me.id, piece: "pvase00001", body: "Gorgeous glaze!" } });
ok(again.status === 200 && again.data.comment.id === "c1x", "a resend after bad signal doesn't double-post");
r = await j(`/show/${code}/comment`, { t: v.token, body: { artist: maya.me.id, piece: "nope", body: "hi" } });
ok(r.status === 404, "comments need a listed piece");
r = await j(`/show/${code}/comment`, { t: maya.token, body: { artist: maya.me.id, piece: "pvase00001", body: "Thank you! Come by B12." } });
ok(r.data.comment.kind === "artist" && r.data.comment.name === "Maya Lin", "the artist's reply is marked as the artist");
r = await j(`/show/${code}/comment`, { t: theo.token, body: { artist: maya.me.id, piece: "pvase00001", body: "Love this one" } });
ok(r.data.comment.kind === "exhibitor", "another exhibitor's comment is marked as an exhibitor");
const theoC = r.data.comment.id;

let c = await j(`/show/${code}/comments?artist=${maya.me.id}&piece=pvase00001`);
ok(c.status === 200 && c.data.comments.map((x) => x.body).join("|") === "Gorgeous glaze!|Thank you! Come by B12.|Love this one", "anyone can read the comments, oldest first");
f = await j(`/show/${code}/feed`);
const vase = f.data.posts.find((p) => p.piece.id === "pvase00001");
ok(vase.comments === 3 && vase.recent.length === 2 && vase.recent[1].body === "Love this one", "the feed shows the comment count and the latest two");

// The artist sees comments on their work in their app
const s = await j(`/show/${code}/sync?since=0`, { t: maya.token });
ok(s.data.comments.length === 3 && s.data.comments[0].body === "Love this one", "the artist's app gets comments on their pieces, newest first");

// Removing: your own, or the artist on their pieces, or the director
r = await j(`/show/${code}/comment/delete`, { t: v.token, body: { id: theoC } });
ok(r.status === 403, "a visitor can't remove someone else's comment");
r = await j(`/show/${code}/comment/delete`, { t: maya.token, body: { id: theoC } });
ok(r.status === 200, "the artist can remove a comment on their piece");
r = await j(`/show/${code}/comment/delete`, { t: v.token, body: { id: "c1x" } });
ok(r.status === 200, "a visitor can remove their own comment");
c = await j(`/show/${code}/comments?artist=${maya.me.id}&piece=pvase00001`);
ok(c.data.comments.length === 1, "removed comments are gone for everyone");

// Announcements can also go to visitors, and show up in the visitor app
await j(`/show/${code}/send`, { t: dir.token, body: { channel: "ann", body: "Exhibitors only: load-out at 5" } });
await j(`/show/${code}/send`, { t: dir.token, body: { channel: "ann", body: "Live painting at 4pm by the entrance!", meta: { visitors: true } } });
const vi = await j(`/show/${code}/visit/info`);
ok(vi.data.news.length === 1 && vi.data.news[0].body.startsWith("Live painting"), "only announcements sent to visitors show in the visitor app");
r = await j(`/show/${code}/send`, { t: maya.token, body: { channel: "ann", body: "hi", meta: { visitors: true } } });
ok(r.status === 403, "only the director can announce");

// ---- the screens (jsdom) ----
const { JSDOM } = await import("jsdom");
const fs = await import("node:fs");
const html = fs.readFileSync("public/index.html", "utf8").replace(/<script[^>]*><\/script>/g, "");
const appJs = fs.readFileSync("public/app.js", "utf8"), qrJs = fs.readFileSync("public/vendor/qrcode.js", "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function browser(path, storage = {}) {
  const dom = new JSDOM(html, { url: BASE + path, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  w.fetch = (u, o) => fetch(String(u).startsWith("data:") ? u : new URL(u, BASE), o);
  w.WebSocket = WebSocket;
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.confirm = () => true;
  Object.defineProperty(w, "crypto", { value: globalThis.crypto });
  w.eval(qrJs + "\nwindow.qrcode = qrcode;");
  w.eval(appJs);
  return w;
}
const $ = (w, q) => w.document.querySelector(q);
const click = (w, q) => { const el = $(w, q); if (!el) throw new Error("no " + q); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); };
const text = (w) => w.document.getElementById("app").textContent;
const sess = (m, role = "artist") => JSON.stringify({ [code]: { token: m.token, id: m.me.id, name: m.me.name, role } });

// An exhibitor's Gallery tab shows the show's pieces as posts
let t = browser(`/s/${code}#feed`, { "asc.sessions": sess(theo) }); await sleep(1500);
ok(t.document.querySelectorAll(".post").length === 2 && text(t).includes("Tall blue vase"), "the Gallery tab shows every piece as a post");
ok(!$(t, "[data-like]") && $(t, ".post .pa[data-act='dm-piece']"), "exhibitors can comment and message, visitors like");
click(t, "[data-open-post]"); await sleep(900);
ok(t.location.hash.startsWith("#post:") && $(t, "#c-form"), "tapping comments opens the piece with a comment box");

// A visitor likes from the feed, comments with their name, and sees it
const v2 = browser(`/v/${code}#feed`); await sleep(1500);
ok(v2.document.querySelectorAll(".post").length === 2, "visitors see the Gallery too");
click(v2, `[data-like="${maya.me.id}.pbowl00002"]`); await sleep(500);
ok($(v2, `[data-like="${maya.me.id}.pbowl00002"]`).classList.contains("on") && $(v2, ".favbtn").textContent.trim() === "1", "a like saves the piece to their favorites");
v2.location.hash = `p=${maya.me.id}.pbowl00002`; await sleep(900);
ok($(v2, "#c-name") && $(v2, "#c-input"), "a first-time visitor is asked for a name with their comment");
$(v2, "#c-name").value = "Sam"; $(v2, "#c-input").value = "What glaze is this?";
$(v2, "#c-form").dispatchEvent(new v2.Event("submit", { bubbles: true, cancelable: true })); await sleep(900);
ok(text(v2).includes("What glaze is this?") && text(v2).includes("Sam"), "the comment shows under the piece");

// The artist gets it in their app, and the badge on Gallery
const m = browser(`/s/${code}#feed`, { "asc.sessions": sess(maya) }); await sleep(1500);
ok(text(m).includes("Comments on your pieces"), "the artist sees comments on their pieces at the top of the Gallery");
click(m, "[data-go='comments']"); await sleep(500);
ok(text(m).includes("What glaze is this?"), "and every comment in one list");

// The director can send an announcement to visitors too
const d = browser(`/s/${code}#ann`, { "asc.sessions": sess(dir, "director") }); await sleep(1200);
click(d, "[data-annvis='1']"); await sleep(200);
ok($(d, "[data-annvis='1']").getAttribute("aria-pressed") === "true" && text(d).includes("Send to everyone"), "announcements can go to exhibitors and visitors");

// The director can exhibit too: a + in the Gallery, and their pieces show like any artist's
d.location.hash = "feed"; await sleep(900);
ok($(d, "[data-act='new-piece']"), "the director gets the + to post a piece in the Gallery");
const dimg = await upload(code, dir.token);
r = await j(`/show/${code}/gallery`, { t: dir.token, body: { pieces: [{ id: "pdir000001", img: dimg, title: "Night harbor", price: "$900" }] } });
ok(r.status === 200 && r.data.gallery.pieces.length === 1, "the director can save their own pieces");
f = await j(`/show/${code}/feed`);
ok(f.data.posts.some((p) => p.artist === dir.me.id && p.piece.title === "Night harbor") && f.data.artists[dir.me.id], "the director's pieces show in the Gallery feed");
await j(`/show/${code}/comment`, { t: v.token, body: { id: "cdir1", artist: dir.me.id, piece: "pdir000001", body: "Is this oil?" } });
const ds = await j(`/show/${code}/sync?since=0`, { t: dir.token });
ok(ds.data.comments.some((c) => c.body === "Is this oil?"), "the director gets comments on their pieces");

// Quick reactions on a piece: one per person, switch or take it back
r = await j(`/show/${code}/piece/react`, { t: v.token, body: { artist: maya.me.id, piece: "pvase00001", emoji: "clap" } });
ok(r.status === 200 && r.data.rx.clap === 1 && r.data.mine === "clap", "a visitor can clap for a piece");
await j(`/show/${code}/piece/react`, { t: theo.token, body: { artist: maya.me.id, piece: "pvase00001", emoji: "clap" } });
r = await j(`/show/${code}/piece/react`, { t: v.token, body: { artist: maya.me.id, piece: "pvase00001", emoji: "fire" } });
ok(r.data.rx.clap === 1 && r.data.rx.fire === 1, "picking another reaction replaces your first one");
r = await j(`/show/${code}/piece/react`, { t: v.token, body: { artist: maya.me.id, piece: "pvase00001", emoji: "" } });
ok(!r.data.rx.fire && r.data.rx.clap === 1, "a visitor can take their reaction back");
r = await j(`/show/${code}/piece/react`, { t: v.token, body: { artist: maya.me.id, piece: "pvase00001", emoji: "poop" } });
ok(r.status === 400, "only the show's reactions are allowed");
r = await j(`/show/${code}/piece/react`, { body: { artist: maya.me.id, piece: "pvase00001", emoji: "clap" } });
ok(r.status === 401, "reacting needs a visitor, buyer or member key");
f = await j(`/show/${code}/feed`);
ok(f.data.posts.find((p) => p.piece.id === "pvase00001").rx.clap === 1, "the feed shows each piece's reactions");
const mr = browser(`/s/${code}#feed`, { "asc.sessions": sess(maya) }); await sleep(1500);
ok($(mr, `[data-prx='clap'][data-pkey='${maya.me.id}.pvase00001']`) && $(mr, "[data-prx-open]"), "the Gallery shows the reaction counts and a button to add one");
click(mr, `[data-prx-open='${maya.me.id}.pbowl00002']`); await sleep(100);
ok(mr.document.querySelectorAll(".rxpick [data-pick]").length === 6, "the picker offers six art-show reactions");
mr.document.querySelector(".rxpick [data-pick='wow']").dispatchEvent(new mr.MouseEvent("click", { bubbles: true })); await sleep(900);
f = await j(`/show/${code}/feed`);
ok(f.data.posts.find((p) => p.piece.id === "pbowl00002").rx.wow === 1 && $(mr, `[data-prx='wow'].mine`), "picking one saves it and marks it as yours");

if (fails) { console.error(`\n${fails} social check(s) failed.`); process.exit(1); }
console.log("\nAll gallery feed, comment and visitor-news checks passed.");
process.exit(0);
