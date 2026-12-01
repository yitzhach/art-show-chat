// Email checks: starts a fake Resend server and a local Worker pointed at it.
// Run: node test/mail.test.mjs
import http from "node:http";
import { spawn } from "node:child_process";

const MOCK = 8799;
let PORT = 8788, B = `http://127.0.0.1:${PORT}`;
const sent = [];
const mock = http.createServer((req, res) => {
  let d = "";
  req.on("data", (c) => (d += c));
  req.on("end", () => { try { sent.push({ auth: req.headers.authorization, ...JSON.parse(d) }); } catch {} res.writeHead(200, { "content-type": "application/json" }); res.end('{"id":"x"}'); });
}).listen(MOCK, "127.0.0.1");

function startWorker(vars) {
  const args = ["wrangler", "dev", "--local", "--var", "AI_SCREEN:off", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", `/tmp/asc-mail-${Date.now()}`];
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);
  const p = spawn("npx", args, { stdio: ["ignore", "pipe", "pipe"], detached: true });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("worker did not start")), 60000);
    const on = (b) => { if (/Ready on/.test(String(b))) { clearTimeout(t); resolve(p); } };
    p.stdout.on("data", on); p.stderr.on("data", on);
  });
}
const j = async (path, o = {}) => {
  const r = await fetch(B + path, { method: o.method || "GET", headers: { "content-type": "application/json", ...(o.t ? { authorization: "Bearer " + o.t } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"} - ${m}`); if (!c) fails++; };
const find = (fn) => sent.find(fn);

async function scenario(vars, label, check) {
  sent.length = 0;
  PORT += 1; B = `http://127.0.0.1:${PORT}`;
  const w = await startWorker({ RESEND_API_KEY: "re_test", RESEND_API_URL: `http://127.0.0.1:${MOCK}/emails`, ...vars });
  try {
    const code = "M" + Math.random().toString(36).slice(2, 7).toUpperCase();
    const c = await j("/api/create", { method: "POST", body: { name: "Red Dot Test", director: "Dir", code } });
    const show = c.data.code;
    const a = await j(`/api/show/${show}/join`, { method: "POST", body: { name: "Maya Lin", booth: "B12" } });
    await j(`/api/show/${show}/me`, { method: "POST", t: a.data.token, body: { name: "Maya Lin", booth: "B12", email: "maya@example.com", phone: "3055550111" } });
    const info = await j(`/api/show/${show}/info`);
    const s = await j(`/api/show/${show}/buyer/start`, { method: "POST", body: { id: "s1" + code, artist: a.data.me.id, body: "Is the blue vase available?", name: "Pat", phone: "(305) 555-0100", email: "pat@example.com" } });
    await wait(600);
    const afterStart = sent.slice();
    await j(`/api/show/${show}/send`, { method: "POST", t: a.data.token, body: { id: "r1" + code, channel: "buy:" + s.data.buyer.id, body: "Yes it is!" } });
    await wait(600);
    const afterReply = sent.slice();
    await j(`/api/show/${show}/buyer/move`, { method: "POST", t: s.data.token, body: { id: "mv" + code, to: "text", all: true } });
    await wait(600);
    // Favorites recap: a visitor hearts a piece and asks for the recap; the director presses send.
    const img = (await (await fetch(`${B}/api/show/${show}/upload`, { method: "POST", headers: { "content-type": "image/jpeg", authorization: "Bearer " + a.data.token }, body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) })).json()).id;
    await j(`/api/show/${show}/gallery`, { method: "POST", t: a.data.token, body: { pieces: [{ id: "pvase00001", img, title: "Tall blue vase", price: "$1,800" }] } });
    const v = (await j(`/api/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
    await j(`/api/show/${show}/visitor/fav`, { method: "POST", t: v.token, body: { type: "piece", artist: a.data.me.id, piece: "pvase00001" } });
    await j(`/api/show/${show}/visitor/me`, { method: "POST", t: v.token, body: { email: "visitor@example.com", recap: true } });
    const before = sent.length;
    const recap1 = await j(`/api/show/${show}/recap/send`, { method: "POST", t: c.data.token });
    const recap2 = await j(`/api/show/${show}/recap/send`, { method: "POST", t: c.data.token });
    const recapMail = sent.slice(before);
    // Follow: a visitor follows Maya with just an email, then taps Follow again. One welcome email at most.
    const fv = (await j(`/api/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
    const beforeFollow = sent.length;
    const follow1 = await j(`/api/show/${show}/visitor/follow`, { method: "POST", t: fv.token, body: { artist: a.data.me.id, email: "fan@example.com", name: "Fan" } });
    await j(`/api/show/${show}/visitor/follow`, { method: "POST", t: fv.token, body: { artist: a.data.me.id, on: false } });
    await j(`/api/show/${show}/visitor/follow`, { method: "POST", t: fv.token, body: { artist: a.data.me.id } });
    await wait(600);
    const followMail = sent.slice(beforeFollow);
    // Ask to hold: the artist (no app alerts) gets an email; the visitor gets the answer by email.
    const beforeHold = sent.length;
    const hv = (await j(`/api/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
    const hr = await j(`/api/show/${show}/visitor/hold`, { method: "POST", t: hv.token, body: { artist: a.data.me.id, piece: "pvase00001", name: "Kim", email: "kim@example.com", note: "Back at 3" } });
    await j(`/api/show/${show}/hold/decide`, { method: "POST", t: a.data.token, body: { id: hr.data.hold.id, do: "hold", hours: 24 } });
    await wait(600);
    const holdMail = sent.slice(beforeHold);
    // After the show: the last day was three days ago, so setting it schedules the follow-up right away.
    const beforeFu = sent.length;
    const ends = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
    const setEnds = await j(`/api/show/${show}/show`, { method: "POST", t: c.data.token, body: { ends, tz: "America/New_York", autoFollowup: true } });
    await wait(4000);
    const fuData = (await j(`/api/show/${show}/data`, { t: c.data.token })).data;
    const fuAgain = await j(`/api/show/${show}/followup/send`, { method: "POST", t: c.data.token });
    await wait(400);
    const fuMail = sent.slice(beforeFu);
    // Collector letter: one confirmed sign-up who follows Maya, one who never confirmed, Maya's news, then the director sends.
    const beforeLetter = sent.length;
    const lv = (await j(`/api/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
    await j(`/api/show/${show}/visitor/follow`, { method: "POST", t: lv.token, body: { artist: a.data.me.id, email: "collector@example.com", letter: true } });
    const qv = (await j(`/api/show/${show}/visitor/start`, { method: "POST", body: {} })).data;
    await j(`/api/show/${show}/visitor/fav`, { method: "POST", t: qv.token, body: { type: "piece", artist: a.data.me.id, piece: "pvase00001" } });
    await j(`/api/show/${show}/visitor/me`, { method: "POST", t: qv.token, body: { email: "quiet@example.com", letter: true } });
    await wait(500);
    const signupMail = sent.slice(beforeLetter);
    await j(`/api/show/${show}/visitor/confirm`, { method: "POST", t: lv.token });
    await j(`/api/show/${show}/news`, { method: "POST", t: a.data.token, body: { text: "A new cobalt series this winter.", pieces: ["pvase00001"] } });
    const beforeSend = sent.length;
    const letter1 = await j(`/api/show/${show}/letter/send`, { method: "POST", t: c.data.token, body: { note: "Hello from Miami!" } });
    const letter2 = await j(`/api/show/${show}/letter/send`, { method: "POST", t: c.data.token, body: {} });
    const letterMail = sent.slice(beforeSend);
    await check({ signupMail, letter1, letter2, letterMail, setEnds, fuData, fuAgain, fuMail,  info: info.data, afterStart, afterReply, all: sent.slice(), recap1, recap2, recapMail, follow1, followMail, holdMail });
  } finally {
    try { process.kill(-w.pid); } catch { w.kill(); }
    await wait(800);
  }
}

await scenario({ OWNER_EMAIL: "owner@example.com" }, "owner only", async ({ info, afterStart, afterReply, all }) => {
  ok(info.show.mail === false, "owner-only setup doesn't email buyers");
  ok(afterStart.length === 1 && afterStart[0].to[0] === "owner@example.com", "owner gets the first buyer message");
  ok(afterStart[0].from.includes("onboarding@resend.dev"), "owner mail uses the Resend test sender");
  ok(/Pat messaged Maya Lin/.test(afterStart[0].text) && /Is the blue vase/.test(afterStart[0].text), "owner mail names buyer, artist and message");
  ok(afterStart[0].reply_to === "pat@example.com", "replying to the owner mail goes to the buyer");
  ok(/sms:3055550100/.test(afterStart[0].html), "owner mail has a Text button with the buyer's number");
  ok(afterReply.length === 1, "artist reply sends no email in owner-only mode");
  const mv = all.find((m) => /wants a text/.test(m.subject));
  ok(!!mv && /asked Maya Lin \(Booth B12\) to text them at \(305\) 555-0100/.test(mv.text), "text-me request emails the owner");
  ok(!!mv && /Yes it is!/.test(mv.text), "text-me email carries the whole conversation");
  ok(all.every((m) => m.auth === "Bearer re_test"), "uses the API key");
});
await scenario({ OWNER_EMAIL: "owner@example.com" }, "recap off", async ({ recap1, recapMail, follow1, followMail, holdMail, fuData, fuMail, fuAgain }) => {
  ok(recap1.status === 409 && recapMail.length === 0, "with only the owner email set up, recap emails stay off and nothing is sent");
  ok(follow1.status === 200 && followMail.length === 0, "following works with email off, and no welcome email is sent");
  ok(holdMail.length === 0, "hold requests send no email without a verified sender");
  ok(fuMail.length === 0 && fuData.followup.sentAt === 0 && fuAgain.status === 409, "without a verified sender, the after-show emails aren't scheduled or sent");
});

await scenario({ MAIL_FROM: "Show Chat <chat@example.com>" }, "full", async ({ info, afterStart, afterReply, recap1, recap2, recapMail, follow1, followMail, holdMail, setEnds, fuData, fuMail, fuAgain, signupMail, letter1, letter2, letterMail }) => {
  ok(info.show.mail === true, "with a verified sender, the app knows email is on");
  const confirm = afterStart.find((m) => m.to[0] === "pat@example.com");
  ok(!!confirm && /\/b\/.+\?k=/.test(confirm.text), "buyer gets a confirmation with their private link");
  ok(!!confirm && confirm.reply_to === "maya@example.com", "buyer's email replies go to the artist");
  const alert = afterStart.find((m) => m.to[0] === "maya@example.com");
  ok(!!alert && alert.reply_to === "pat@example.com", "artist without app alerts gets the buyer message by email");
  const reply = afterReply.find((m) => m.to[0] === "pat@example.com" && /replied/.test(m.subject));
  ok(!!reply && /Yes it is!/.test(reply.text), "buyer gets the artist's reply by email");
  ok(afterReply.every((m) => m.from === "Show Chat <chat@example.com>"), "sends from the verified sender");
  const r = recapMail.find((m) => m.to[0] === "visitor@example.com");
  ok(recap1.status === 200 && recap1.data.sent === 1 && !!r && /Tall blue vase · \$1,800/.test(r.text) && /\/v\/.+\?k=.+#saved/.test(r.text), "with email set up, the director's send emails the visitor's favorites with prices and a link back");
  ok(recap2.data.sent === 0 && recapMail.filter((m) => m.to[0] === "visitor@example.com").length === 1, "each visitor gets the recap only once");
  const w = followMail.filter((m) => m.to[0] === "fan@example.com");
  ok(follow1.status === 200 && w.length === 1, "following an artist sends one welcome email, even after unfollowing and following again");
  ok(!!w[0] && /You're following Maya Lin/.test(w[0].subject) && /\/v\/.+\?k=.+&confirm=1/.test(w[0].text), "the welcome email has a confirm link that opens the visitor's favorites");
  ok(!!w[0] && /stop following any time/i.test(w[0].text) && /wasn't you/.test(w[0].text), "the welcome email says how to stop and what to do if it wasn't them");
  const ha = holdMail.find((m) => m.to[0] === "maya@example.com");
  ok(!!ha && /Hold request: Tall blue vase/.test(ha.subject) && /Kim asked you to hold/.test(ha.text) && /Back at 3/.test(ha.text), "an artist without app alerts gets the hold request by email, with the note");
  const hk = holdMail.find((m) => m.to[0] === "kim@example.com");
  const fw = signupMail.find((m) => m.to[0] === "collector@example.com");
  ok(!!fw && /collector letter/.test(fw.text) && /Confirming turns it on/.test(fw.text), "signing up from the Follow sheet: the one welcome email also confirms the letter");
  const qc = signupMail.find((m) => m.to[0] === "quiet@example.com");
  ok(!!qc && /Confirm your Red Dot Test collector letter/.test(qc.subject) && /never more than once every three months/.test(qc.text), "signing up from settings sends a confirm email that says how often");
  const lm = letterMail.filter((m) => m.to[0] === "collector@example.com");
  ok(letter1.status === 200 && letter1.data.sent === 1 && lm.length === 1, "the director's send reaches the confirmed collector");
  ok(!!lm[0] && /New work from Maya Lin/.test(lm[0].subject) && /Hello from Miami!/.test(lm[0].text) && /cobalt series/.test(lm[0].text), "with the director's note and Maya's news");
  ok(!!lm[0] && lm[0].headers && /^<https?:.+\/letter\/off\?v=.+>$/.test(lm[0].headers["List-Unsubscribe"]) && lm[0].headers["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click", "and the one-click unsubscribe headers mail apps show");
  ok(!letterMail.some((m) => m.to[0] === "quiet@example.com"), "someone who never confirmed gets nothing");
  ok(letter2.status === 409 && /next one can go out/.test(letter2.data.error), "a second letter is refused until three months have passed");
  ok(setEnds.data.show.ends && setEnds.data.show.autoFollowup === true, "the director sets the last day of the show");
  const list = fuMail.find((m) => m.to[0] === "maya@example.com" && /follow-up list/.test(m.subject));
  ok(!!list && fuData.followup.sentAt > 0, "the morning after the last day, the follow-up goes out by itself");
  ok(!!list && /Fan/.test(list.text) && /Follows you/.test(list.text) && /fan@example.com/.test(list.text), "Maya's list has her follower");
  ok(!!list && /Kim/.test(list.text) && /Asked to hold Tall blue vase/.test(list.text), "and the person who asked to hold the vase");
  ok(!!list && /Pat/.test(list.text) && /Messaged you from your QR card/.test(list.text) && /pat@example.com/.test(list.text), "and the buyer who messaged from her QR card");
  ok(!!list && !/visitor@example.com/.test(list.text), "visitors who only saved work, without saying yes to artists, aren't on it");
  ok(fuAgain.status === 200 && fuMail.filter((m) => /follow-up list/.test(m.subject)).length === 1, "pressing Send now afterwards doesn't send the artist list twice");
  ok(!!hk && /Maya Lin is holding Tall blue vase for you/.test(hk.subject) && hk.reply_to === "maya@example.com" && /\/v\/.+\?k=.+#saved/.test(hk.text), "the visitor gets the answer by email, can reply to the artist, and has a link back");
});

mock.close();
console.log(fails ? `\n${fails} email check(s) failed.` : "\nAll email checks passed.");
process.exit(fails ? 1 : 0);
