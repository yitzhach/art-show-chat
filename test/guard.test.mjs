// Guest comment protection: the bot trap, the Turnstile person check, the AI screen and the director's review list.
// Starts a fake Turnstile + Resend server and its own local Worker (AI_SCREEN=test stands in for Workers AI).
// Run: node test/guard.test.mjs
import http from "node:http";
import { spawn } from "node:child_process";

const MOCK = 8797, PORT = 8796, B = `http://127.0.0.1:${PORT}`;
const mails = [], verifies = [];
const mock = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const raw = Buffer.concat(chunks);
    if (req.url.startsWith("/siteverify")) {
      const form = await new Request("http://x", { method: "POST", headers: { "content-type": req.headers["content-type"] }, body: raw }).formData();
      const token = form.get("response");
      verifies.push({ token, secret: form.get("secret") });
      if (token === "down") { res.writeHead(500); return res.end("oops"); }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(token === "good" ? { success: true } : { success: false, "error-codes": ["invalid-input-response"] }));
    }
    try { mails.push(JSON.parse(String(raw))); } catch {}
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"id":"x"}');
  });
}).listen(MOCK, "127.0.0.1");

function startWorker(vars) {
  const args = ["wrangler", "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", `/tmp/asc-guard-${Date.now()}`];
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);
  const p = spawn("npx", args, { stdio: ["ignore", "pipe", "pipe"], detached: true });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("worker did not start")), 60000);
    const on = (b) => { if (/Ready on/.test(String(b))) { clearTimeout(t); resolve(p); } };
    p.stdout.on("data", on); p.stderr.on("data", on);
  });
}
const j = async (path, o = {}) => {
  const r = await fetch(B + "/api" + path, { method: o.method || (o.body ? "POST" : "GET"), headers: { "content-type": "application/json", ...(o.t ? { authorization: "Bearer " + o.t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"} - ${m}`); if (!c) fails++; };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

const w = await startWorker({
  TURNSTILE_SITE_KEY: "site-key-test", TURNSTILE_SECRET: "secret-test", TURNSTILE_VERIFY_URL: `http://127.0.0.1:${MOCK}/siteverify`,
  AI_SCREEN: "test", RESEND_API_KEY: "re_test", RESEND_API_URL: `http://127.0.0.1:${MOCK}/emails`, OWNER_EMAIL: "owner@example.com",
});
try {
  const code = "G" + Math.random().toString(36).slice(2, 7).toUpperCase().replace(/[^A-Z0-9]/g, "K");
  const dir = (await j("/create", { body: { name: "Red Dot Miami", director: "Isaac", code } })).data;
  const maya = (await j(`/show/${code}/join`, { body: { name: "Maya Lin", booth: "B12" } })).data;
  const img = (await (await fetch(`${B}/api/show/${code}/upload`, { method: "POST", headers: { "content-type": "image/jpeg", authorization: "Bearer " + maya.token }, body: JPEG })).json()).id;
  await j(`/show/${code}/gallery`, { t: maya.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase" }] } });
  const piece = { artist: maya.me.id, piece: "pvase00001" };
  const visible = async () => (await j(`/show/${code}/comments?artist=${maya.me.id}&piece=pvase00001`)).data.comments.map((c) => c.body);

  // The person check
  const v = (await j(`/show/${code}/visitor/start`, { body: {} })).data;
  let r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g1", name: "Jordan", body: "Gorgeous glaze!" } });
  ok(r.status === 403 && r.data.human === "site-key-test", "a guest's first comment asks for the quiet person check, with the site key");
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g1", name: "Jordan", body: "Gorgeous glaze!", turnstile: "bad" } });
  ok(r.status === 403 && r.data.human, "a failed person check is asked again");
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g1", name: "Jordan", body: "Gorgeous glaze!", turnstile: "good" } });
  ok(r.status === 200 && !r.data.held && r.data.comment.body === "Gorgeous glaze!", "a passed check posts the comment");
  ok(verifies.some((x) => x.token === "good" && x.secret === "secret-test"), "the token is checked with the secret key on the server");
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g2", name: "Jordan", body: "What clay is it?" } });
  ok(r.status === 200 && !r.data.held, "the same phone isn't checked again that day");

  // Exhibitors are never checked, even with a link
  r = await j(`/show/${code}/comment`, { t: maya.token, body: { ...piece, id: "a1", body: "Thanks! More at mayalin.com" } });
  ok(r.status === 200 && !r.data.held, "the artist's own comments skip the checks");

  // The bot trap
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g3", name: "Jordan", body: "Buy now", homepage: "http://spam.example" } });
  ok(r.status === 200 && r.data.comment && !r.data.held, "a bot that fills the hidden field is told it worked");
  ok(!(await visible()).includes("Buy now"), "but nothing is saved");

  // The screen: links, unkind or spam text, and a failed AI check all wait for review
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g4", name: "Jordan", body: "Cheap prints at www.example.ru" } });
  ok(r.status === 200 && r.data.held === true, "a guest comment with a link is held");
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g5", name: "Jordan", body: "This is stupid" } });
  ok(r.data.held === true, "an unkind comment the AI flags is held");
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g6", name: "Jordan", body: "Lovely AI-DOWN" } });
  ok(r.data.held === true, "if the AI check can't run, the comment is held rather than lost");
  r = await j(`/show/${code}/comment`, { t: v.token, body: { ...piece, id: "g5", name: "Jordan", body: "This is stupid" } });
  ok(r.status === 200 && r.data.held === true, "resending a held comment doesn't post it");
  const vis = await visible();
  ok(vis.join("|") === "Gorgeous glaze!|What clay is it?|Thanks! More at mayalin.com", "held comments are hidden from everyone");
  const feed = (await j(`/show/${code}/feed`)).data;
  ok(feed.posts[0].comments === 3, "and left out of the Gallery's comment count");
  const artistSync = (await j(`/show/${code}/sync?since=0`, { t: maya.token })).data;
  ok(artistSync.comments.length === 3 && artistSync.held === undefined, "the artist isn't notified of held comments");

  // Turnstile down: the comment is held, not refused
  const v2 = (await j(`/show/${code}/visitor/start`, { body: {} })).data;
  r = await j(`/show/${code}/comment`, { t: v2.token, body: { ...piece, id: "h1", name: "Sam", body: "Nice", turnstile: "down" } });
  ok(r.status === 200 && r.data.held === true, "if Turnstile can't be reached, the comment is held");

  // The director's review list
  let s = (await j(`/show/${code}/sync?since=0`, { t: dir.token })).data;
  ok(s.held && s.held.length === 4, "the director's app gets the held comments");
  const link = s.held.find((c) => c.id === "g4");
  ok(link && link.flag === "Has a link" && link.pieceTitle === "Tall blue vase" && link.artistName === "Maya Lin", "each says why it was held and where");
  ok(s.held.find((c) => c.id === "g5").flag.startsWith("AI:"), "the AI's reason is shown");
  r = await j(`/show/${code}/held`, { t: maya.token });
  ok(r.status !== 200, "artists can't see the review list");
  r = await j(`/show/${code}/held/decide`, { t: maya.token, body: { id: "g4", approve: true } });
  ok(r.status !== 200, "or approve from it");
  r = await j(`/show/${code}/held/decide`, { t: dir.token, body: { id: "g4", approve: true } });
  ok(r.status === 200 && r.data.held.length === 3, "the director approves one");
  ok((await visible()).includes("Cheap prints at www.example.ru"), "and it posts");
  r = await j(`/show/${code}/held/decide`, { t: dir.token, body: { id: "g5", approve: false } });
  ok(r.status === 200 && r.data.held.length === 2 && !(await visible()).includes("This is stupid"), "a removed one never shows");

  await wait(800);
  const flagged = mails.filter((m) => /review/i.test(m.subject || ""));
  ok(flagged.length === 1 && flagged[0].to[0] === "owner@example.com", "the owner gets one email about held comments, not one per comment");
  ok(flagged.length && /Cheap prints/.test(flagged[0].text), "the email shows the comment");
} catch (e) {
  console.error(e);
  fails++;
} finally {
  try { process.kill(-w.pid); } catch {}
  mock.close();
}
console.log(fails ? `\n${fails} guest comment check(s) failed.` : "\nAll guest comment protection checks passed.");
process.exit(fails ? 1 : 0);
