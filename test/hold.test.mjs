// Ask to hold: a visitor asks, the artist holds, declines, releases or marks sold, and other visitors see "On hold".
// Run against a local Worker: npx wrangler dev --port 8787, then node test/hold.test.mjs
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"} - ${m}`); if (!c) fails++; };
async function j(path, o = {}) {
  const r = await fetch(BASE + "/api" + path, { method: o.method || "GET", headers: { "content-type": "application/json", ...(o.t ? { authorization: "Bearer " + o.t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const upload = async (show, t) => (await (await fetch(`${BASE}/api/show/${show}/upload`, { method: "POST", headers: { "content-type": "image/jpeg", authorization: "Bearer " + t }, body: JPEG })).json()).id;
const code = "H" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const dir = (await j("/create", { method: "POST", body: { name: "Hold Test", director: "Dir", code } })).data;
const show = dir.code;
const maya = (await j(`/show/${show}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;
const omar = (await j(`/show/${show}/join`, { method: "POST", body: { name: "Omar Ruiz", booth: "C3" } })).data;
const [i1, i2] = [await upload(show, maya.token), await upload(show, maya.token)];
await j(`/show/${show}/gallery`, { method: "POST", t: maya.token, body: { pieces: [{ id: "pvase00001", img: i1, title: "Tall blue vase", price: "$1,800" }, { id: "pbowl00001", img: i2, title: "Ash bowl", price: "$240", sold: true }] } });
const v1 = (await j(`/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
const v2 = (await j(`/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
const ask = (t, body) => j(`/show/${show}/visitor/hold`, { method: "POST", t, body: { artist: maya.me.id, piece: "pvase00001", ...body } });

let r = await ask(v1.token, { phone: "305-555-0100" });
ok(r.status === 400 && /name/i.test(r.data.error), "a hold request needs a name");
r = await ask(v1.token, { name: "Pat" });
ok(r.status === 400 && /phone or email/i.test(r.data.error), "and a phone or email so the artist can reach them");
r = await ask(v1.token, { name: "Pat", phone: "305-555-0100", piece: "pbowl00001" });
ok(r.status === 409, "a sold piece can't be held");
r = await ask(v1.token, { name: "Pat", phone: "305-555-0100", note: "Back at 3pm" });
ok(r.status === 200 && r.data.hold.status === "asked" && r.data.hold.title === "Tall blue vase", "a visitor asks Maya to hold the vase");
ok(!("phone" in r.data.hold), "the visitor's copy doesn't echo contact details");
const hid = r.data.hold.id;
const again = await ask(v1.token, { name: "Pat", phone: "305-555-0100" });
ok(again.data.hold.id === hid && again.data.again === true, "asking twice keeps one open request");
let me = (await j(`/show/${show}/visitor/me`, { t: v1.token })).data;
ok(me.holds.length === 1 && me.favs.some((f) => f.k === `p:${maya.me.id}:pvase00001`) && me.visitor.name === "Pat", "the request shows on the visitor's page, saves the piece, and keeps their name for next time");

// The artist's side
let ins = (await j(`/show/${show}/insights`, { t: maya.token })).data;
const h = ins.holds.find((x) => x.id === hid);
ok(!!h && h.name === "Pat" && h.phone === "305-555-0100" && h.note === "Back at 3pm" && h.status === "asked", "Maya sees the request with Pat's name, phone and note");
ok((await j(`/show/${show}/hold/decide`, { method: "POST", t: omar.token, body: { id: hid, do: "hold" } })).status === 404, "another artist can't answer Maya's request");
r = await j(`/show/${show}/hold/decide`, { method: "POST", t: maya.token, body: { id: hid, do: "hold", hours: 48 } });
const hrs = (r.data.hold.until - Date.now()) / 3600e3;
ok(r.status === 200 && r.data.hold.status === "held" && hrs > 47.9 && hrs <= 48, "Maya holds it for 48 hours");

// Everyone else sees it on hold
const booth = (await j(`/show/${show}/visit/booth?b=B12`)).data;
const pc = booth.gallery.pieces.find((x) => x.id === "pvase00001");
ok(pc.held > Date.now(), "the booth page shows the vase on hold");
const feed = (await j(`/show/${show}/feed`)).data;
ok(feed.posts.find((p) => p.piece.id === "pvase00001").piece.held > 0, "the Gallery shows it on hold too");
const qr = (await j(`/show/${show}/artist?id=${maya.me.id}`)).data;
ok(qr.gallery.pieces.find((x) => x.id === "pvase00001").held > 0, "and so does Maya's QR card page");
me = (await j(`/show/${show}/visitor/me`, { t: v1.token })).data;
ok(me.holds[0].status === "held" && me.holds[0].until > Date.now(), "Pat's page says it's held for them");
r = await ask(v2.token, { name: "Sam", email: "sam@example.com" });
ok(r.status === 200 && r.data.hold.status === "asked", "another visitor can still ask, as a backup");
const h2 = r.data.hold.id;

// Saving the gallery (as the artist's app does, with what it was given) doesn't store the hold into the piece
await j(`/show/${show}/gallery`, { method: "POST", t: maya.token, body: { pieces: booth.gallery.pieces } });
ok(!("held" in (await j(`/show/${show}/gallery`, { method: "POST", t: maya.token, body: { pieces: booth.gallery.pieces } })).data.gallery.pieces[0]), "the hold isn't written into Maya's saved gallery");

// Release, decline, sold
r = await j(`/show/${show}/hold/decide`, { method: "POST", t: maya.token, body: { id: hid, do: "release" } });
ok(r.data.hold.status === "released" && !(await j(`/show/${show}/visit/booth?b=B12`)).data.gallery.pieces.find((x) => x.id === "pvase00001").held, "after Maya releases it, the vase shows as available");
r = await j(`/show/${show}/hold/decide`, { method: "POST", t: maya.token, body: { id: h2, do: "decline" } });
ok(r.data.hold.status === "declined", "Maya declines Sam's request");
r = await j(`/show/${show}/hold/decide`, { method: "POST", t: maya.token, body: { id: h2, do: "sold" } });
const sold = (await j(`/show/${show}/visit/booth?b=B12`)).data.gallery.pieces.find((x) => x.id === "pvase00001");
ok(r.data.hold.status === "sold" && sold.sold === true, "marking sold from a hold marks the piece sold");
ok((await ask(v1.token, { name: "Pat", phone: "1" })).status === 409, "once sold, no new hold requests");
ok((await j(`/show/${show}/hold/decide`, { method: "POST", t: maya.token, body: { id: h2, do: "dance" } })).status === 400, "an unknown answer is refused");
ok((await j(`/show/${show}/visitor/hold`, { method: "POST", body: { artist: maya.me.id, piece: "pvase00001", name: "X", phone: "1" } })).status === 401, "asking needs the visitor's own key");

console.log(fails ? `\n${fails} hold check(s) failed.` : "\nAll hold checks passed.");
process.exit(fails ? 1 : 0);
