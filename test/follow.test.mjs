// Follow an artist with just an email: the follow, the artist's list and count, stopping, and the confirm link.
// Run against a local Worker: npx wrangler dev --port 8787, then node test/follow.test.mjs
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"} - ${m}`); if (!c) fails++; };
async function j(path, o = {}) {
  const r = await fetch(BASE + "/api" + path, { method: o.method || "GET", headers: { "content-type": "application/json", ...(o.t ? { authorization: "Bearer " + o.t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}
const code = "F" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "Q");
const dir = (await j("/create", { method: "POST", body: { name: "Follow Test", director: "Dir", code } })).data;
const show = dir.code;
const maya = (await j(`/show/${show}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } })).data;
const omar = (await j(`/show/${show}/join`, { method: "POST", body: { name: "Omar Ruiz", booth: "C3" } })).data;
const v1 = (await j(`/show/${show}/visitor/start`, { method: "POST", body: { via: "artist" } })).data;
const v2 = (await j(`/show/${show}/visitor/start`, { method: "POST", body: {} })).data;

let r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: maya.me.id } });
ok(r.status === 400 && /email/i.test(r.data.error), "following needs an email when the visitor hasn't left one");
r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: maya.me.id, email: "not-an-email" } });
ok(r.status === 400, "a bad email is refused");
r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: dir.me.id, email: "pat@example.com" } });
ok(r.status === 404, "the director can't be followed like an artist");
r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: maya.me.id, email: "pat@example.com", name: "Pat" } });
ok(r.status === 200 && r.data.visitor.email === "pat@example.com" && r.data.visitor.follows.length === 1 && r.data.visitor.follows[0].name === "Maya Lin", "a visitor follows Maya with just an email");
ok(r.data.visitor.shareArtists === false && r.data.visitor.recap === false, "following one artist doesn't tick any other box");
r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: omar.me.id } });
ok(r.status === 200 && r.data.visitor.follows.length === 2, "with the email already on file, following another artist is one tap");
await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: omar.me.id } });
const me = (await j(`/show/${show}/visitor/me`, { t: v1.token })).data;
ok(me.visitor.follows.length === 2, "following twice keeps one follow, and the visitor's page lists who they follow");

// The artist's collector circle link (Art-Talk-Back#70): https only, shown to visitors with the artist.
r = await j(`/show/${show}/me`, { method: "POST", t: maya.token, body: { circleUrl: "javascript:alert(1)" } });
ok(r.status === 400, "a collector circle link must be https");
r = await j(`/show/${show}/me`, { method: "POST", t: maya.token, body: { circleUrl: "https://maya.example/circle" } });
ok(r.status === 200 && r.data.me.circleUrl === "https://maya.example/circle", "Maya saves her collector circle link");
r = await j(`/show/${show}/artist?id=${maya.me.id}`);
ok(r.data.artist && r.data.artist.circleUrl === "https://maya.example/circle", "visitors see Maya's collector circle link");

// Site pings (Art-Talk-Back#71): a private link per artist; only its key rings through.
r = await j(`/show/${show}/ping-key`, { method: "POST", t: maya.token, body: {} });
ok(r.status === 200 && /\/api\/show\/[A-Z0-9]+\/ping\?k=[A-Za-z0-9_-]{20,}$/.test(r.data.url), "Maya makes her site ping link");
const pingPath = new URL(r.data.url).pathname.replace(/^\/api/, "") + new URL(r.data.url).search;
r = await j(pingPath, { method: "POST", body: { title: "Ping from your site: Pat", body: "Is the blue one available?" } });
ok(r.status === 200 && r.data.ok === true, "her site can ping her with the link");
r = await j(`/show/${show}/ping?k=${"x".repeat(32)}`, { method: "POST", body: {} });
ok(r.status === 404, "a wrong key pings nobody");
const second = (await j(`/show/${show}/ping-key`, { method: "POST", t: maya.token, body: {} })).data.url;
r = await j(pingPath, { method: "POST", body: {} });
ok(r.status === 404 && second !== undefined, "a new link stops the old one");
r = await j(`/show/${show}/ping-key`, { method: "POST", t: dir.token, body: {} });
ok(r.status === 403, "the director has no site ping link");

// What the artist sees
let ins = (await j(`/show/${show}/insights`, { t: maya.token })).data;
ok(ins.followers === 1, "Maya sees one follower");
const lead = ins.leads.find((l) => l.email === "pat@example.com");
ok(!!lead && lead.follows === true && lead.name === "Pat", "Maya's list of people who want to hear from her includes the follower, marked as following");
r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v2.token, body: { artist: omar.me.id, email: "sam@example.com" } });
ins = (await j(`/show/${show}/insights`, { t: maya.token })).data;
ok(ins.followers === 1 && !ins.leads.some((l) => l.email === "sam@example.com"), "Maya doesn't see someone who follows only Omar");

// Stopping
r = await j(`/show/${show}/visitor/follow`, { method: "POST", t: v1.token, body: { artist: maya.me.id, on: false } });
ok(r.status === 200 && r.data.visitor.follows.length === 1 && r.data.visitor.follows[0].id === omar.me.id, "a visitor stops following Maya");
ins = (await j(`/show/${show}/insights`, { t: maya.token })).data;
ok(ins.followers === 0 && !ins.leads.some((l) => l.email === "pat@example.com"), "after they stop, Maya no longer sees them");

// Confirm link and changed email
ok(me.visitor.confirmed === false, "a new email starts unconfirmed");
r = await j(`/show/${show}/visitor/confirm`, { method: "POST", t: v1.token });
ok(r.status === 200 && r.data.visitor.confirmed === true, "the link in the welcome email confirms it");
r = await j(`/show/${show}/visitor/me`, { method: "POST", t: v1.token, body: { email: "pat.new@example.com" } });
ok(r.data.visitor.confirmed === false, "changing the email means confirming again");

// Access
ok([403, 404].includes((await j(`/show/${show}/visitor/follow`, { method: "POST", t: maya.token, body: { artist: omar.me.id } })).status), "an artist's key can't follow as a visitor");
ok((await j(`/show/${show}/visitor/follow`, { method: "POST", body: { artist: omar.me.id, email: "x@example.com" } })).status === 401, "following needs the visitor's own key");
const data = (await j(`/show/${show}/data`, { t: dir.token })).data;
ok(data.totals.follows === 2 && data.totals.followers === 2, "the director sees how many follows there are, as totals");

console.log(fails ? `\n${fails} follow check(s) failed.` : "\nAll follow checks passed.");
process.exit(fails ? 1 : 0);
