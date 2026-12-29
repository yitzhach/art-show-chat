// Notes: private to the person who wrote them, saved with the show, linked to their own buyers and pieces.
// Run against a local Worker: npx wrangler dev --port 8787, then node test/notes.test.mjs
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
const code = "N" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const dir = (await j("/create", { method: "POST", body: { name: "Notes Test", director: "Dir", code } })).data;
const S = `/show/${dir.code}`;
const maya = (await j(`${S}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;
const omar = (await j(`${S}/join`, { method: "POST", body: { name: "Omar Ruiz", booth: "C3" } })).data;
const img = (await (await fetch(`${BASE}/api${S}/upload`, { method: "POST", headers: { "content-type": "image/jpeg", authorization: "Bearer " + maya.token }, body: JPEG })).json()).id;
await j(`${S}/gallery`, { method: "POST", t: maya.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase", price: "$1,800" }] } });
const buyer = (await j(`${S}/buyer/start`, { method: "POST", body: { artist: maya.me.id, artistId: maya.me.id, name: "Pat Jones", phone: "305-555-0100", body: "Is it available?" } })).data;
const visitor = (await j(`${S}/visitor/start`, { method: "POST", body: {} })).data;
const sync = (await j(`${S}/sync?since=0&r=0`, { t: maya.token })).data;
const pat = sync.buyers[0];
ok(!!buyer.token && !!pat && pat.name === "Pat Jones", "set-up: Pat is Maya's buyer");

const list = async (t) => (await j(`${S}/notes`, { t })).data.notes;
const save = (t, body) => j(`${S}/notes`, { method: "POST", t, body });
const photo = (t, id, o = {}) => fetch(`${BASE}/api${S}/notes/photo/${id}`, { method: o.get ? "GET" : "POST", headers: { ...(o.get ? {} : { "content-type": o.type || "image/jpeg" }), ...(t ? { authorization: "Bearer " + t } : {}) }, body: o.get ? undefined : JPEG });
const n1 = "note-aaaa-0001";

ok((await list(maya.token)).length === 0, "Maya starts with no notes");
let r = await save(maya.token, { id: n1, title: "Pat wants a pair", body: "Two vases,\n about 20 in. tall \n", items: [{ t: "Send photos", d: true }, { t: "Quote shipping" }], pin: { kind: "buyer", id: pat.id }, rev: 0, edit: "e1" });
ok(r.status === 200 && r.data.note.rev === 1 && r.data.note.pin.label === "Pat Jones" && r.data.note.items[0].d === true && r.data.note.items[1].d === false, "she saves a note with a checklist, linked to Pat");
ok(r.data.note.body === "Two vases,\n about 20 in. tall \n", "the text is kept exactly as typed");
r = await save(maya.token, { id: n1, title: "Pat wants a pair", body: "Changed", rev: 0, edit: "e1b" });
ok(r.status === 409 && r.data.note.rev === 1 && r.data.note.edit === "e1" && (await list(maya.token))[0].body.startsWith("Two vases"), "a save from an older copy is refused and changes nothing");
r = await save(maya.token, { id: n1, title: "Pat wants a pair", body: "20 in. tall", items: [], pin: { kind: "piece", id: "pvase00001" }, rev: 1, edit: "e2" });
ok(r.status === 200 && r.data.note.rev === 2 && r.data.note.pin.kind === "piece" && r.data.note.pin.label === "Tall blue vase", "she edits it and links it to a piece instead");
await j(`${S}/gallery`, { method: "POST", t: maya.token, body: { pieces: [] } });
r = await save(maya.token, { id: n1, title: "Pat wants a pair", body: "20 in. tall!", pin: { kind: "piece", id: "pvase00001", label: "x" }, rev: 2, edit: "e3" });
ok(r.status === 200 && r.data.note.pin.label === "Tall blue vase", "the note keeps the piece's name after the piece is removed");

// Nobody else can see, change or delete it.
ok((await list(omar.token)).length === 0 && (await list(dir.token)).length === 0, "another artist and the director don't see it");
for (const [who, t, want] of [["a buyer", buyer.token, 404], ["a visitor", visitor.token, 404], ["someone signed out", null, 401]]) {
  const a = await j(`${S}/notes`, { t }), b = await save(t, { id: n1, title: "x", rev: 3 });
  ok(a.status === want && b.status === want && !JSON.stringify(a.data).includes("Pat wants"), `${who} gets nothing`);
}
r = await save(omar.token, { id: n1, title: "Omar's own", rev: 0 });
ok(r.status === 200 && r.data.note.rev === 1 && (await list(maya.token))[0].title === "Pat wants a pair", "the same note id from Omar makes his own note and leaves Maya's alone");
await j(`${S}/notes/delete`, { method: "POST", t: dir.token, body: { id: n1 } });
ok((await list(maya.token)).length === 1 && (await list(omar.token)).length === 1, "the director can't delete an artist's note");
r = await save(omar.token, { id: "note-omar-0002", title: "Peek", pin: { kind: "buyer", id: pat.id }, rev: 0 });
ok(r.status === 200 && r.data.note.pin === null, "Omar can't link to Maya's buyer or learn their name");
for (const p of ["/sync?since=0&r=0", "/insights", "/feed", "/info", "/data", "/live"]) {
  const x = await j(S + p, { t: dir.token });
  if (JSON.stringify(x.data || "").includes("Pat wants a pair")) ok(false, `the note shows up in ${p}`);
}
ok(true, "notes don't show up in the show's other data");
r = await save(dir.token, { id: "note-dir-00001", title: "Load-in list", rev: 0 });
ok(r.status === 200 && (await list(dir.token)).length === 1 && (await list(maya.token)).length === 1, "the director has their own private notes");

// Photos: only the owner can open them.
const p1 = "ph0000000000000001", p2 = "ph0000000000000002";
ok((await photo(maya.token, p1)).status === 200 && (await photo(maya.token, p1)).status === 200, "a photo can be sent twice without trouble");
ok((await photo(maya.token, p2, { type: "text/html" })).status === 400 && (await photo(maya.token, "x")).status === 400, "only photos are taken");
await photo(maya.token, p2);
r = await save(maya.token, { id: n1, title: "Pat wants a pair", photos: [p1, p2, "ph0000000000000009"], rev: 3, edit: "e4" });
ok(r.status === 200 && r.data.note.photos.join() === [p1, p2].join(), "the note holds her photos, and not one that was never sent");
const got = await photo(maya.token, p1, { get: true });
ok(got.status === 200 && got.headers.get("content-type") === "image/jpeg" && /private/.test(got.headers.get("cache-control")) && (await got.arrayBuffer()).byteLength === JPEG.length, "Maya can open her photo");
ok((await photo(omar.token, p1, { get: true })).status === 404 && (await photo(dir.token, p1, { get: true })).status === 404 && (await photo(null, p1, { get: true })).status === 401 && (await fetch(`${BASE}/api${S}/img/${p1}`)).status === 404, "nobody else can, not even with its address");
r = await save(maya.token, { id: n1, title: "Pat wants a pair", photos: [p2], rev: 4, edit: "e5" });
ok((await photo(maya.token, p1, { get: true })).status === 404 && (await photo(maya.token, p2, { get: true })).status === 200, "a photo taken off a note is deleted, the other stays");

// Limits and odd input
r = await save(maya.token, { id: "note-big-00001", title: "t".repeat(500), body: "b".repeat(20000), items: Array.from({ length: 300 }, () => ({ t: "i".repeat(900) })), rev: 0 });
ok(r.status === 200 && r.data.note.title.length === 120 && r.data.note.body.length === 10000 && r.data.note.items.length === 100 && r.data.note.items[0].t.length === 200, "very long notes are cut to size");
ok((await save(maya.token, { id: "../x", title: "x" })).status === 400 && (await save(maya.token, {})).status === 400, "a note needs a proper id");
r = await save(maya.token, { id: "note-odd-00001", title: { a: 1 }, items: "nope", photos: 7, pin: "x", rev: 0 });
ok(r.status === 200 && r.data.note.items.length === 0 && r.data.note.pin === null, "odd input doesn't break it");

// Delete
r = await j(`${S}/notes/delete`, { method: "POST", t: maya.token, body: { id: n1 } });
const again = await j(`${S}/notes/delete`, { method: "POST", t: maya.token, body: { id: n1 } });
ok(r.status === 200 && again.status === 200 && !(await list(maya.token)).some((n) => n.id === n1), "she deletes it, and deleting twice is fine");
ok((await photo(maya.token, p2, { get: true })).status === 404, "its photo is deleted too");
r = await save(maya.token, { id: n1, title: "Back again", rev: 5 });
ok(r.status === 409 && r.data.gone === true, "a phone that was offline can't bring a deleted note back by accident");
ok((await list(omar.token)).length === 2, "Omar's notes are untouched");

// Chats, buyers and the show carry on as before.
const after = (await j(`${S}/sync?since=0&r=0`, { t: maya.token })).data;
ok(after.buyers.length === sync.buyers.length && after.messages.length >= sync.messages.length && after.show.name === "Notes Test", "Maya's chats, buyers and show are as they were");
await j(`${S}/member/remove`, { method: "POST", t: dir.token, body: { id: maya.me.id } });
ok((await j(`${S}/notes`, { t: maya.token })).status === 401, "someone removed from the show can't open notes there any more");

console.log(fails ? `\n${fails} notes check(s) failed.` : "\nAll notes checks passed.");
process.exit(fails ? 1 : 0);
