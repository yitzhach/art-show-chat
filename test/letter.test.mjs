// The collector letter: a clear opt-in, the artist's What's new, the director's preview, one-click leaving, and the send rules.
// Run against a local Worker: npx wrangler dev --port 8787, then node test/letter.test.mjs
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
const code = "N" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const dir = (await j("/create", { method: "POST", body: { name: "Red Dot Miami", director: "Isaac", code } })).data;
const show = dir.code;
const maya = (await j(`/show/${show}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;
const omar = (await j(`/show/${show}/join`, { method: "POST", body: { name: "Omar Ruiz", booth: "C3" } })).data;
const img = await upload(show, maya.token);
await j(`/show/${show}/gallery`, { method: "POST", t: maya.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase", price: "$1,800" }] } });

// Opt-in is separate and starts off
const v1 = (await j(`/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
let r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: maya.me.id, email: "pat@example.com" } });
ok(r.data.visitor.letter === false, "following an artist doesn't sign anyone up for the letter");
r = await j(`/show/${show}/visitor/me`, { method: "POST", t: v1.token, body: { recap: true, shareArtists: true, shareShow: true } });
ok(r.data.visitor.letter === false, "ticking the other boxes doesn't either");
const v2 = (await j(`/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
r = await j(`/show/${show}/visitor/me`, { method: "POST", t: v2.token, body: { letter: true } });
ok(r.status === 400 && /email/i.test(r.data.error), "the letter needs an email");
r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: omar.me.id, letter: true } });
ok(r.data.visitor.letter === true, "a visitor can say yes from the Follow sheet's own unticked box");
r = await j(`/show/${show}/visitor/me`, { method: "POST", t: v2.token, body: { email: "sam@example.com", letter: true } });
ok(r.data.visitor.letter === true && r.data.visitor.confirmed === false, "or from their settings; it waits for the email to be confirmed");

// Artist news
ok((await j(`/show/${show}/news`, { method: "POST", t: dir.token, body: { text: "x" } })).status === 403, "only artists write What's new");
r = await j(`/show/${show}/news`, { method: "POST", t: maya.token, body: { text: "A new cobalt series this winter.", next: "Art Palm Beach, Jan 22", pieces: ["pvase00001", "pnope"] } });
ok(r.data.news.text === "A new cobalt series this winter." && r.data.news.pieces.length === 1, "Maya saves her note, where she shows next, and a piece (only her own)");
ok((await j(`/show/${show}/news`, { t: maya.token })).data.news.next === "Art Palm Beach, Jan 22", "and reads it back");

// The director's view
let st = (await j(`/show/${show}/letter`, { t: dir.token })).data.letter;
ok(st.subscribers === 0 && st.waiting === 2 && st.withNews === 1 && st.artists === 2, "the director sees 0 confirmed, 2 waiting to confirm, and 1 of 2 artists with news");
await j(`/show/${show}/visitor/confirm`, { method: "POST", t: v1.token });
st = (await j(`/show/${show}/letter`, { t: dir.token })).data.letter;
ok(st.subscribers === 1, "once Pat confirms, they count as signed up");
ok((await j(`/show/${show}/letter`, { t: maya.token })).status === 403, "only the director runs the letter");
await j(`/show/${show}/letter`, { method: "POST", t: dir.token, body: { note: "Hello from Miami!" } });
const pv = (await j(`/show/${show}/letter/preview`, { method: "POST", t: dir.token, body: {} })).data;
ok(/New work from Maya Lin/.test(pv.subject) && /Hello from Miami!/.test(pv.text) && /A new cobalt series/.test(pv.text) && /Art Palm Beach/.test(pv.text), "the preview has the director's note and Maya's news");
ok(!/Omar/.test(pv.text) && !/\$1,800/.test(pv.text), "Omar has no news so he isn't in it, and no prices are sent");
ok(/You signed up for this at Red Dot Miami/.test(pv.text) && /Leave the list with one click: http/.test(pv.text), "it says why they're getting it and has a one-click way to leave");
ok((await j(`/show/${show}/letter/send`, { method: "POST", t: dir.token, body: {} })).status === 409, "without email set up, nothing is sent");

// One click to leave
const unsub = pv.text.match(/Leave the list with one click: (\S+)/)[1].replace(/^https?:\/\/[^/]+/, BASE);
let page = await fetch(unsub);
ok(page.status === 200 && /take me off the list/.test(await page.text()), "the leave link opens a page with one button (so link scanners can't unsubscribe anyone)");
ok((await j(`/show/${show}/visitor/me`, { t: v1.token })).data.visitor.letter === true, "opening the page alone changes nothing");
page = await fetch(unsub, { method: "POST" });
ok(page.status === 200 && /off the list/.test(await page.text()), "pressing it (or the mail app's one-click) takes them off");
ok((await j(`/show/${show}/visitor/me`, { t: v1.token })).data.visitor.letter === false, "and they're off");
ok((await fetch(unsub.replace(/s=[^&]+/, "s=forged000000000000000000"), { method: "POST" })).status === 404, "a forged link changes nothing");

console.log(fails ? `\n${fails} letter check(s) failed.` : "\nAll letter checks passed.");
process.exit(fails ? 1 : 0);
