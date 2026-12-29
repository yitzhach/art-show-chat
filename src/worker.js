// Artist Show Chat: one Worker serves the app and the API.
// Each show lives in its own SQLite-backed Durable Object, so there is no database to set up.
import { DurableObject } from "cloudflare:workers";
import { generateVapidKeys, sendPush } from "./webpush.js";
import { escHtml, mailReady, ownerMailReady, renderMail, sendMail } from "./mail.js";
import { HELD, screenGuestComment, turnstileOn, verifyTurnstile } from "./guard.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const REACTIONS = ["heart", "up", "down", "haha", "bang", "q"];
const PIECE_RX = ["clap", "heart", "wow", "fire", "bravo", "spark"];
// Notes: how much one note holds, and how many each person can keep in one show.
const NOTE = { title: 120, body: 10000, item: 200, items: 100, photos: 6, label: 80, notes: 500, allPhotos: 200 };
const LIMITS = { comment: 500, bio: 300, group: 40, name: 60, booth: 12, medium: 80, body: 2000, phone: 30, email: 120, venue: 120, dates: 80 };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
const err = (message, status = 400) => json({ error: message }, status);

function randomString(n, alphabet = CODE_ALPHABET) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let s = "";
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
}
const newToken = () => randomString(32, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789");
const idAlphabet = "abcdefghijkmnpqrstuvwxyz23456789";
const newMemberId = () => "m" + randomString(8, idAlphabet);
const newBuyerId = () => "b" + randomString(10, idAlphabet);
const newVisitorId = () => "v" + randomString(10, idAlphabet);
// Booth numbers as people type them: "booth b-012", "B12" and "b 12" are all booth B12.
function normBooth(v) {
  return String(v == null ? "" : v).toUpperCase().replace(/^\s*BOOTH\s*/, "").replace(/[^A-Z0-9]/g, "").replace(/(^|[A-Z])0+(?=\d)/g, "$1").slice(0, 12);
}
const okEmailish = (s) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s);

// The moment it is h:00 on that calendar day in a time zone (days past the month's end roll over).
function zonedTime(y, m, d, h, tz) {
  const guess = Date.UTC(y, m - 1, d, h);
  const offset = (ts) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(ts).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ts;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** "" to clear, the link for an https URL, null for anything else. */
function cleanCircleUrl(v) {
  const s = String(v || "").trim().slice(0, 200);
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch { return null; }
}

// Accepts "@name", "name" or an instagram.com link and keeps just the handle.
function cleanInstagram(v) {
  let s = clean(v, 200);
  const m = s.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if (m) s = m[1];
  s = s.replace(/^@/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(s) ? s : "";
}
function clean(v, max) {
  if (v == null) return "";
  return String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
}
async function readJson(req) {
  try { return await req.json(); } catch { return {}; }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === "/api/manifest") return manifest(url);

    if (path === "/api/create" && req.method === "POST") {
      const body = await readJson(req);
      const wanted = clean(body.code, 10).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (body.code && (wanted.length < 4 || wanted.length > 10)) return err("Show codes are 4 to 10 letters or numbers.");
      for (let i = 0; i < 6; i++) {
        const code = wanted || randomString(6);
        const stub = env.SHOW.get(env.SHOW.idFromName(code));
        const r = await stub.fetch("https://show/init", {
          method: "POST",
          headers: { "content-type": "application/json", "x-code": code, "x-origin": url.origin },
          body: JSON.stringify(body),
        });
        if (r.status !== 409) return r;
        if (wanted) return err("That show code is taken. Try another one.", 409);
      }
      return err("Couldn't create the show. Try again.", 500);
    }

    const m = path.match(/^\/api\/show\/([A-Za-z0-9]{4,10})(\/[A-Za-z0-9/_-]*)$/);
    if (m) {
      const code = m[1].toUpperCase();
      const stub = env.SHOW.get(env.SHOW.idFromName(code));
      const inner = new URL("https://show" + m[2] + url.search);
      const headers = new Headers(req.headers);
      headers.set("x-code", code);
      headers.set("x-origin", url.origin);
      return stub.fetch(new Request(inner, { method: req.method, headers, body: req.body }));
    }

    if (path.startsWith("/api/")) return err("Not found", 404);
    return env.ASSETS.fetch(req);
  },
};

// The web app manifest is generated so that a phone's home-screen icon opens the right show, already signed in.
function manifest(url) {
  let start = url.searchParams.get("start") || "/";
  if (!start.startsWith("/") || start.startsWith("//")) start = "/";
  const name = clean(url.searchParams.get("name"), 40) || "Show Chat";
  return new Response(
    JSON.stringify({
      id: "/",
      name,
      short_name: "Show Chat",
      description: "Messages, group chats, artwork and show news for art fair artists, buyers and visitors.",
      start_url: start,
      scope: "/",
      display: "standalone",
      display_override: ["standalone", "minimal-ui"],
      orientation: "portrait",
      background_color: "#0d6b63",
      theme_color: "#0d6b63",
      categories: ["social", "lifestyle", "shopping"],
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    }),
    { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } }
  );
}

export class ShowRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, name TEXT, booth TEXT, medium TEXT,
        role TEXT, created INTEGER, seen_seq INTEGER DEFAULT 0, last_active INTEGER DEFAULT 0, removed INTEGER DEFAULT 0,
        instagram TEXT DEFAULT '');
      CREATE TABLE IF NOT EXISTS buyers (
        id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, name TEXT, phone TEXT, email TEXT,
        artist_id TEXT, created INTEGER, last_active INTEGER DEFAULT 0, link_key TEXT);
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, channel TEXT, sender TEXT,
        kind TEXT, body TEXT, meta TEXT, ts INTEGER);
      CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel, seq);
      CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, principal TEXT, data TEXT, created INTEGER);
      CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, owner TEXT, type TEXT, size INTEGER, data BLOB, created INTEGER);
      CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT, creator TEXT, created INTEGER);
      CREATE TABLE IF NOT EXISTS group_members (group_id TEXT, member_id TEXT, added INTEGER, PRIMARY KEY (group_id, member_id));
      CREATE INDEX IF NOT EXISTS group_members_member ON group_members(member_id);
      CREATE TABLE IF NOT EXISTS reactions (seq INTEGER, who TEXT, emoji TEXT, channel TEXT, rseq INTEGER, PRIMARY KEY (seq, who));
      CREATE INDEX IF NOT EXISTS reactions_rseq ON reactions(rseq);
      CREATE TABLE IF NOT EXISTS visitors (
        id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, link_key TEXT, name TEXT DEFAULT '', email TEXT DEFAULT '', phone TEXT DEFAULT '',
        recap INTEGER DEFAULT 0, share_show INTEGER DEFAULT 0, share_artists INTEGER DEFAULT 0, via TEXT DEFAULT '',
        created INTEGER, last_active INTEGER DEFAULT 0, recap_sent INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS favs (
        visitor TEXT, k TEXT, type TEXT, booth TEXT DEFAULT '', artist TEXT DEFAULT '', piece TEXT DEFAULT '', img TEXT DEFAULT '',
        note TEXT DEFAULT '', created INTEGER, PRIMARY KEY (visitor, k));
      CREATE INDEX IF NOT EXISTS favs_booth ON favs(booth);
      CREATE INDEX IF NOT EXISTS favs_artist ON favs(artist);
      CREATE TABLE IF NOT EXISTS visits (visitor TEXT, booth TEXT, artist TEXT DEFAULT '', via TEXT DEFAULT '', ts INTEGER);
      CREATE INDEX IF NOT EXISTS visits_vb ON visits(visitor, booth, ts);
      CREATE INDEX IF NOT EXISTS visits_ts ON visits(ts);
      CREATE TABLE IF NOT EXISTS sales (
        id TEXT PRIMARY KEY, artist TEXT, piece TEXT DEFAULT '', title TEXT DEFAULT '', amount INTEGER DEFAULT 0, currency TEXT DEFAULT 'USD',
        buyer TEXT DEFAULT '', visitor TEXT DEFAULT '', source TEXT DEFAULT '', commission_rate REAL DEFAULT 0, status TEXT DEFAULT 'recorded',
        note TEXT DEFAULT '', created INTEGER, updated INTEGER);
      CREATE INDEX IF NOT EXISTS sales_artist ON sales(artist, created);
      CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY, artist TEXT, piece TEXT, author TEXT, name TEXT DEFAULT '', body TEXT, ts INTEGER, removed INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS comments_piece ON comments(artist, piece, ts);
      CREATE TABLE IF NOT EXISTS piece_rx (artist TEXT, piece TEXT, who TEXT, emoji TEXT, ts INTEGER, PRIMARY KEY (artist, piece, who));
      CREATE TABLE IF NOT EXISTS follows (visitor TEXT, artist TEXT, created INTEGER, PRIMARY KEY (visitor, artist));
      CREATE INDEX IF NOT EXISTS follows_artist ON follows(artist);
      CREATE TABLE IF NOT EXISTS holds (
        id TEXT PRIMARY KEY, artist TEXT, piece TEXT, title TEXT DEFAULT '', visitor TEXT, name TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '',
        note TEXT DEFAULT '', status TEXT DEFAULT 'asked', until INTEGER DEFAULT 0, reminded INTEGER DEFAULT 0, created INTEGER, updated INTEGER);
      CREATE INDEX IF NOT EXISTS holds_artist ON holds(artist, created);
      CREATE INDEX IF NOT EXISTS holds_visitor ON holds(visitor);
      CREATE TABLE IF NOT EXISTS notes (
        member TEXT, id TEXT, title TEXT DEFAULT '', body TEXT DEFAULT '', items TEXT DEFAULT '[]', photos TEXT DEFAULT '[]',
        pin_kind TEXT DEFAULT '', pin_id TEXT DEFAULT '', pin_label TEXT DEFAULT '', rev INTEGER DEFAULT 1, edit TEXT DEFAULT '',
        created INTEGER, updated INTEGER, deleted INTEGER DEFAULT 0, PRIMARY KEY (member, id));
      CREATE TABLE IF NOT EXISTS note_photos (owner TEXT, id TEXT, type TEXT, size INTEGER, data BLOB, created INTEGER, PRIMARY KEY (owner, id));
    `);
    // Columns added after the first release.
    for (const sql of [
      "ALTER TABLE members ADD COLUMN phone TEXT DEFAULT ''",
      "ALTER TABLE members ADD COLUMN email TEXT DEFAULT ''",
      "ALTER TABLE buyers ADD COLUMN moved TEXT DEFAULT ''",
      "ALTER TABLE members ADD COLUMN photo TEXT DEFAULT ''",
      "ALTER TABLE members ADD COLUMN bio TEXT DEFAULT ''",
      "ALTER TABLE members ADD COLUMN circle_url TEXT DEFAULT ''",
      "ALTER TABLE members ADD COLUMN ping_hash TEXT DEFAULT ''",
      "ALTER TABLE members ADD COLUMN private INTEGER DEFAULT 0",
      "ALTER TABLE members ADD COLUMN private_stats INTEGER DEFAULT 0",
      "ALTER TABLE members ADD COLUMN share_stats INTEGER DEFAULT 0",
      "ALTER TABLE members ADD COLUMN share_sales INTEGER DEFAULT 0",
      // Why a guest comment was held for review (comments.removed = 2 while it waits).
      "ALTER TABLE comments ADD COLUMN flag TEXT DEFAULT ''",
      // A visitor who opened the link in their welcome email (confirmed), and when that email went out.
      "ALTER TABLE visitors ADD COLUMN confirmed INTEGER DEFAULT 0",
      "ALTER TABLE visitors ADD COLUMN welcome_sent INTEGER DEFAULT 0",
      // The collector letter: a clear yes (when and where they said it), and when the last one went out.
      "ALTER TABLE visitors ADD COLUMN letter INTEGER DEFAULT 0",
      "ALTER TABLE visitors ADD COLUMN letter_at INTEGER DEFAULT 0",
      "ALTER TABLE visitors ADD COLUMN letter_how TEXT DEFAULT ''",
      "ALTER TABLE visitors ADD COLUMN letter_last INTEGER DEFAULT 0",
    ]) { try { this.sql.exec(sql); } catch {} }
    try {
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    } catch {}
    this.buyerStarts = [];
    this.visitorStarts = [];
    this.sendTimes = new Map();
  }
  // Each person can send up to 40 messages a minute; a stuck phone resending in a loop can't swamp the show.
  floodCheck(id) {
    const now = Date.now();
    const list = (this.sendTimes.get(id) || []).filter((t) => now - t < 60000);
    if (list.length >= 40) { this.sendTimes.set(id, list); return true; }
    list.push(now);
    this.sendTimes.set(id, list);
    if (this.sendTimes.size > 2000) this.sendTimes.clear();
    return false;
  }

  // ---------- small helpers ----------
  kvGet(k) {
    const r = this.sql.exec("SELECT v FROM kv WHERE k = ?", k).toArray()[0];
    return r ? JSON.parse(r.v) : null;
  }
  kvSet(k, v) {
    this.sql.exec("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
  }
  show() {
    return this.kvGet("show");
  }
  member(id) {
    return this.sql.exec("SELECT * FROM members WHERE id = ? AND removed = 0", id).toArray()[0] || null;
  }
  buyer(id) {
    return this.sql.exec("SELECT * FROM buyers WHERE id = ?", id).toArray()[0] || null;
  }
  // viewer: the member asking. A private profile shows other artists only the name and photo
  // (the director still sees everything, to run the show). No viewer means the buyer's QR page.
  publicMember(m, viewer) {
    const priv = !!m.private;
    if (priv && viewer && viewer.id !== m.id && viewer.role !== "director") {
      return { id: m.id, name: m.name, photo: m.photo || "", role: m.role, private: true, booth: "", medium: "", instagram: "", phone: "", email: "", bio: "", active: 0 };
    }
    return { id: m.id, name: m.name, booth: m.booth || "", medium: m.medium || "", instagram: m.instagram || "", phone: m.phone || "", email: m.email || "", photo: m.photo || "", bio: m.bio || "", circleUrl: m.circle_url || "", private: priv, role: m.role, active: m.last_active || 0, privateStats: !!m.private_stats, shareStats: !!m.share_stats, shareSales: !!m.share_sales };
  }
  publicBuyer(b, withKey = false) {
    const out = { id: b.id, name: b.name || "", phone: b.phone || "", email: b.email || "", moved: b.moved || "", created: b.created, active: b.last_active || 0 };
    // The artist's app gets the buyer's private link key so a text or email reply can take the buyer back to the chat.
    if (withKey) out.key = b.link_key || "";
    return out;
  }
  // ---------- booth photos and pieces: each artist's little catalog for the QR page ----------
  gallery(memberId) {
    const g = this.kvGet("gal:" + memberId) || {};
    return { booth: Array.isArray(g.booth) ? g.booth : [], pieces: Array.isArray(g.pieces) ? g.pieces : [], updated: g.updated || 0 };
  }
  galleryPiece(memberId, pieceId) {
    if (typeof pieceId !== "string" || !pieceId) return null;
    return this.gallery(memberId).pieces.find((x) => x.id === pieceId) || null;
  }
  // What visitors see: the gallery, with "on hold" on pieces the artist is holding for someone.
  publicGallery(memberId) {
    const g = this.gallery(memberId);
    const held = this.heldPieces(memberId);
    if (held.size) g.pieces = g.pieces.map((pc) => (held.has(pc.id) && !pc.sold ? { ...pc, held: held.get(pc.id) } : pc));
    return g;
  }
  heldPieces(memberId) {
    return new Map(this.sql.exec("SELECT piece, MAX(until) AS u FROM holds WHERE artist = ? AND status = 'held' AND until > ? GROUP BY piece", memberId, Date.now()).toArray().map((r) => [r.piece, r.u]));
  }
  pieceMeta(memberId, body) {
    const pc = this.galleryPiece(memberId, body.pieceId);
    if (pc) return { piece: pc.title || "this piece", pieceId: pc.id, pimg: pc.thumb || pc.img };
    return body.piece ? { piece: clean(body.piece, 80) } : null;
  }
  saveGallery(me, body) {
    const ownImg = (id) => typeof id === "string" && /^[A-Za-z0-9]{16,40}$/.test(id) && this.sql.exec("SELECT COUNT(*) AS n FROM images WHERE id = ? AND owner = ?", id, me.id).one().n > 0;
    const shot = (x) => (x && ownImg(x.img) ? { img: x.img, thumb: ownImg(x.thumb) ? x.thumb : x.img } : null);
    const booth = (Array.isArray(body.booth) ? body.booth : []).slice(0, 8).map(shot).filter(Boolean);
    const seen = new Set();
    const pieces = (Array.isArray(body.pieces) ? body.pieces : []).slice(0, 40).map((x) => {
      const base = shot(x);
      if (!base) return null;
      let id = typeof x.id === "string" && /^p[a-z0-9]{4,16}$/.test(x.id) ? x.id : "p" + newToken().slice(0, 10).toLowerCase();
      if (seen.has(id)) id = "p" + newToken().slice(0, 10).toLowerCase();
      seen.add(id);
      return { id, ...base, title: clean(x.title, 60), price: clean(x.price, 30), note: clean(x.note, 120), sold: !!x.sold };
    }).filter(Boolean);
    const g = { booth, pieces, updated: Date.now() };
    this.kvSet("gal:" + me.id, g);
    // Buyers who have this artist's page open see the new photos right away.
    const ids = new Set(this.sql.exec("SELECT id FROM buyers WHERE artist_id = ?", me.id).toArray().map((r) => r.id));
    const payload = JSON.stringify({ t: "gallery", g });
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() || {};
      if (ids.has(att.p)) try { ws.send(payload); } catch {}
    }
    return json({ gallery: g });
  }

  // ---------- visitors: walk the show, heart pieces, get a recap later (no account, a private key in their browser) ----------
  artistsByBooth() {
    const out = new Map();
    for (const m of this.sql.exec("SELECT * FROM members WHERE removed = 0 AND role = 'artist' ORDER BY created").toArray()) {
      const n = normBooth(m.booth);
      if (n && !out.has(n)) out.set(n, m);
    }
    return out;
  }
  coverOf(memberId) {
    const g = this.gallery(memberId);
    const x = g.booth[0] || g.pieces[0];
    return x ? x.thumb || x.img : "";
  }
  visitInfo(show) {
    const booths = [...this.artistsByBooth().entries()]
      .map(([n, m]) => ({ id: m.id, name: m.name, booth: m.booth, n, medium: m.medium || "", cover: this.coverOf(m.id) }))
      .sort((a, b) => a.n.localeCompare(b.n, "en", { numeric: true }));
    const news = this.sql.exec("SELECT * FROM messages WHERE channel = 'ann' ORDER BY seq DESC LIMIT 40").toArray().map((r) => this.rowToMsg(r))
      .filter((m) => m.meta && m.meta.visitors).slice(0, 10).map((m) => ({ seq: m.seq, body: m.body, ts: m.ts, urgent: !!m.meta.urgent }));
    return json({ show: this.showInfo(show), booths, news });
  }
  visitBooth(raw) {
    const n = normBooth(raw);
    if (!n) return err("Type a booth number.");
    const a = this.artistsByBooth().get(n);
    return json({ booth: n, artist: a ? this.publicMember(a) : null, gallery: a ? this.publicGallery(a.id) : null });
  }
  // The "people saved your booth" nudge an artist sees when they join with an unclaimed booth number.
  visitClaim(raw) {
    const n = normBooth(raw);
    if (!n) return json({ booth: "", claimed: false, savers: 0 });
    const claimed = this.artistsByBooth().has(n);
    const savers = this.sql.exec("SELECT COUNT(DISTINCT visitor) AS n FROM favs WHERE booth = ?", n).one().n;
    return json({ booth: n, claimed, savers });
  }
  async visitorStart(body) {
    const now = Date.now();
    this.visitorStarts = this.visitorStarts.filter((t) => now - t < 60000);
    if (this.visitorStarts.length > 400) return err("Lots of people are arriving right now. Try again in a minute.", 429);
    this.visitorStarts.push(now);
    const total = this.sql.exec("SELECT COUNT(*) AS n FROM visitors").one().n;
    if (total > 30000) return err("This show can't take more visitors in the app.", 403);
    const id = newVisitorId(), token = newToken();
    const via = ["show", "artist", "link"].includes(body.via) ? body.via : "show";
    this.sql.exec("INSERT INTO visitors (id, token_hash, link_key, via, created, last_active) VALUES (?, ?, ?, ?, ?, ?)", id, await sha256(token), token, via, now, now);
    return json({ token, visitor: this.publicVisitor(this.visitorRow(id)) });
  }
  visitorRow(id) {
    return this.sql.exec("SELECT * FROM visitors WHERE id = ?", id).toArray()[0] || null;
  }
  publicVisitor(v) {
    return { id: v.id, name: v.name || "", email: v.email || "", phone: v.phone || "", recap: !!v.recap, shareShow: !!v.share_show, shareArtists: !!v.share_artists, recapSent: v.recap_sent || 0, confirmed: !!v.confirmed, letter: !!v.letter, follows: this.followsOf(v.id) };
  }
  // The artists a visitor follows, with what the visitor app needs to show them.
  followsOf(visitorId) {
    return this.sql.exec("SELECT m.id, m.name, m.booth FROM follows f JOIN members m ON m.id = f.artist WHERE f.visitor = ? AND m.removed = 0 ORDER BY f.created", visitorId).toArray()
      .map((m) => ({ id: m.id, name: m.name, booth: m.booth || "" }));
  }
  // Follow an artist with just an email. The artist sees the email and can send news of new work; the visitor can stop any time.
  async visitorFollow(v, body, show) {
    const a = typeof body.artist === "string" && body.artist ? this.member(body.artist) : null;
    if (!a || a.role !== "artist") return err("That artist isn't in the show chat any more.", 404);
    if (body.on === false) {
      this.sql.exec("DELETE FROM follows WHERE visitor = ? AND artist = ?", v.id, a.id);
      return json({ visitor: this.publicVisitor(this.visitorRow(v.id)) });
    }
    let email = v.email || "", name = v.name || "";
    if (body.email !== undefined && clean(body.email, LIMITS.email)) {
      email = clean(body.email, LIMITS.email);
      if (!okEmailish(email)) return err("That email doesn't look right.");
    }
    if (!email) return err("Add your email to follow.");
    if (body.name !== undefined && clean(body.name, LIMITS.name)) name = clean(body.name, LIMITS.name);
    if (this.sql.exec("SELECT COUNT(*) AS n FROM follows WHERE visitor = ?", v.id).one().n >= 200) return err("You follow 200 artists already.", 403);
    const changed = email !== v.email;
    // A new address has to be confirmed again.
    this.sql.exec("UPDATE visitors SET email = ?, name = ?, confirmed = ?, welcome_sent = ?, last_active = ? WHERE id = ?",
      email, name, changed ? 0 : v.confirmed, changed ? 0 : v.welcome_sent, Date.now(), v.id);
    const fresh = this.sql.exec("SELECT COUNT(*) AS n FROM follows WHERE visitor = ? AND artist = ?", v.id, a.id).one().n === 0;
    if (fresh) {
      this.sql.exec("INSERT INTO follows (visitor, artist, created) VALUES (?, ?, ?)", v.id, a.id, Date.now());
      const who = name || "A visitor";
      this.ctx.waitUntil(this.pushTo([a.id], () => ({ title: "New follower", body: `${who} is following your work from ${show.name}`, url: `/s/${this.code}#insights`, tag: "follow" })));
      for (const ws of this.ctx.getWebSockets(a.id)) try { ws.send(JSON.stringify({ t: "insights" })); } catch {}
      this.liveNudge();
    }
    // The welcome email below confirms the letter too, so no separate email here.
    if (body.letter) this.setLetter(this.visitorRow(v.id), true, "follow", show, fresh);
    const row = this.visitorRow(v.id);
    if (fresh && mailReady(this.env) && !row.welcome_sent && !row.confirmed) {
      this.sql.exec("UPDATE visitors SET welcome_sent = ? WHERE id = ?", Date.now(), v.id);
      this.ctx.waitUntil(this.mailWelcome(row, a, show));
    }
    return json({ visitor: this.publicVisitor(this.visitorRow(v.id)) });
  }
  // One short email the first time someone follows: confirms the address and opens their saves on any device.
  async mailWelcome(v, a, show) {
    const link = `${this.origin}/v/${this.code}?k=${v.link_key}&confirm=1#me`;
    const m = renderMail({
      intro: `You're following ${a.name} from ${show.name}. Tap below to confirm it's you. The same link opens your favorites on any phone or computer.`,
      cta: "Confirm and see my favorites",
      ctaUrl: link,
      footer: [
        `${a.name} can see your email and may send you news of new work. You can stop following any time from the same link.`,
        ...(v.letter ? [`You also asked for the ${show.name} collector letter: a short note a few times a year. Confirming turns it on.`] : []),
        "If this wasn't you, ignore this email and nothing more is sent.",
      ],
    });
    return sendMail(this.env, { to: v.email, subject: `You're following ${a.name}`, ...m, tag: "follow" });
  }
  // ---------- ask to hold: a visitor asks, the artist holds it for a day or two, or says no. No money moves. ----------
  publicHold(h, forArtist = false) {
    const out = { id: h.id, artist: h.artist, piece: h.piece, title: h.title, status: h.status, until: h.until, note: h.note, created: h.created, updated: h.updated };
    if (forArtist) Object.assign(out, { name: h.name, phone: h.phone, email: h.email });
    return out;
  }
  visitorHolds(visitorId) {
    return this.sql.exec("SELECT * FROM holds WHERE visitor = ? ORDER BY created DESC LIMIT 50", visitorId).toArray().map((h) => this.publicHold(this.liveHold(h)));
  }
  // A hold past its time reads as lapsed even before the alarm tidies it up.
  liveHold(h) {
    return h.status === "held" && h.until <= Date.now() ? { ...h, status: "lapsed" } : h;
  }
  async holdAsk(v, body, show) {
    const a = typeof body.artist === "string" && body.artist ? this.member(body.artist) : null;
    if (!a || a.role !== "artist") return err("That artist isn't in the show chat any more.", 404);
    const pc = this.galleryPiece(a.id, body.piece);
    if (!pc) return err("That piece isn't on the artist's page any more.", 404);
    if (pc.sold) return err("That piece has sold.", 409);
    const name = clean(body.name, LIMITS.name) || v.name || "";
    const phone = clean(body.phone, LIMITS.phone) || v.phone || "";
    let email = clean(body.email, LIMITS.email) || v.email || "";
    if (email && !okEmailish(email)) return err("That email doesn't look right.");
    if (!name) return err("Add your name so the artist knows who's asking.");
    if (!phone && !email) return err("Add a phone or email so the artist can reach you.");
    const now = Date.now();
    const open = this.sql.exec("SELECT * FROM holds WHERE visitor = ? AND artist = ? AND piece = ? AND (status = 'asked' OR (status = 'held' AND until > ?))", v.id, a.id, pc.id, now).toArray()[0];
    if (open) return json({ hold: this.publicHold(open), again: true });
    if (this.sql.exec("SELECT COUNT(*) AS n FROM holds WHERE visitor = ? AND created > ?", v.id, now - 24 * 3600e3).one().n >= 10) return err("You've asked for 10 holds today. Message the artists directly for more.", 429);
    const id = "h" + newToken().slice(0, 12).toLowerCase();
    const note = clean(body.note, 160);
    this.sql.exec("INSERT INTO holds (id, artist, piece, title, visitor, name, phone, email, note, status, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'asked', ?, ?)",
      id, a.id, pc.id, pc.title || "Untitled", v.id, name, phone, email, note, now, now);
    // Keep what they typed for next time, and save the piece to their favorites.
    this.sql.exec("UPDATE visitors SET name = ?, phone = ?, email = ?, last_active = ? WHERE id = ?", name, phone, email, now, v.id);
    if (email !== (v.email || "")) this.sql.exec("UPDATE visitors SET confirmed = 0, welcome_sent = 0 WHERE id = ?", v.id);
    this.sql.exec(`INSERT INTO favs (visitor, k, type, booth, artist, piece, created) VALUES (?, ?, 'piece', ?, ?, ?, ?) ON CONFLICT(visitor, k) DO NOTHING`,
      v.id, `p:${a.id}:${pc.id}`, normBooth(a.booth), a.id, pc.id, now);
    const title = pc.title || "a piece";
    this.ctx.waitUntil(this.pushTo([a.id], () => ({ title: `Hold request: ${title}`, body: `${name} asks you to hold it${note ? `: "${note}"` : "."} Tap to answer.`, url: `/s/${this.code}#holds`, tag: "hold-" + id, urgent: true })));
    if (!this.hasPush(a.id) && mailReady(this.env) && okEmailish(a.email || "")) {
      const m = renderMail({
        intro: `${name} asked you to hold ${title} at ${show.name}.${note ? ` They said: "${note}"` : ""}`,
        cta: "Answer in Show Chat", ctaUrl: `${this.origin}/s/${this.code}#holds`,
        footer: ["You're getting this by email because notifications aren't on for Show Chat on your phone."],
      });
      this.ctx.waitUntil(sendMail(this.env, { to: a.email, subject: `Hold request: ${title}`, ...m, tag: "hold" }));
    }
    for (const ws of this.ctx.getWebSockets(a.id)) try { ws.send(JSON.stringify({ t: "insights" })); } catch {}
    this.liveNudge();
    return json({ hold: this.publicHold(this.sql.exec("SELECT * FROM holds WHERE id = ?", id).one()) });
  }
  // The artist answers: hold for 24 or 48 hours, decline, release a hold, or mark the piece sold.
  async holdDecide(me, body, show) {
    const h = this.sql.exec("SELECT * FROM holds WHERE id = ? AND artist = ?", String(body.id || ""), me.id).toArray()[0];
    if (!h) return err("That hold request isn't there any more.", 404);
    const now = Date.now();
    const act = String(body.do || "");
    let status, until = h.until;
    if (act === "hold") {
      const hours = [24, 48, 72].includes(Number(body.hours)) ? Number(body.hours) : 24;
      status = "held"; until = now + hours * 3600e3;
    } else if (act === "decline") status = "declined";
    else if (act === "release") status = "released";
    else if (act === "sold") status = "sold";
    else return err("Pick hold, decline, release or sold.");
    this.sql.exec("UPDATE holds SET status = ?, until = ?, reminded = 0, updated = ? WHERE id = ?", status, until, now, h.id);
    if (status === "sold") {
      const g = this.gallery(me.id);
      if (g.pieces.some((x) => x.id === h.piece && !x.sold)) { for (const x of g.pieces) if (x.id === h.piece) x.sold = true; this.saveGallery(me, g); }
    }
    // Tell the visitor, on their phone if they turned on notifications, and by email when email is set up.
    const when = new Date(until).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: show.tz || "America/New_York" });
    const msg = {
      held: [`${me.name} is holding ${h.title} for you`, `Until ${when}. Message ${me.name.split(/\s+/)[0]} to arrange the rest.`],
      declined: [`${me.name} can't hold ${h.title}`, "You can still message them about it."],
      released: [`${me.name} released the hold on ${h.title}`, "Message them if you're still interested."],
      sold: [`${h.title} is marked sold`, `Thank you from ${me.name}.`],
    }[status];
    const url = `/v/${this.code}#saved`;
    this.ctx.waitUntil(this.pushTo([h.visitor], () => ({ title: msg[0], body: msg[1], url, tag: "hold-" + h.id })));
    const v = this.visitorRow(h.visitor);
    if (v && mailReady(this.env) && okEmailish(h.email || "")) {
      const m = renderMail({ intro: `${msg[0]}. ${msg[1]}`, cta: "Open your favorites", ctaUrl: `${this.origin}/v/${this.code}?k=${v.link_key}#saved`, footer: [`You asked ${me.name} to hold this at ${show.name}.`] });
      this.ctx.waitUntil(sendMail(this.env, { to: h.email, subject: msg[0], ...m, replyTo: me.email, tag: "hold" }));
    }
    await this.scheduleAlarm();
    return json({ hold: this.publicHold(this.sql.exec("SELECT * FROM holds WHERE id = ?", h.id).one(), true) });
  }
  holdsFor(memberId) {
    return this.sql.exec("SELECT * FROM holds WHERE artist = ? ORDER BY created DESC LIMIT 200", memberId).toArray().map((h) => this.publicHold(this.liveHold(h), true));
  }
  // One alarm per show for timed work: a reminder two hours before a hold ends, and tidying holds that ended.
  async scheduleAlarm() {
    const now = Date.now();
    const times = [this.sql.exec("SELECT MIN(CASE WHEN reminded = 0 AND until - 7200000 > ? THEN until - 7200000 ELSE until END) AS t FROM holds WHERE status = 'held'", now).one().t];
    const show = this.show();
    const fu = show && this.followupDue(show);
    if (fu) times.push(fu);
    const next = Math.min(...times.filter(Boolean));
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(Math.max(next, now + 1000));
  }
  async alarm() {
    const where = this.kvGet("where") || {};
    this.code = this.code || where.code; this.origin = this.origin || where.origin || "";
    if (!this.code) return;
    const now = Date.now();
    for (const h of this.sql.exec("SELECT * FROM holds WHERE status = 'held' AND reminded = 0 AND until > ? AND until - 7200000 <= ?", now, now).toArray()) {
      this.sql.exec("UPDATE holds SET reminded = 1 WHERE id = ?", h.id);
      await this.pushTo([h.artist], () => ({ title: `Your hold on ${h.title} ends soon`, body: `${h.name}'s hold ends in under 2 hours. Tap to extend, release or mark it sold.`, url: `/s/${this.code}#holds`, tag: "hold-" + h.id }));
    }
    const show = this.show();
    const fu = show && this.followupDue(show);
    if (fu && fu <= now) { try { await this.runFollowup(show); } catch (e) { console.error("followup", e && e.stack ? e.stack : e); this.kvSet("followup", { ...(this.kvGet("followup") || {}), tries: ((this.kvGet("followup") || {}).tries || 0) + 1 }); } }
    for (const h of this.sql.exec("SELECT * FROM holds WHERE status = 'held' AND until <= ?", now).toArray()) {
      this.sql.exec("UPDATE holds SET status = 'lapsed', updated = ? WHERE id = ?", now, h.id);
      await this.pushTo([h.artist], () => ({ title: `The hold on ${h.title} has ended`, body: `It shows as available again. ${h.name} can still message you.`, url: `/s/${this.code}#holds`, tag: "hold-" + h.id }));
    }
    await this.scheduleAlarm();
  }
  // ---------- after the show: each visitor's favorites, and each artist's list of interested people ----------
  // 9 AM on the day after the last day, in the show's time zone. 0 when there's nothing to schedule.
  followupAt(show) {
    if (!show.ends) return 0;
    const [y, m, d] = show.ends.split("-").map(Number);
    return zonedTime(y, m, d + 1, 9, show.tz || "America/New_York");
  }
  followupDue(show) {
    const st = this.kvGet("followup") || {};
    if (show.autoFollowup === false || st.sentAt || (st.tries || 0) >= 3 || !mailReady(this.env)) return 0;
    return this.followupAt(show);
  }
  followupState(show) {
    const st = this.kvGet("followup") || {};
    return { at: this.followupAt(show), auto: show.autoFollowup !== false, sentAt: st.sentAt || 0, recaps: st.recaps || 0, artists: st.artists || 0 };
  }
  async runFollowup(show) {
    let recaps = 0;
    for (let i = 0; i < 20; i++) {
      const r = await (await this.sendRecaps(show)).json();
      if (r.error) break;
      recaps += r.sent || 0;
      if (!r.left || !r.sent) break;
    }
    const artists = await this.mailArtistLists(show);
    const prev = this.kvGet("followup") || {};
    const st = { ...prev, sentAt: Date.now(), recaps: (prev.recaps || 0) + recaps, artists: (prev.artists || 0) + artists };
    this.kvSet("followup", st);
    return st;
  }
  // Everyone who said yes to an artist, people who asked to hold a piece, and buyers who messaged from the QR card.
  interestedIn(a) {
    const people = new Map();
    const add = (key, p, why) => {
      if (!p.email && !p.phone) return;
      const x = people.get(key) || { name: p.name || "", email: p.email || "", phone: p.phone || "", why: [] };
      if (!x.name && p.name) x.name = p.name;
      if (!x.email && p.email) x.email = p.email;
      if (!x.phone && p.phone) x.phone = p.phone;
      if (why && !x.why.includes(why)) x.why.push(why);
      people.set(key, x);
    };
    for (const l of this.artistLeads(a).leads) add(l.id, l, [l.follows ? "Follows you" : "", l.saved.length ? `Saved ${l.saved.slice(0, 3).join(", ")}` : ""].filter(Boolean).join(" · "));
    for (const h of this.sql.exec("SELECT * FROM holds WHERE artist = ? ORDER BY created", a.id).toArray()) add(h.visitor, h, `Asked to hold ${h.title}${h.status === "sold" ? " (sold)" : ""}`);
    for (const b of this.sql.exec("SELECT * FROM buyers WHERE artist_id = ? ORDER BY created", a.id).toArray()) add("b:" + b.id, b, "Messaged you from your QR card");
    return [...people.values()];
  }
  async mailArtistLists(show) {
    const done = new Set(this.kvGet("followupArtists") || []);
    let sent = 0;
    for (const a of this.sql.exec("SELECT * FROM members WHERE removed = 0 AND role = 'artist' ORDER BY created").toArray()) {
      if (done.has(a.id) || !okEmailish(a.email || "")) continue;
      const people = this.interestedIn(a);
      if (!people.length) continue;
      const m = renderMail({
        intro: `${show.name} is over. Here ${people.length === 1 ? "is the person" : `are the ${people.length} people`} who wanted to hear from you, while they still remember your booth.`,
        blocks: people.slice(0, 150).map((p) => ({ who: p.name || "A visitor", text: [p.why.join(" · "), [p.email, p.phone].filter(Boolean).join(" · ")].filter(Boolean).join("\n") })),
        cta: "Open your list in Show Chat",
        ctaUrl: `${this.origin}/s/${this.code}#insights`,
        footer: ["Only people who followed you, said yes to hearing from artists, asked to hold a piece, or messaged you are listed.", "A short, personal note works best: thank them, and mention the piece they liked."],
      });
      const r = await sendMail(this.env, { to: a.email, subject: `Your follow-up list from ${show.name}`, ...m, tag: "artist-list" });
      if (r.ok) { sent++; done.add(a.id); this.kvSet("followupArtists", [...done]); }
    }
    return sent;
  }
  async followupSend(show) {
    if (!mailReady(this.env)) return err("Follow-up emails are off until email is set up for Show Chat.", 409);
    const st = await this.runFollowup(show);
    return json({ followup: this.followupState(show), sent: st });
  }
  // ---------- the collector letter: a few times a year, new work from artists each person liked. Clear opt-in only. ----------
  // Turn the letter on or off for a visitor. On needs an email; it starts once the email is confirmed.
  setLetter(v, on, how, show, quiet = false) {
    if (!on) { this.sql.exec("UPDATE visitors SET letter = 0 WHERE id = ?", v.id); return null; }
    if (!v.email) return err("Add your email to get the letter.");
    if (!v.letter) this.sql.exec("UPDATE visitors SET letter = 1, letter_at = ?, letter_how = ? WHERE id = ?", Date.now(), how, v.id);
    const row = this.visitorRow(v.id);
    if (!quiet && !row.confirmed && mailReady(this.env) && !row.welcome_sent) {
      this.sql.exec("UPDATE visitors SET welcome_sent = ? WHERE id = ?", Date.now(), v.id);
      this.ctx.waitUntil(this.mailLetterConfirm(row, show));
    }
    return null;
  }
  async mailLetterConfirm(v, show) {
    const m = renderMail({
      intro: `Thanks for signing up for the ${show.name} collector letter: a short note a few times a year with new work from the artists you liked. Tap below to confirm it's you.`,
      cta: "Confirm my sign-up", ctaUrl: `${this.origin}/v/${this.code}?k=${v.link_key}&confirm=1#me`,
      footer: ["No ads, and never more than once every three months. Every letter has a one-click way to leave.", "If this wasn't you, ignore this email and nothing more is sent."],
    });
    return sendMail(this.env, { to: v.email, subject: `Confirm your ${show.name} collector letter`, ...m, tag: "letter-confirm" });
  }
  async letterKey() {
    let k = this.kvGet("letterKey");
    if (!k) { k = newToken() + newToken(); this.kvSet("letterKey", k); }
    return k;
  }
  async unsubSig(id) {
    return (await sha256((await this.letterKey()) + ":" + id)).slice(0, 24);
  }
  async unsubUrl(v) {
    return `${this.origin}/api/show/${this.code}/letter/off?v=${v.id}&s=${await this.unsubSig(v.id)}`;
  }
  // One click to leave. GET shows a button (so link scanners can't unsubscribe people); POST, from that button or the mail app's one-click, does it.
  async letterOff(url, method, show) {
    const id = String(url.searchParams.get("v") || ""), sig = String(url.searchParams.get("s") || "");
    const ok = /^v[a-z0-9]{6,20}$/.test(id) && sig === (await this.unsubSig(id)) && !!this.visitorRow(id);
    const page = (title, body) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)}</title><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:440px;margin:60px auto;padding:0 20px;color:#17201f;line-height:1.5"><h2>${escHtml(title)}</h2>${body}</body>`, { status: ok ? 200 : 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    if (!ok) return page("That link isn't valid", "<p>Nothing was changed.</p>");
    if (method === "POST") {
      this.sql.exec("UPDATE visitors SET letter = 0 WHERE id = ?", id);
      return page("You're off the list", `<p>You won't get the ${escHtml(show.name)} collector letter again. Your saved favorites are still there.</p>`);
    }
    return page(`Leave the ${show.name} collector letter?`, `<form method="post"><button style="font-size:17px;padding:12px 18px;border:0;border-radius:12px;background:#0d6b63;color:#fff">Yes, take me off the list</button></form>`);
  }
  // What an artist wants collectors to know: a short note, where they show next, and up to 3 of their pieces.
  newsOf(memberId) {
    const n = this.kvGet("news:" + memberId) || {};
    return { text: n.text || "", next: n.next || "", pieces: Array.isArray(n.pieces) ? n.pieces : [], updated: n.updated || 0 };
  }
  saveNews(me, body) {
    if (me.role !== "artist") return err("Only artists add news.", 403);
    const g = this.gallery(me.id);
    const pieces = (Array.isArray(body.pieces) ? body.pieces : []).filter((id) => g.pieces.some((x) => x.id === id)).slice(0, 3);
    const n = { text: clean(body.text, 600), next: clean(body.next, 160), pieces, updated: Date.now() };
    this.kvSet("news:" + me.id, n);
    return json({ news: n });
  }
  letterRecipients() {
    return this.sql.exec("SELECT * FROM visitors WHERE letter = 1 AND confirmed = 1 AND email != '' ORDER BY created").toArray();
  }
  letterState(show) {
    const st = this.kvGet("letter") || {};
    const withNews = this.sql.exec("SELECT * FROM members WHERE removed = 0 AND role = 'artist'").toArray().filter((m) => this.newsOf(m.id).text).length;
    const minDays = Number(this.env.LETTER_MIN_DAYS || 90);
    return {
      note: st.note || "", sentAt: st.sentAt || 0, lastSent: st.lastSent || 0, nextAllowed: st.sentAt ? st.sentAt + minDays * 864e5 : 0, minDays,
      subscribers: this.letterRecipients().length,
      waiting: this.sql.exec("SELECT COUNT(*) AS n FROM visitors WHERE letter = 1 AND confirmed = 0 AND email != ''").one().n,
      artists: this.sql.exec("SELECT COUNT(*) AS n FROM members WHERE removed = 0 AND role = 'artist'").one().n, withNews,
      mailOn: mailReady(this.env),
    };
  }
  letterSave(show, body) {
    const st = this.kvGet("letter") || {};
    if (body.note !== undefined) st.note = clean(body.note, 1200);
    this.kvSet("letter", st);
    return json({ letter: this.letterState(show) });
  }
  // The artists one person liked (followed first, then saved), who have news to share.
  letterFor(v) {
    const ids = [];
    for (const r of this.sql.exec("SELECT artist FROM follows WHERE visitor = ? ORDER BY created", v.id).toArray()) if (!ids.includes(r.artist)) ids.push(r.artist);
    for (const r of this.sql.exec("SELECT artist FROM favs WHERE visitor = ? AND artist != '' ORDER BY created", v.id).toArray()) if (!ids.includes(r.artist)) ids.push(r.artist);
    return ids.map((id) => this.member(id)).filter((a) => a && a.role === "artist" && this.newsOf(a.id).text).slice(0, 6);
  }
  async letterMail(v, artists, show, note) {
    const g = (a) => this.gallery(a.id);
    const blocks = [];
    for (const a of artists) {
      const n = this.newsOf(a.id);
      const pcs = n.pieces.map((id) => g(a).pieces.find((x) => x.id === id)).filter(Boolean);
      blocks.push({ who: `${a.name}${a.medium ? ` · ${a.medium}` : ""}`, text: [n.text, n.next ? `Next: ${n.next}` : ""].filter(Boolean).join("\n\n"), img: pcs[0] ? `${this.origin}/api/show/${this.code}/img/${pcs[0].thumb || pcs[0].img}` : "" });
    }
    const unsub = await this.unsubUrl(v);
    const names = artists.map((a) => a.name);
    const m = renderMail({
      intro: note || `A few times a year, a short note with new work from the artists you liked at ${show.name}.`,
      blocks,
      cta: artists.length === 1 ? `Write to ${artists[0].name.split(/\s+/)[0]}` : "See their work and write to them",
      ctaUrl: artists.length === 1 ? `${this.origin}/b/${this.code}/${artists[0].id}` : `${this.origin}/v/${this.code}?k=${v.link_key}#saved`,
      footer: [`You signed up for this at ${show.name} on ${new Date(v.letter_at || v.created).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}. No ads, never more than every three months.`, `Leave the list with one click: ${unsub}`],
    });
    return { subject: `New work from ${names.slice(0, 2).join(" and ")}${names.length > 2 ? " and more" : ""}`, ...m, unsub };
  }
  async letterPreview(show, body) {
    const st = this.kvGet("letter") || {};
    const note = body.note !== undefined ? clean(body.note, 1200) : st.note || "";
    const sample = this.letterRecipients().find((v) => this.letterFor(v).length);
    const artists = sample ? this.letterFor(sample) : this.sql.exec("SELECT * FROM members WHERE removed = 0 AND role = 'artist'").toArray().filter((a) => this.newsOf(a.id).text).slice(0, 3);
    if (!artists.length) return err("No artist has added news yet. Ask artists to fill in What's new under Buyers.", 409);
    const fake = sample || { id: "vpreview0", link_key: "preview", letter_at: Date.now(), created: Date.now() };
    const m = await this.letterMail(fake, artists, show, note);
    return json({ subject: m.subject, html: m.html, text: m.text });
  }
  async letterSend(show, body) {
    if (!mailReady(this.env)) return err("The letter is off until email is set up for Show Chat.", 409);
    const st = this.kvGet("letter") || {};
    if (body.note !== undefined) st.note = clean(body.note, 1200);
    const minDays = Number(this.env.LETTER_MIN_DAYS || 90);
    const now = Date.now();
    // A round goes out to everyone, in batches; a new round can only start three months after the last one.
    const fresh = !st.round || st.done;
    if (fresh && st.sentAt && now - st.sentAt < minDays * 864e5) return err(`The last letter went out ${new Date(st.sentAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. The next one can go out from ${new Date(st.sentAt + minDays * 864e5).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, so it stays something people look forward to.`, 409);
    if (fresh && !this.letterRecipients().some((v) => this.letterFor(v).length)) return err("Nobody to send to yet: it goes to people who signed up and confirmed, about artists they liked who added news.", 409);
    if (fresh) { st.round = now; st.done = false; st.sentAt = now; st.sent = 0; st.skipped = 0; }
    let sent = 0, skipped = 0;
    for (const v of this.letterRecipients()) {
      if (v.letter_last >= st.round) continue;
      const artists = this.letterFor(v);
      this.sql.exec("UPDATE visitors SET letter_last = ? WHERE id = ?", now, v.id);
      if (!artists.length) { skipped++; continue; }
      const m = await this.letterMail(v, artists, show, st.note || "");
      const r = await sendMail(this.env, { to: v.email, subject: m.subject, text: m.text, html: m.html, tag: "letter", headers: { "List-Unsubscribe": `<${m.unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
      if (r.ok) sent++; else { skipped++; this.sql.exec("UPDATE visitors SET letter_last = 0 WHERE id = ?", v.id); }
      if (sent >= 400) break;
    }
    const left = this.letterRecipients().filter((v) => v.letter_last < st.round).length;
    st.sent = (st.sent || 0) + sent; st.skipped = (st.skipped || 0) + skipped; st.done = left === 0; st.lastSent = now;
    this.kvSet("letter", st);
    return json({ sent, skipped, left, letter: this.letterState(show) });
  }
  visitorConfirm(v) {
    this.sql.exec("UPDATE visitors SET confirmed = 1, last_active = ? WHERE id = ?", Date.now(), v.id);
    return json({ visitor: this.publicVisitor(this.visitorRow(v.id)) });
  }
  // One saved thing, with what the visitor needs to see it now: the piece's current price and sold mark, and the artist if the booth is on Show Chat.
  resolveFav(f, byBooth) {
    const a = (f.artist && this.member(f.artist)) || (f.booth && byBooth.get(f.booth)) || null;
    const out = { k: f.k, type: f.type, booth: f.booth || (a ? normBooth(a.booth) : ""), note: f.note || "", img: f.img || "", created: f.created, artist: a ? { id: a.id, name: a.name, booth: a.booth || "", medium: a.medium || "", instagram: a.instagram || "" } : null, piece: null };
    if (f.type === "piece") {
      const pc = a ? this.galleryPiece(a.id, f.piece) : null;
      out.piece = pc ? { id: pc.id, title: pc.title || "", price: pc.price || "", note: pc.note || "", sold: !!pc.sold, img: pc.img, thumb: pc.thumb || pc.img } : { id: f.piece, gone: true };
    }
    return out;
  }
  visitorFavs(v) {
    const byBooth = this.artistsByBooth();
    return this.sql.exec("SELECT * FROM favs WHERE visitor = ? ORDER BY created", v.id).toArray().map((f) => this.resolveFav(f, byBooth));
  }
  visitorMe(v, show) {
    this.sql.exec("UPDATE visitors SET last_active = ? WHERE id = ?", Date.now(), v.id);
    return json({ visitor: this.publicVisitor(v), favs: this.visitorFavs(v), holds: this.visitorHolds(v.id), show: this.showInfo(show) });
  }
  visitorUpdate(v, body, show) {
    const name = body.name !== undefined ? clean(body.name, LIMITS.name) : v.name;
    const phone = body.phone !== undefined ? clean(body.phone, LIMITS.phone) : v.phone;
    let email = body.email !== undefined ? clean(body.email, LIMITS.email) : v.email;
    if (email && !okEmailish(email)) return err("That email doesn't look right.");
    const flag = (k, cur) => (body[k] !== undefined ? (body[k] ? 1 : 0) : cur);
    this.sql.exec("UPDATE visitors SET name = ?, phone = ?, email = ?, recap = ?, share_show = ?, share_artists = ?, last_active = ? WHERE id = ?",
      name, phone, email, flag("recap", v.recap), flag("shareShow", v.share_show), flag("shareArtists", v.share_artists), Date.now(), v.id);
    // A changed address has to be confirmed again.
    if (email !== (v.email || "")) this.sql.exec("UPDATE visitors SET confirmed = 0, welcome_sent = 0 WHERE id = ?", v.id);
    if (body.letter !== undefined) { const r = this.setLetter(this.visitorRow(v.id), !!body.letter, "settings", show); if (r) return r; }
    return json({ visitor: this.publicVisitor(this.visitorRow(v.id)) });
  }
  visitorFav(v, body) {
    const type = ["piece", "booth", "snap"].includes(body.type) ? body.type : null;
    if (!type) return err("Pick something to save.");
    const on = body.on !== false;
    let k, booth = "", artist = "", piece = "", img = "", note = clean(body.note, 120);
    const a = typeof body.artist === "string" && body.artist ? this.member(body.artist) : null;
    if (type === "piece") {
      if (!a) return err("That artist isn't in the show chat any more.", 404);
      const pc = this.galleryPiece(a.id, body.piece);
      if (!pc && on) return err("That piece isn't on the artist's page any more.", 404);
      piece = String(body.piece || "").slice(0, 20); artist = a.id; booth = normBooth(a.booth);
      k = `p:${a.id}:${piece}`;
    } else if (type === "booth") {
      booth = a ? normBooth(a.booth) : normBooth(body.booth);
      if (!booth) return err("Type a booth number.");
      const owner = a || this.artistsByBooth().get(booth);
      artist = owner ? owner.id : "";
      k = "b:" + booth;
    } else {
      const sid = String(body.sid || "");
      if (!/^[A-Za-z0-9-]{6,40}$/.test(sid)) return err("That photo couldn't be saved.");
      k = "s:" + sid;
      if (on) {
        booth = a ? normBooth(a.booth) : normBooth(body.booth);
        const owner = a || this.artistsByBooth().get(booth);
        artist = owner ? owner.id : "";
        img = String(body.img || "");
        const mine = /^[A-Za-z0-9]{16,40}$/.test(img) && this.sql.exec("SELECT COUNT(*) AS n FROM images WHERE id = ? AND owner = ?", img, v.id).one().n > 0;
        if (!mine) return err("That photo couldn't be saved.");
      }
    }
    if (!on) {
      this.sql.exec("DELETE FROM favs WHERE visitor = ? AND k = ?", v.id, k);
      return json({ k, fav: null });
    }
    const exists = this.sql.exec("SELECT COUNT(*) AS n FROM favs WHERE visitor = ? AND k = ?", v.id, k).one().n > 0;
    if (!exists && this.sql.exec("SELECT COUNT(*) AS n FROM favs WHERE visitor = ?", v.id).one().n >= 300) return err("You've saved 300 things. Remove a few to save more.", 403);
    this.sql.exec(
      `INSERT INTO favs (visitor, k, type, booth, artist, piece, img, note, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(visitor, k) DO UPDATE SET note = excluded.note, booth = excluded.booth, artist = excluded.artist`,
      v.id, k, type, booth, artist, piece, img, note, Date.now()
    );
    this.sql.exec("UPDATE visitors SET last_active = ? WHERE id = ?", Date.now(), v.id);
    const row = this.sql.exec("SELECT * FROM favs WHERE visitor = ? AND k = ?", v.id, k).one();
    // The artist's open app refreshes its "saved by visitors" numbers.
    if (artist) for (const ws of this.ctx.getWebSockets(artist)) try { ws.send(JSON.stringify({ t: "insights" })); } catch {}
    this.liveNudge();
    return json({ k, fav: this.resolveFav(row, this.artistsByBooth()) });
  }
  // One stop at a booth, for the show's traffic numbers. The same booth again within 20 minutes counts once.
  visitorVisit(v, body) {
    const a = typeof body.artist === "string" && body.artist ? this.member(body.artist) : null;
    const booth = a ? normBooth(a.booth) : normBooth(body.booth);
    if (!booth && !a) return err("Which booth?");
    const via = ["qr", "booth", "map", "list", "fav", "link"].includes(body.via) ? body.via : "link";
    const now = Date.now();
    const last = this.sql.exec("SELECT MAX(ts) AS t FROM visits WHERE visitor = ? AND booth = ?", v.id, booth).one().t || 0;
    if (now - last < 20 * 60e3) return json({ ok: true, counted: false });
    const hour = this.sql.exec("SELECT COUNT(*) AS n FROM visits WHERE visitor = ? AND ts > ?", v.id, now - 3600e3).one().n;
    if (hour > 120) return json({ ok: true, counted: false });
    this.sql.exec("INSERT INTO visits (visitor, booth, artist, via, ts) VALUES (?, ?, ?, ?, ?)", v.id, booth, a ? a.id : "", via, now);
    this.liveNudge();
    return json({ ok: true, counted: true });
  }

  // ---------- what an artist sees: who saved their work (contact details only when the visitor said yes) ----------
  artistStats(me) {
    const b = normBooth(me.booth);
    const where = b ? "(artist = ?1 OR booth = ?2)" : "artist = ?1";
    const favs = this.sql.exec(`SELECT * FROM favs WHERE ${where}`, me.id, b).toArray();
    const savers = new Set(favs.map((f) => f.visitor));
    const perPiece = {};
    let boothHearts = 0, snaps = 0;
    const early = new Set();
    for (const f of favs) {
      if (f.type === "piece") perPiece[f.piece] = (perPiece[f.piece] || 0) + 1;
      else if (f.type === "booth") boothHearts++;
      else snaps++;
      if (!f.artist) early.add(f.visitor);
    }
    // Buyer messages that asked about a piece, from this artist's QR chats.
    const asks = {};
    for (const r of this.sql.exec("SELECT m.meta FROM messages m JOIN buyers b ON m.channel = 'buy:' || b.id WHERE b.artist_id = ? AND m.sender = b.id AND m.meta IS NOT NULL", me.id).toArray()) {
      try { const mt = JSON.parse(r.meta); if (mt && mt.pieceId) asks[mt.pieceId] = (asks[mt.pieceId] || 0) + 1; } catch {}
    }
    const visits = this.sql.exec(`SELECT COUNT(DISTINCT visitor) AS n FROM visits WHERE ${where}`, me.id, b).one().n;
    const hours = this.sql.exec(`SELECT CAST(ts / 3600000 AS INTEGER) AS h, COUNT(DISTINCT visitor) AS n FROM visits WHERE ${where} GROUP BY h ORDER BY h`, me.id, b).toArray().map((r) => ({ h: r.h * 3600000, n: r.n }));
    const g = this.gallery(me.id);
    const pieces = g.pieces.map((pc) => ({ id: pc.id, title: pc.title || "Untitled", price: pc.price || "", sold: !!pc.sold, thumb: pc.thumb || pc.img, saves: perPiece[pc.id] || 0, asks: asks[pc.id] || 0 }))
      .sort((x, y) => y.saves + y.asks - (x.saves + x.asks));
    return { favs, savers, perPiece, boothHearts, snaps, early: early.size, visits, hours, pieces, buyerChats: this.sql.exec("SELECT COUNT(*) AS n FROM buyers WHERE artist_id = ?", me.id).one().n };
  }
  // Where this artist stands among the show's artists by visitors who saved their work. Anonymous: no other names.
  rankOf(me) {
    const per = new Map();
    for (const r of this.sql.exec("SELECT booth, COUNT(DISTINCT visitor) AS n FROM favs WHERE booth != '' GROUP BY booth").toArray()) per.set(r.booth, r.n);
    const counts = [...this.artistsByBooth().keys()].map((n) => per.get(n) || 0);
    const mine = per.get(normBooth(me.booth)) || 0;
    if (!normBooth(me.booth) || counts.length < 3) return null;
    const above = counts.filter((c) => c > mine).length;
    return { place: above + 1, of: counts.length, topPct: Math.max(1, Math.round(((above + 1) / counts.length) * 100)), median: counts.sort((x, y) => x - y)[Math.floor(counts.length / 2)] };
  }
  insights(me, show) {
    const st = this.artistStats(me);
    const { leads, followers } = this.artistLeads(me, st);
    const sales = this.sql.exec("SELECT * FROM sales WHERE artist = ? ORDER BY created DESC LIMIT 200", me.id).toArray().map((x) => this.publicSale(x));
    return json({
      savers: st.savers.size, visits: st.visits, perPiece: st.perPiece, boothHearts: st.boothHearts, snaps: st.snaps, early: st.early,
      pieces: st.pieces, hours: st.hours, rank: this.rankOf(me), leads: leads.slice(0, 500), sales, followers, holds: this.holdsFor(me.id),
      commission: show.commission || 0, salesShared: !!(show.commission || me.share_sales),
    });
  }
  // People who said yes to hearing from this artist: followers, and visitors who saved their work and ticked "artists may contact me".
  artistLeads(me, st = this.artistStats(me)) {
    const title = (id) => { const pc = st.pieces.find((x) => x.id === id); return pc ? pc.title : ""; };
    const leads = [];
    // Following an artist is a yes to hearing from that artist.
    const followed = new Map(this.sql.exec("SELECT visitor, created FROM follows WHERE artist = ?", me.id).toArray().map((r) => [r.visitor, r.created]));
    for (const id of new Set([...st.favs.map((f) => f.visitor), ...followed.keys()])) {
      const v = this.visitorRow(id);
      const follows = followed.has(id);
      if (!v || !(v.share_artists || follows) || (!v.email && !v.phone)) continue;
      const mine = st.favs.filter((f) => f.visitor === id);
      leads.push({
        id: v.id, name: v.name || "", email: v.email || "", phone: v.phone || "", follows,
        saved: mine.map((f) => (f.type === "piece" ? title(f.piece) : f.type === "booth" ? "Your booth" : "A photo of your work")).filter(Boolean),
        last: Math.max(followed.get(id) || 0, ...mine.map((f) => f.created)),
      });
    }
    leads.sort((x, y) => y.last - x.last);
    return { leads, followers: followed.size };
  }
  publicSale(x) {
    return { id: x.id, piece: x.piece, title: x.title, amount: x.amount, currency: x.currency, source: x.source, commissionRate: x.commission_rate, commission: Math.round(x.amount * x.commission_rate / 100), status: x.status, note: x.note, created: x.created };
  }
  // A sale the artist records, from the show or a follow-up after it. No payment moves here; it's the record a commission show needs.
  // Shared with the show only when the show takes a commission, or the artist chose to share sales.
  recordSale(me, body, show) {
    if (me.role !== "artist") return err("Only artists record sales.", 403);
    if (body.remove) {
      this.sql.exec("DELETE FROM sales WHERE id = ? AND artist = ?", String(body.remove), me.id);
      return json({ ok: true });
    }
    const amount = Math.round(Number(String(body.amount ?? "").replace(/[^0-9.]/g, "")) * 100);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10) return err("Add the sale amount.");
    const pc = this.galleryPiece(me.id, body.piece);
    const title = pc ? pc.title || "Untitled" : clean(body.title, 60);
    const source = ["show", "after", "chat"].includes(body.source) ? body.source : "show";
    const buyer = typeof body.buyer === "string" && this.buyer(body.buyer) && this.buyer(body.buyer).artist_id === me.id ? body.buyer : "";
    const id = "s" + newToken().slice(0, 12).toLowerCase();
    const now = Date.now();
    this.sql.exec("INSERT INTO sales (id, artist, piece, title, amount, currency, buyer, source, commission_rate, note, created, updated) VALUES (?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, ?)",
      id, me.id, pc ? pc.id : "", title, amount, buyer, source, show.commission || 0, clean(body.note, 120), now, now);
    if (pc && body.markSold !== false && !pc.sold) {
      const g = this.gallery(me.id);
      for (const x of g.pieces) if (x.id === pc.id) x.sold = true;
      this.saveGallery(me, g);
    }
    this.liveNudge();
    return json({ sale: this.publicSale(this.sql.exec("SELECT * FROM sales WHERE id = ?", id).one()) });
  }

  // ---------- what the show sees ----------
  showData(show) {
    const one = (sql, ...a) => this.sql.exec(sql, ...a).one().n;
    const totals = {
      visitors: one("SELECT COUNT(*) AS n FROM visitors"),
      savers: one("SELECT COUNT(DISTINCT visitor) AS n FROM favs"),
      saves: one("SELECT COUNT(*) AS n FROM favs"),
      visits: one("SELECT COUNT(*) AS n FROM visits"),
      qrScans: one("SELECT COUNT(*) AS n FROM visits WHERE via = 'qr'"),
      typed: one("SELECT COUNT(*) AS n FROM visits WHERE via = 'booth'"),
      contacts: one("SELECT COUNT(*) AS n FROM visitors WHERE email != '' OR phone != ''"),
      shareShow: one("SELECT COUNT(*) AS n FROM visitors WHERE share_show = 1 AND (email != '' OR phone != '')"),
      recapWanted: one("SELECT COUNT(*) AS n FROM visitors WHERE recap = 1 AND email != ''"),
      recapSent: one("SELECT COUNT(*) AS n FROM visitors WHERE recap_sent > 0"),
      follows: one("SELECT COUNT(*) AS n FROM follows"),
      followers: one("SELECT COUNT(DISTINCT visitor) AS n FROM follows"),
    };
    const byBooth = this.artistsByBooth();
    const rows = new Map();
    // Shows see visitor totals by booth only: never sales, prices, chats or buyer contacts. An artist can also keep their name out.
    const row = (n) => { if (!rows.has(n)) { const a = byBooth.get(n); rows.set(n, { booth: n, claimed: !!a, artist: a && !a.private_stats ? { id: a.id, name: a.name } : null, visitors: 0, savers: 0, saves: 0 }); } return rows.get(n); };
    for (const r of this.sql.exec("SELECT booth, COUNT(DISTINCT visitor) AS n FROM visits WHERE booth != '' GROUP BY booth").toArray()) row(r.booth).visitors = r.n;
    for (const r of this.sql.exec("SELECT booth, COUNT(DISTINCT visitor) AS s, COUNT(*) AS n FROM favs WHERE booth != '' GROUP BY booth").toArray()) { const x = row(r.booth); x.savers = r.s; x.saves = r.n; }
    for (const n of byBooth.keys()) row(n);
    const booths = [...rows.values()].sort((a, b) => b.savers - a.savers || b.visitors - a.visitors || a.booth.localeCompare(b.booth, "en", { numeric: true }));
    const since = Date.now() - 10 * 24 * 3600e3;
    const hours = this.sql.exec("SELECT CAST(ts / 3600000 AS INTEGER) AS h, COUNT(DISTINCT visitor) AS n FROM visits WHERE ts > ? GROUP BY h ORDER BY h", since).toArray().map((r) => ({ h: r.h * 3600000, n: r.n }));
    const contacts = this.sql.exec("SELECT v.*, (SELECT COUNT(*) FROM favs f WHERE f.visitor = v.id) AS saves FROM visitors v WHERE share_show = 1 AND (email != '' OR phone != '') ORDER BY created DESC LIMIT 2000").toArray()
      .map((v) => ({ name: v.name || "", email: v.email || "", phone: v.phone || "", saves: v.saves, created: v.created }));
    const entry = {};
    for (const r of this.sql.exec("SELECT via, COUNT(*) AS n FROM visitors GROUP BY via").toArray()) entry[r.via || "show"] = r.n;
    // Artists who chose to share their results, and sales the show is owed a commission on (or that the artist chose to share).
    const shared = [];
    for (const m of this.sql.exec("SELECT * FROM members WHERE removed = 0 AND role = 'artist' AND share_stats = 1 ORDER BY booth").toArray()) {
      const st = this.artistStats(m);
      shared.push({ id: m.id, name: m.name, booth: m.booth || "", savers: st.savers.size, visits: st.visits, buyerChats: st.buyerChats, pieces: st.pieces.slice(0, 5).map((x) => ({ title: x.title, thumb: x.thumb, saves: x.saves, asks: x.asks })) });
    }
    const saleRows = this.sql.exec(`SELECT s.*, m.name AS artist_name, m.booth AS artist_booth FROM sales s JOIN members m ON m.id = s.artist
      WHERE s.commission_rate > 0 OR m.share_sales = 1 ORDER BY s.created DESC LIMIT 1000`).toArray();
    const sales = saleRows.map((x) => ({ ...this.publicSale(x), artist: x.artist_name, booth: x.artist_booth || "" }));
    const salesTotals = { count: sales.length, amount: sales.reduce((t, x) => t + x.amount, 0), commission: sales.reduce((t, x) => t + x.commission, 0) };
    return json({ show: this.showInfo(show), totals, entry, booths, hours, contacts, shared, sales, salesTotals, mailOn: mailReady(this.env), followup: this.followupState(show), live: this.liveNow(show) });
  }
  // The director's Live card: today so far, in the show's time zone. Totals and booths only, like the rest of the show's view.
  liveNow(show) {
    const now = Date.now(), tz = show.tz || "America/New_York";
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
    const since = zonedTime(+p.year, +p.month, +p.day, 0, tz);
    const n = (sql, ...a) => this.sql.exec(sql, ...a).one().n;
    const byBooth = this.artistsByBooth();
    const nameOf = (booth) => { const a = byBooth.get(booth); return a && !a.private_stats ? a.name : ""; };
    const today = {
      visitors: n("SELECT COUNT(*) AS n FROM (SELECT visitor FROM visits WHERE ts >= ?1 UNION SELECT visitor FROM favs WHERE created >= ?1 UNION SELECT id FROM visitors WHERE created >= ?1)", since),
      lastHour: n("SELECT COUNT(*) AS n FROM (SELECT visitor FROM visits WHERE ts >= ?1 UNION SELECT visitor FROM favs WHERE created >= ?1)", now - 3600e3),
      visits: n("SELECT COUNT(*) AS n FROM visits WHERE ts >= ?", since),
      saves: n("SELECT COUNT(*) AS n FROM favs WHERE created >= ?", since),
      follows: n("SELECT COUNT(*) AS n FROM follows WHERE created >= ?", since),
      holds: n("SELECT COUNT(*) AS n FROM holds WHERE created >= ?", since),
      chats: n("SELECT COUNT(*) AS n FROM buyers WHERE created >= ?", since),
    };
    const saleRows = this.sql.exec(`SELECT s.amount FROM sales s JOIN members m ON m.id = s.artist WHERE s.created >= ? AND (s.commission_rate > 0 OR m.share_sales = 1)`, since).toArray();
    today.sales = saleRows.length; today.salesAmount = saleRows.reduce((t, x) => t + x.amount, 0);
    const top = this.sql.exec("SELECT booth, COUNT(DISTINCT visitor) AS n FROM visits WHERE ts >= ? AND booth != '' GROUP BY booth ORDER BY n DESC LIMIT 5", since).toArray()
      .map((r) => ({ booth: r.booth, name: nameOf(r.booth), visitors: r.n }));
    // Recent moments, by booth: stops, saves, follows and shared sales. No visitor names, piece titles or prices.
    const ev = [];
    for (const r of this.sql.exec("SELECT booth, ts FROM visits WHERE ts >= ? AND booth != '' ORDER BY ts DESC LIMIT 15", since).toArray()) ev.push({ kind: "visit", booth: r.booth, ts: r.ts });
    for (const r of this.sql.exec("SELECT booth, created AS ts FROM favs WHERE created >= ? AND booth != '' ORDER BY created DESC LIMIT 15", since).toArray()) ev.push({ kind: "save", booth: r.booth, ts: r.ts });
    for (const r of this.sql.exec("SELECT m.booth, f.created AS ts FROM follows f JOIN members m ON m.id = f.artist WHERE f.created >= ? ORDER BY f.created DESC LIMIT 10", since).toArray()) ev.push({ kind: "follow", booth: normBooth(r.booth), ts: r.ts });
    for (const r of this.sql.exec("SELECT m.booth, s.created AS ts, s.amount FROM sales s JOIN members m ON m.id = s.artist WHERE s.created >= ? AND (s.commission_rate > 0 OR m.share_sales = 1) ORDER BY s.created DESC LIMIT 10", since).toArray()) ev.push({ kind: "sale", booth: normBooth(r.booth), ts: r.ts, amount: r.amount });
    ev.sort((a, b) => b.ts - a.ts);
    const recent = ev.slice(0, 12).map((e) => ({ ...e, name: nameOf(e.booth) }));
    const ann = this.sql.exec("SELECT seq, body, ts, meta FROM messages WHERE channel = 'ann' ORDER BY seq DESC LIMIT 1").toArray()[0];
    let lastAnn = null;
    if (ann) {
      const artists = this.sql.exec("SELECT seen_seq FROM members WHERE removed = 0 AND role = 'artist'").toArray();
      lastAnn = { body: ann.body.slice(0, 140), ts: ann.ts, artists: artists.length, delivered: artists.filter((x) => x.seen_seq >= ann.seq).length };
    }
    return { since, today, top, recent, lastAnn, at: now };
  }
  // Tell the director's open app that something happened, at most every 5 seconds, so the Live card stays current.
  liveNudge() {
    const wait = 5000 - (Date.now() - (this.lastLive || 0));
    if (wait > 0) { if (!this.liveTimer) this.liveTimer = setTimeout(() => { this.liveTimer = null; this.liveNudge(); }, wait); return; }
    this.lastLive = Date.now();
    for (const d of this.sql.exec("SELECT id FROM members WHERE removed = 0 AND role = 'director'").toArray())
      for (const ws of this.ctx.getWebSockets(d.id)) try { ws.send(JSON.stringify({ t: "live" })); } catch {}
  }
  contactsCsv(show) {
    const q = (s) => `"${String(s == null ? "" : s).replace(/"/g, '""')}"`;
    const rows = this.sql.exec("SELECT v.*, (SELECT COUNT(*) FROM favs f WHERE f.visitor = v.id) AS saves FROM visitors v WHERE share_show = 1 AND (email != '' OR phone != '') ORDER BY created").toArray();
    const lines = ["name,email,phone,saved,joined"].concat(rows.map((v) => [q(v.name), q(v.email), q(v.phone), v.saves, q(new Date(v.created).toISOString())].join(",")));
    const file = `${(show.name || "show").replace(/[^A-Za-z0-9]+/g, "-")}-visitors.csv`;
    return new Response(lines.join("\r\n") + "\r\n", { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file}"`, "cache-control": "no-store" } });
  }
  setMap(me, body) {
    if (body.img == null || body.img === "") { this.kvSet("map", null); return json({ map: null }); }
    const img = String(body.img), thumb = String(body.thumb || body.img);
    const own = (id) => /^[A-Za-z0-9]{16,40}$/.test(id) && this.sql.exec("SELECT COUNT(*) AS n FROM images WHERE id = ? AND owner = ?", id, me.id).one().n > 0;
    if (!own(img)) return err("Upload the map photo first.");
    const map = { img, thumb: own(thumb) ? thumb : img, updated: Date.now() };
    this.kvSet("map", map);
    return json({ map });
  }
  // The favorites recap email. Off until email is set up with a verified sender (MAIL_FROM); then only when the director presses send.
  async sendRecaps(show) {
    if (!mailReady(this.env)) return err("Recap emails are off until email is set up for Show Chat.", 409);
    const list = this.sql.exec("SELECT * FROM visitors WHERE recap = 1 AND email != '' AND recap_sent = 0 ORDER BY created LIMIT 300").toArray();
    let sent = 0, skipped = 0;
    for (const v of list) {
      const favs = this.visitorFavs(v);
      if (!favs.length) { skipped++; continue; }
      const blocks = favs.slice(0, 40).map((f) => {
        const who = f.artist ? `${f.artist.name}${f.artist.booth ? ` · Booth ${f.artist.booth}` : ""}` : `Booth ${f.booth}`;
        if (f.type === "piece" && f.piece && !f.piece.gone) return { who, text: [f.piece.title || "Untitled", f.piece.price, f.piece.sold ? "Sold" : ""].filter(Boolean).join(" · "), img: `${this.origin}/api/show/${this.code}/img/${f.piece.thumb}` };
        if (f.type === "snap") return { who, text: f.note || "Your photo", img: `${this.origin}/api/show/${this.code}/img/${f.img}` };
        return { who, text: f.type === "booth" ? "You saved this booth" + (f.note ? `: ${f.note}` : "") : "This piece is no longer listed" };
      });
      const m = renderMail({
        intro: `Here are the ${favs.length === 1 ? "piece" : `${favs.length} things`} you saved at ${show.name}. Prices and sold marks are as of today.`,
        blocks,
        cta: "See your favorites and message the artists",
        ctaUrl: `${this.origin}/v/${this.code}?k=${v.link_key}#saved`,
        footer: ["You asked for this recap in the Show Chat app at the show. It's sent once."],
      });
      const r = await sendMail(this.env, { to: v.email, subject: `Your favorites from ${show.name}`, ...m, tag: "recap" });
      if (r.ok) { sent++; this.sql.exec("UPDATE visitors SET recap_sent = ? WHERE id = ?", Date.now(), v.id); } else skipped++;
    }
    const left = this.sql.exec("SELECT COUNT(*) AS n FROM visitors WHERE recap = 1 AND email != '' AND recap_sent = 0").one().n;
    return json({ sent, skipped, left });
  }

  rowToMsg(r) {
    return { seq: r.seq, id: r.id, ch: r.channel, from: r.sender, kind: r.kind, body: r.body, meta: r.meta ? JSON.parse(r.meta) : null, ts: r.ts };
  }
  maxSeq() {
    return this.sql.exec("SELECT COALESCE(MAX(seq), 0) AS s FROM messages").one().s;
  }
  async principal(req, url) {
    const auth = req.headers.get("authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : url.searchParams.get("t");
    if (!token || token.length < 20) return null;
    const h = await sha256(token);
    const m = this.sql.exec("SELECT * FROM members WHERE token_hash = ? AND removed = 0", h).toArray()[0];
    if (m) return { type: "member", id: m.id, row: m };
    const b = this.sql.exec("SELECT * FROM buyers WHERE token_hash = ?", h).toArray()[0];
    if (b) return { type: "buyer", id: b.id, row: b };
    const v = this.sql.exec("SELECT * FROM visitors WHERE token_hash = ?", h).toArray()[0];
    if (v) return { type: "visitor", id: v.id, row: v };
    return null;
  }

  // Used on the "__config__" instance: one VAPID key pair for every show.
  async getVapid() {
    let v = this.kvGet("vapid");
    if (!v) {
      v = await generateVapidKeys();
      this.kvSet("vapid", v);
    }
    return v;
  }
  async vapid() {
    if (!this._vapid) this._vapid = await this.env.SHOW.get(this.env.SHOW.idFromName("__config__")).getVapid();
    return this._vapid;
  }

  insertMessage({ id, channel, sender, kind, body, meta }) {
    id = clean(id, 40) || crypto.randomUUID();
    this.sql.exec(
      "INSERT OR IGNORE INTO messages (id, channel, sender, kind, body, meta, ts) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, channel, sender, kind, body, meta ? JSON.stringify(meta) : null, Date.now()
    );
    const row = this.sql.exec("SELECT * FROM messages WHERE id = ?", id).one();
    return { msg: this.rowToMsg(row) };
  }

  // ---------- routing ----------
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    this.code = req.headers.get("x-code");
    this.origin = req.headers.get("x-origin") || "";
    const method = req.method;
    try {
      if (path === "/init" && method === "POST") return this.init(await readJson(req));
      const show = this.show();
      if (!show) return err("There's no show with that code.", 404);
      // Alarms run with no request, so they need to know the show's code and address from an earlier one.
      if (this.code && !this._whereKept) { const w = this.kvGet("where"); if (!w || w.code !== this.code || w.origin !== this.origin) this.kvSet("where", { code: this.code, origin: this.origin }); this._whereKept = true; }

      if (path === "/info") return json({ show: this.showInfo(show) });
      if (path === "/artist") return this.artistInfo(url.searchParams.get("id"), show);
      if (path === "/join" && method === "POST") return this.join(await readJson(req));
      if (path === "/buyer/start" && method === "POST") return this.buyerStart(await readJson(req), show);
      if (path === "/push/key") return json({ key: (await this.vapid()).publicKey });
      if (path === "/visit/info") return this.visitInfo(show);
      if (path === "/visit/booth") return this.visitBooth(url.searchParams.get("b"));
      if (path === "/visit/claim") return this.visitClaim(url.searchParams.get("b"));
      if (path === "/visitor/start" && method === "POST") return this.visitorStart(await readJson(req));
      if (path.startsWith("/img/")) return this.image(path.slice(5));
      if (path === "/feed") return this.feed(show);
      if (path === "/comments") return this.commentsFor(url.searchParams.get("artist"), url.searchParams.get("piece"));
      if (path === "/letter/off") return this.letterOff(url, method, show);
      // "Ping the artist now" from their own site (Art-Talk-Back#71): the link's key names the artist.
      if (path === "/ping" && method === "POST") return this.sitePing(url.searchParams.get("k"), await readJson(req));

      const p = await this.principal(req, url);
      if (!p) return err("This sign-in isn't valid any more. Ask the show director for a new link.", 401);

      if (path === "/ws") return this.ws(req, p);
      if (path === "/push/subscribe" && method === "POST") return this.subscribe(p, await readJson(req));
      if (path === "/push/unsubscribe" && method === "POST") return this.unsubscribe(p, await readJson(req));
      if (path === "/upload" && method === "POST") return this.upload(p, req);
      if (path === "/react" && method === "POST") return this.react(p, await readJson(req));
      if (path === "/comment" && method === "POST") return this.comment(p, await readJson(req), show, req);
      if (path === "/comment/delete" && method === "POST") return this.commentDelete(p, await readJson(req));
      if (path === "/piece/react" && method === "POST") return this.pieceReact(p, await readJson(req));
      if (path === "/held" && p.type === "member" && p.row.role === "director") return json({ held: this.heldComments() });
      if (path === "/held/decide" && method === "POST" && p.type === "member" && p.row.role === "director") return this.heldDecide(await readJson(req), show);

      if (p.type === "visitor") {
        if (path === "/visitor/me" && method === "GET") return this.visitorMe(p.row, show);
        if (path === "/visitor/me" && method === "POST") return this.visitorUpdate(p.row, await readJson(req), show);
        if (path === "/visitor/fav" && method === "POST") return this.visitorFav(p.row, await readJson(req));
        if (path === "/visitor/visit" && method === "POST") return this.visitorVisit(p.row, await readJson(req));
        if (path === "/visitor/follow" && method === "POST") return this.visitorFollow(p.row, await readJson(req), show);
        if (path === "/visitor/confirm" && method === "POST") return this.visitorConfirm(p.row);
        if (path === "/visitor/hold" && method === "POST") return this.holdAsk(p.row, await readJson(req), show);
        return err("Not found", 404);
      }

      if (p.type === "buyer") {
        if (path === "/buyer/sync") return this.buyerSync(p, Number(url.searchParams.get("since")) || 0, show);
        if (path === "/buyer/send" && method === "POST") return this.buyerSend(p, await readJson(req), show);
        if (path === "/buyer/me" && method === "POST") return this.buyerUpdate(p, await readJson(req));
        if (path === "/buyer/move" && method === "POST") return this.buyerMove(p, await readJson(req), show);
        return err("Not found", 404);
      }

      if (path === "/sync") return this.sync(p.row, Number(url.searchParams.get("since")) || 0, show, Number(url.searchParams.get("r")) || 0);
      if (path === "/send" && method === "POST") return this.send(p.row, await readJson(req), show);
      if (path === "/me" && method === "POST") return this.updateMe(p.row, await readJson(req));
      if (path === "/ping-key" && method === "POST") return this.pingKey(p.row, await readJson(req));
      if (path === "/gallery" && method === "POST") return this.saveGallery(p.row, await readJson(req));
      if (path === "/group/create" && method === "POST") return this.groupCreate(p.row, await readJson(req), show);
      if (path === "/group/members" && method === "POST") return this.groupMembers(p.row, await readJson(req), show);
      if (path === "/group/rename" && method === "POST") return this.groupRename(p.row, await readJson(req), show);
      if (path === "/group/leave" && method === "POST") return this.groupLeave(p.row, await readJson(req), show);
      if (path === "/insights") return this.insights(p.row, show);
      if (path === "/sale" && method === "POST") return this.recordSale(p.row, await readJson(req), show);
      if (path === "/hold/decide" && method === "POST") return this.holdDecide(p.row, await readJson(req), show);
      if (path === "/news" && method === "GET") return json({ news: this.newsOf(p.row.id) });
      if (path === "/news" && method === "POST") return this.saveNews(p.row, await readJson(req));
      if (path === "/notes" && method === "GET") return json({ notes: this.notesOf(p.row.id) });
      if (path === "/notes" && method === "POST") return this.saveNote(p.row, await readJson(req));
      if (path === "/notes/delete" && method === "POST") return this.deleteNote(p.row, await readJson(req));
      if (path.startsWith("/notes/photo/") && method === "POST") return this.addNotePhoto(p.row, path.slice(13), req);
      if (path.startsWith("/notes/photo/") && method === "GET") return this.notePhoto(p.row, path.slice(13));

      if (p.row.role !== "director") return err("Only the show director can do that.", 403);
      if (path === "/show" && method === "POST") return this.updateShow(show, await readJson(req));
      if (path === "/member/add" && method === "POST") return this.addMember(await readJson(req));
      if (path === "/member/link" && method === "POST") return this.relink(await readJson(req));
      if (path === "/member/remove" && method === "POST") return this.removeMember(p.row, await readJson(req));
      if (path === "/data") return this.showData(show);
      if (path === "/data/contacts-csv") return this.contactsCsv(show);
      if (path === "/map" && method === "POST") return this.setMap(p.row, await readJson(req));
      if (path === "/recap/send" && method === "POST") return this.sendRecaps(show);
      if (path === "/followup/send" && method === "POST") return this.followupSend(show);
      if (path === "/letter" && method === "GET") return json({ letter: this.letterState(show) });
      if (path === "/letter" && method === "POST") return this.letterSave(show, await readJson(req));
      if (path === "/letter/preview" && method === "POST") return this.letterPreview(show, await readJson(req));
      if (path === "/letter/send" && method === "POST") return this.letterSend(show, await readJson(req));
      return err("Not found", 404);
    } catch (e) {
      console.error(e && e.stack ? e.stack : e);
      return err("Something went wrong on the server.", 500);
    }
  }

  showInfo(show) {
    const artists = this.sql.exec("SELECT COUNT(*) AS n FROM members WHERE removed = 0 AND role = 'artist'").one().n;
    const map = this.kvGet("map");
    return { code: this.code, name: show.name, venue: show.venue || "", dates: show.dates || "", artists, mail: mailReady(this.env), map: map && map.img ? map : null, commission: show.commission || 0, artistsPost: show.artistsPost !== false, ends: show.ends || "", tz: show.tz || "", autoFollowup: show.autoFollowup !== false };
  }

  async init(body) {
    if (this.show()) return err("taken", 409);
    const name = clean(body.name, LIMITS.name);
    const director = clean(body.director, LIMITS.name);
    if (!name) return err("Give the show a name.");
    if (!director) return err("Add your name.");
    const show = { name, venue: clean(body.venue, LIMITS.venue), dates: clean(body.dates, LIMITS.dates), created: Date.now() };
    this.kvSet("show", show);
    const { member, token } = await this.createMember({ name: director, role: "director" });
    this.insertMessage({ channel: "group", sender: "system", kind: "system", body: `${director} started the show chat.` });
    return json({ code: this.code, token, me: this.publicMember(member), show: this.showInfo(show) });
  }

  async createMember({ name, booth = "", medium = "", instagram = "", role = "artist" }) {
    const id = newMemberId();
    const token = newToken();
    this.sql.exec(
      "INSERT INTO members (id, token_hash, name, booth, medium, instagram, role, created, last_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, await sha256(token), name, booth, medium, instagram, role, Date.now(), Date.now()
    );
    return { member: this.member(id), token };
  }

  async join(body) {
    const name = clean(body.name, LIMITS.name);
    if (!name) return err("Add your name.");
    const count = this.sql.exec("SELECT COUNT(*) AS n FROM members WHERE removed = 0").one().n;
    if (count >= 200) return err("This show is full.", 403);
    const { member, token } = await this.createMember({ name, booth: clean(body.booth, LIMITS.booth), medium: clean(body.medium, LIMITS.medium), instagram: cleanInstagram(body.instagram) });
    const { msg } = this.insertMessage({
      channel: "group", sender: "system", kind: "system",
      body: `${name}${member.booth ? ` (Booth ${member.booth})` : ""} joined the show.`,
    });
    this.notify(msg, this.show());
    return json({ code: this.code, token, me: this.publicMember(member) });
  }

  async addMember(body) {
    const name = clean(body.name, LIMITS.name);
    if (!name) return err("Add a name.");
    const role = body.role === "director" ? "director" : "artist";
    const { member, token } = await this.createMember({ name, booth: clean(body.booth, LIMITS.booth), medium: clean(body.medium, LIMITS.medium), instagram: cleanInstagram(body.instagram), role });
    return json({ member: this.publicMember(member), token });
  }

  async relink(body) {
    const m = this.member(body.id);
    if (!m) return err("That person isn't in this show.", 404);
    const token = newToken();
    this.sql.exec("UPDATE members SET token_hash = ? WHERE id = ?", await sha256(token), m.id);
    // Old devices are signed out, so close their live connections.
    for (const ws of this.ctx.getWebSockets(m.id)) try { ws.close(4001, "signed out"); } catch {}
    return json({ token });
  }

  removeMember(me, body) {
    const m = this.member(body.id);
    if (!m) return err("That person isn't in this show.", 404);
    if (m.id === me.id) return err("You can't remove yourself.");
    this.sql.exec("UPDATE members SET removed = 1, token_hash = NULL WHERE id = ?", m.id);
    this.sql.exec("DELETE FROM subs WHERE principal = ?", m.id);
    for (const ws of this.ctx.getWebSockets(m.id)) try { ws.close(4001, "removed"); } catch {}
    return json({ ok: true });
  }

  updateShow(show, body) {
    const next = { ...show };
    if (body.name !== undefined) next.name = clean(body.name, LIMITS.name) || show.name;
    if (body.venue !== undefined) next.venue = clean(body.venue, LIMITS.venue);
    if (body.dates !== undefined) next.dates = clean(body.dates, LIMITS.dates);
    if (body.artistsPost !== undefined) next.artistsPost = !!body.artistsPost;
    // The last day of the show and its time zone, so follow-up goes out the morning after.
    if (body.ends !== undefined) next.ends = /^\d{4}-\d{2}-\d{2}$/.test(String(body.ends)) ? String(body.ends) : "";
    if (body.tz !== undefined) { try { new Intl.DateTimeFormat("en-US", { timeZone: String(body.tz) }); next.tz = String(body.tz).slice(0, 60); } catch {} }
    if (body.autoFollowup !== undefined) next.autoFollowup = !!body.autoFollowup;
    if (body.commission !== undefined) { const c = Number(body.commission); next.commission = Number.isFinite(c) && c > 0 ? Math.min(50, Math.round(c * 10) / 10) : 0; }
    this.kvSet("show", next);
    this.pokeSync(this.sql.exec("SELECT id FROM members WHERE removed = 0").toArray().map((r) => r.id));
    return this.scheduleAlarm().then(() => json({ show: this.showInfo(next) }));
  }

  updateMe(me, body) {
    const name = body.name !== undefined ? clean(body.name, LIMITS.name) || me.name : me.name;
    const booth = body.booth !== undefined ? clean(body.booth, LIMITS.booth) : me.booth;
    const medium = body.medium !== undefined ? clean(body.medium, LIMITS.medium) : me.medium;
    const instagram = body.instagram !== undefined ? cleanInstagram(body.instagram) : me.instagram;
    const phone = body.phone !== undefined ? clean(body.phone, LIMITS.phone) : me.phone;
    const email = body.email !== undefined ? clean(body.email, LIMITS.email) : me.email;
    const bio = body.bio !== undefined ? clean(body.bio, LIMITS.bio) : me.bio || "";
    // The artist's collector circle sign-up (Art-Talk-Back#70): an https link, shown in the Follow sheet.
    let circleUrl = me.circle_url || "";
    if (body.circleUrl !== undefined) {
      circleUrl = cleanCircleUrl(body.circleUrl);
      if (circleUrl === null) return err("Use a full https:// link for your collector circle.");
    }
    const priv = body.private !== undefined ? (body.private ? 1 : 0) : me.private || 0;
    let photo = me.photo || "";
    if (body.photo !== undefined) {
      const id = String(body.photo || "");
      if (!id) photo = "";
      else if (/^[A-Za-z0-9]{16,40}$/.test(id) && this.sql.exec("SELECT COUNT(*) AS n FROM images WHERE id = ? AND owner = ?", id, me.id).one().n) photo = id;
      else return err("That photo couldn't be used.");
    }
    const flag = (k, cur) => (body[k] !== undefined ? (body[k] ? 1 : 0) : cur || 0);
    this.sql.exec("UPDATE members SET name = ?, booth = ?, medium = ?, instagram = ?, phone = ?, email = ?, bio = ?, circle_url = ?, photo = ?, private = ?, private_stats = ?, share_stats = ?, share_sales = ? WHERE id = ?",
      name, booth, medium, instagram, phone, email, bio, circleUrl, photo, priv, flag("privateStats", me.private_stats), flag("shareStats", me.share_stats), flag("shareSales", me.share_sales), me.id);
    // Everyone's member list refreshes, so a new name, photo or privacy setting shows right away.
    for (const ws of this.ctx.getWebSockets()) { const a = ws.deserializeAttachment() || {}; if (a.p && a.p.startsWith("m") && a.p !== me.id) try { ws.send(JSON.stringify({ t: "sync" })); } catch {} }
    return json({ me: this.publicMember(this.member(me.id)) });
  }

  visibleWhere() {
    return `(channel IN ('group', 'ann') OR (channel LIKE 'dm:%' AND instr(channel, ?1) > 0)
             OR channel IN (SELECT 'buy:' || id FROM buyers WHERE artist_id = ?1)
             OR channel IN (SELECT 'g:' || group_id FROM group_members WHERE member_id = ?1))`;
  }

  sync(me, since, show, rsince = 0) {
    const rows = this.sql
      .exec(`SELECT * FROM messages WHERE seq > ?2 AND ${this.visibleWhere()} ORDER BY seq DESC LIMIT 600`, me.id, since)
      .toArray()
      .reverse();
    const lastSeq = this.maxSeq();
    const rx = this.sql.exec(`SELECT seq, who, emoji, rseq FROM reactions WHERE rseq > ?2 AND ${this.visibleWhere()} ORDER BY rseq LIMIT 3000`, me.id, rsince).toArray();
    this.sql.exec("UPDATE members SET seen_seq = MAX(seen_seq, ?), last_active = ? WHERE id = ?", lastSeq, Date.now(), me.id);
    const members = this.sql
      .exec("SELECT * FROM members WHERE removed = 0 ORDER BY role = 'director' DESC, booth, name")
      .toArray()
      .map((m) => this.publicMember(m, me));
    const buyers = this.sql
      .exec("SELECT * FROM buyers WHERE artist_id = ? ORDER BY created", me.id)
      .toArray()
      .map((b) => this.publicBuyer(b, true));
    // Delivery counts for announcements: how many artists' apps have fetched each one.
    const artists = this.sql.exec("SELECT id, seen_seq FROM members WHERE removed = 0 AND role = 'artist'").toArray();
    const annRows = this.sql.exec("SELECT seq FROM messages WHERE channel = 'ann' ORDER BY seq DESC LIMIT 40").toArray();
    const delivered = {};
    for (const a of annRows) delivered[a.seq] = artists.filter((x) => x.seen_seq >= a.seq).length;
    return json({
      me: this.publicMember(this.member(me.id)),
      show: this.showInfo(show),
      members,
      groups: this.groupsFor(me.id),
      reactions: rx.map((r) => ({ seq: r.seq, who: r.who, e: r.emoji })),
      // If there were more than one page of reactions, the next sync picks up where this one stopped.
      rseq: rx.length === 3000 ? rx[rx.length - 1].rseq : this.kvGet("rseq") || 0,
      buyers,
      messages: rows.map((r) => this.rowToMsg(r)),
      lastSeq,
      truncated: since > 0 && rows.length >= 600,
      gallery: this.gallery(me.id),
      comments: me.role === "artist" || this.gallery(me.id).pieces.length ? this.commentsOnMine(me.id) : [],
      held: me.role === "director" ? this.heldComments() : undefined,
      ann: { artists: artists.length, delivered },
    });
  }

  photoMeta(body) {
    const id = body.meta && typeof body.meta.img === "string" ? body.meta.img : "";
    if (!id || !/^[A-Za-z0-9]{16,40}$/.test(id)) return null;
    const row = this.sql.exec("SELECT id, type FROM images WHERE id = ?", id).toArray()[0];
    return row ? { img: row.id } : null;
  }

  async send(me, body, show) {
    if (this.floodCheck(me.id)) return err("You're sending very fast. It'll go through in a moment.", 429);
    const text = clean(body.body, LIMITS.body);
    const channel = String(body.channel || "");
    let kind = "text";
    let meta = this.photoMeta(body);
    const hasContent = !!text || !!meta;
    if (channel === "ann") {
      if (me.role !== "director") return err("Only the show director can post announcements.", 403);
      if (!text) return err("Write the announcement first.");
      kind = "ann";
      meta = { ...(meta || {}), urgent: !!(body.meta && body.meta.urgent), visitors: !!(body.meta && body.meta.visitors) };
    } else if (channel === "group") {
      if (show.artistsPost === false && me.role !== "director") return err("Only the show director posts in the Show chat.", 403);
      if (body.kind === "ref") {
        const to = this.member(body.meta && body.meta.to);
        if (!to) return err("Pick who the buyer should go see.");
        kind = "ref";
        meta = { to: to.id, status: clean(body.meta.status, 40) };
      } else if (!hasContent) return err("Empty message.");
    } else if (channel.startsWith("g:")) {
      if (!this.inGroup(channel.slice(2), me.id)) return err("You're not in that group.", 403);
      if (!hasContent) return err("Empty message.");
    } else if (channel.startsWith("dm:")) {
      const ids = channel.slice(3).split(":");
      if (ids.length !== 2 || !ids.includes(me.id)) return err("You can't post there.", 403);
      const other = ids[0] === me.id ? ids[1] : ids[0];
      if (!this.member(other) || ids[0] > ids[1]) return err("You can't post there.", 403);
      if (body.kind === "ref") {
        // A buyer referral goes to the artist in your one-to-one chat with them.
        if (!body.meta || body.meta.to !== other) return err("Pick who the buyer should go see.");
        kind = "ref";
        meta = { to: other, status: clean(body.meta.status, 40) };
      } else if (!hasContent) return err("Empty message.");
    } else if (channel.startsWith("buy:")) {
      const b = this.buyer(channel.slice(4));
      if (!b || b.artist_id !== me.id) return err("You can't post there.", 403);
      if (!hasContent) return err("Empty message.");
    } else {
      return err("You can't post there.", 403);
    }
    const before = this.maxSeq();
    const { msg } = this.insertMessage({ id: body.id, channel, sender: me.id, kind, body: text, meta });
    if (msg.seq > before) this.notify(msg, show);
    this.sql.exec("UPDATE members SET last_active = ? WHERE id = ?", Date.now(), me.id);
    return json({ message: msg });
  }

  // ---------- site pings (Art-Talk-Back#71): the artist's site rings through to their phone ----------
  async pingKey(me, body) {
    if (me.role === "director") return err("Site pings are for artists.", 403);
    if (body && body.off) {
      this.sql.exec("UPDATE members SET ping_hash = '' WHERE id = ?", me.id);
      return json({ url: "" });
    }
    const k = newToken();
    this.sql.exec("UPDATE members SET ping_hash = ? WHERE id = ?", await sha256("ping:" + k), me.id);
    // Shown once: only its hash is kept. Making a new one stops the old one working.
    return json({ url: `${this.origin}/api/show/${this.code}/ping?k=${k}` });
  }
  async sitePing(k, body) {
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(String(k || ""))) return err("Not found", 404);
    const m = this.sql.exec("SELECT id FROM members WHERE ping_hash = ? AND removed = 0", await sha256("ping:" + k)).toArray()[0];
    if (!m) return err("Not found", 404);
    const day = Math.floor(Date.now() / 86_400_000);
    const log = this.kvGet("pings") || {};
    const n = log.day === day ? log.n : 0;
    if (n >= 40) return err("That's enough pings for today.", 429);
    this.kvSet("pings", { day, n: n + 1 });
    const title = clean(body && body.title, 100) || "Ping from your site";
    const text = clean(body && body.body, 300) || "Someone hopes for a quick reply.";
    await this.pushTo([m.id], () => ({ title, body: text, url: `/s/${this.code}`, tag: "ping-" + Date.now(), urgent: true }));
    return json({ ok: true });
  }

  // ---------- buyers (no account: the QR page gets a private token kept in their browser) ----------
  artistInfo(id, show) {
    const a = this.member(id);
    if (!a) return err("This artist isn't in the show chat any more.", 404);
    return json({ artist: this.publicMember(a), show: this.showInfo(show), gallery: this.publicGallery(a.id) });
  }

  async buyerStart(body, show) {
    const artist = this.member(body.artist);
    if (!artist) return err("This artist isn't in the show chat any more.", 404);
    const text = clean(body.body, LIMITS.body);
    if (!text) return err("Write a message first.");
    // A resend after a dropped connection gets the same conversation back instead of a duplicate.
    const prior = body.id ? this.sql.exec("SELECT channel FROM messages WHERE id = ?", clean(body.id, 40)).toArray()[0] : null;
    if (prior && prior.channel.startsWith("buy:")) {
      const b = this.buyer(prior.channel.slice(4));
      if (b && b.artist_id === artist.id) {
        const m = this.sql.exec("SELECT * FROM messages WHERE id = ?", clean(body.id, 40)).one();
        return json({ token: b.link_key, buyer: this.publicBuyer(b), message: this.rowToMsg(m) });
      }
    }
    const now = Date.now();
    this.buyerStarts = this.buyerStarts.filter((t) => now - t < 60000);
    if (this.buyerStarts.length > 150) return err("Too many new messages right now. Try again in a minute.", 429);
    this.buyerStarts.push(now);
    const total = this.sql.exec("SELECT COUNT(*) AS n FROM buyers").one().n;
    if (total > 5000) return err("This show can't take more visitor messages.", 403);
    const id = newBuyerId();
    const token = newToken();
    this.sql.exec(
      "INSERT INTO buyers (id, token_hash, name, phone, email, artist_id, created, last_active, link_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, await sha256(token), clean(body.name, LIMITS.name), clean(body.phone, LIMITS.phone), clean(body.email, LIMITS.email),
      artist.id, now, now, token
    );
    const { msg } = this.insertMessage({ id: body.id, channel: "buy:" + id, sender: id, kind: "text", body: text, meta: this.pieceMeta(artist.id, body) });
    this.notify(msg, show);
    return json({ token, buyer: this.publicBuyer(this.buyer(id)), message: msg });
  }

  buyerSync(p, since, show) {
    const b = this.buyer(p.id);
    const artist = this.member(b.artist_id);
    const rows = this.sql.exec("SELECT * FROM messages WHERE channel = ? AND seq > ? ORDER BY seq", "buy:" + b.id, since).toArray();
    this.sql.exec("UPDATE buyers SET last_active = ? WHERE id = ?", Date.now(), b.id);
    return json({
      buyer: this.publicBuyer(b),
      artist: artist ? this.publicMember(artist) : null,
      gallery: artist ? this.gallery(artist.id) : null,
      reactions: this.reactionsIn("buy:" + b.id),
      show: this.showInfo(show),
      messages: rows.map((r) => this.rowToMsg(r)),
      lastSeq: this.maxSeq(),
    });
  }

  buyerSend(p, body, show) {
    if (this.floodCheck(p.id)) return err("You're sending very fast. It'll go through in a moment.", 429);
    const b = this.buyer(p.id);
    if (!this.member(b.artist_id)) return err("This artist isn't in the show chat any more.", 404);
    const text = clean(body.body, LIMITS.body);
    const photo = this.photoMeta(body);
    if (!text && !photo) return err("Write a message first.");
    const pm = this.pieceMeta(b.artist_id, body);
    const meta = photo || pm ? { ...(photo || {}), ...(pm || {}) } : null;
    const before = this.maxSeq();
    const { msg } = this.insertMessage({ id: body.id, channel: "buy:" + b.id, sender: b.id, kind: "text", body: text, meta });
    if (msg.seq > before) this.notify(msg, show);
    return json({ message: msg });
  }

  buyerUpdate(p, body) {
    const b = this.buyer(p.id);
    const name = body.name !== undefined ? clean(body.name, LIMITS.name) : b.name;
    const phone = body.phone !== undefined ? clean(body.phone, LIMITS.phone) : b.phone;
    const email = body.email !== undefined ? clean(body.email, LIMITS.email) : b.email;
    this.sql.exec("UPDATE buyers SET name = ?, phone = ?, email = ? WHERE id = ?", name, phone, email, b.id);
    const updated = this.buyer(b.id);
    // Let the artist's open app refresh the contact details.
    for (const ws of this.ctx.getWebSockets(b.artist_id)) try { ws.send(JSON.stringify({ t: "sync" })); } catch {}
    return json({ buyer: this.publicBuyer(updated) });
  }

  // ---------- live updates and notifications ----------
  ws(req, p) {
    if (req.headers.get("Upgrade") !== "websocket") return err("Expected a WebSocket", 426);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [p.id]);
    server.serializeAttachment({ p: p.id, vis: true });
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, data) {
    try {
      const m = JSON.parse(data);
      if (m.t === "vis") ws.serializeAttachment({ ...(ws.deserializeAttachment() || {}), vis: !!m.v });
      else if (m.t === "typing") this.typing(ws, m);
    } catch {}
  }
  // "Someone is typing" dots: passed straight to the others in that chat, never stored.
  typing(ws, m) {
    const a = ws.deserializeAttachment() || {};
    const ch = typeof m.ch === "string" ? m.ch.slice(0, 120) : "";
    if (!a.p || !ch || ch === "ann") return;
    const p = { type: a.p.startsWith("b") ? "buyer" : "member", id: a.p };
    if (!this.canSee(p, ch)) return;
    if (ch === "group" && p.type === "member") {
      const show = this.kvGet("show") || {};
      const me = this.member(p.id);
      if (show.artistsPost === false && (!me || me.role !== "director")) return;
    }
    const people = new Set(this.participants(ch));
    people.delete(a.p);
    const payload = JSON.stringify({ t: "typing", ch, who: a.p, stop: !!m.stop });
    for (const other of this.ctx.getWebSockets()) { const b = other.deserializeAttachment() || {}; if (people.has(b.p)) try { other.send(payload); } catch {} }
  }
  webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code); } catch {}
  }
  webSocketError() {}

  recipients(msg) {
    const ch = msg.ch;
    if (ch.startsWith("g:")) return this.groupMemberIds(ch.slice(2)).filter((id) => id !== msg.from);
    if (ch === "group" || ch === "ann") {
      return this.sql.exec("SELECT id FROM members WHERE removed = 0").toArray().map((r) => r.id).filter((id) => id !== msg.from);
    }
    if (ch.startsWith("dm:")) return ch.slice(3).split(":").filter((id) => id !== msg.from);
    if (ch.startsWith("buy:")) {
      const b = this.buyer(ch.slice(4));
      return b ? [b.id, b.artist_id].filter((id) => id !== msg.from) : [];
    }
    return [];
  }

  notify(msg, show) {
    const recipients = this.recipients(msg);
    const targets = new Set([...recipients, msg.from]);
    const visible = new Set();
    const payload = JSON.stringify({ t: "msg", m: msg });
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() || {};
      if (!targets.has(att.p)) continue;
      try { ws.send(payload); if (att.vis) visible.add(att.p); } catch {}
    }
    const pushTo = recipients.filter((id) => !visible.has(id));
    // An announcement the director also sent to visitors reaches every visitor who turned on show news.
    if (msg.ch === "ann" && msg.meta && msg.meta.visitors) pushTo.push(...this.sql.exec("SELECT DISTINCT principal FROM subs WHERE principal LIKE 'v%'").toArray().map((r) => r.principal));
    if (pushTo.length) this.ctx.waitUntil(this.push(msg, pushTo, show));
    if (mailReady(this.env)) this.ctx.waitUntil(this.mailFor(msg, show, visible).catch((e) => console.warn("mail", String(e))));
    if (ownerMailReady(this.env)) this.ctx.waitUntil(this.mailOwner(msg, show).catch((e) => console.warn("owner mail", String(e))));
  }

  // ---------- owner copy: buyer messages and carry-on requests go to OWNER_EMAIL ----------
  async mailOwner(msg, show) {
    if (!msg.ch.startsWith("buy:") || msg.from !== msg.ch.slice(4)) return;
    if (msg.kind !== "text" && msg.kind !== "move") return;
    const b = this.buyer(msg.from);
    const artist = b && this.member(b.artist_id);
    if (!b || !artist) return;
    // Every carry-on request is sent; ordinary messages at most once per buyer every 5 minutes.
    if (msg.kind === "text" && this.mailThrottled("o:" + b.id, 5 * 60e3)) return;
    const who = b.name || "A buyer";
    const at = `${artist.name}${artist.booth ? ` (Booth ${artist.booth})` : ""}`;
    const contact = [b.phone ? `Phone: ${b.phone}` : "", b.email ? `Email: ${b.email}` : ""].filter(Boolean);
    const move = msg.kind === "move" ? msg.meta.to : "";
    const rows = move
      ? this.sql.exec("SELECT * FROM messages WHERE channel = ? ORDER BY seq", msg.ch).toArray()
      : this.sql.exec("SELECT * FROM messages WHERE channel = ? AND seq <= ? ORDER BY seq DESC LIMIT 6", msg.ch, msg.seq).toArray().reverse();
    const tel = b.phone.replace(/[^\d+]/g, "");
    const intro = move === "text"
      ? `${who} asked ${at} to text them${b.phone ? ` at ${b.phone}` : ", but didn't leave a phone number"}.`
      : move === "email"
        ? `${who} asked ${at} to carry on by email${b.email ? ` at ${b.email}` : ""}.`
        : move === "instagram"
          ? `${who} is carrying on with ${at} on Instagram.`
          : `${who} messaged ${at} from the QR card at ${show.name}.`;
    const m = renderMail({
      intro,
      blocks: this.mailBlocks(rows, b, artist),
      cta: tel ? `Text ${who}` : "",
      ctaUrl: tel ? `sms:${tel}` : "",
      footer: [...contact, `Show: ${show.name} (code ${this.code})`],
    });
    const subject = move ? `${who} wants ${move === "text" ? "a text" : move === "email" ? "an email" : "Instagram"} · ${artist.name}` : `Buyer message for ${artist.name}`;
    await sendMail(this.env, { owner: true, subject, ...m, replyTo: b.email, tag: move ? "owner-move" : "owner-msg" });
  }

  // ---------- automatic email (only when RESEND_API_KEY and MAIL_FROM are set) ----------
  buyerLink(b) {
    return `${this.origin}/b/${this.code}/${b.artist_id}?k=${b.link_key}`;
  }
  mailBlocks(rows, b, artist) {
    return rows
      .filter((r) => r.kind === "text")
      .map((r) => {
        const meta = r.meta ? JSON.parse(r.meta) : null;
        return {
          who: r.sender === artist.id ? artist.name : b.name || "You",
          text: (meta && meta.piece ? `About ${meta.piece}: ` : "") + (r.body || ""),
          img: meta && (meta.img || meta.pimg) ? `${this.origin}/api/show/${this.code}/img/${meta.img || meta.pimg}` : "",
        };
      });
  }
  hasPush(id) {
    return this.sql.exec("SELECT COUNT(*) AS n FROM subs WHERE principal = ?", id).one().n > 0;
  }
  // At most one email per key in the window, so a quick back-and-forth doesn't flood an inbox.
  mailThrottled(key, ms) {
    const last = this.kvGet("mail:" + key) || 0;
    if (Date.now() - last < ms) return true;
    this.kvSet("mail:" + key, Date.now());
    return false;
  }
  async mailFor(msg, show, visible) {
    const env = this.env;
    const where = (a) => [a.booth ? `Booth ${a.booth}` : "", show.name].filter(Boolean).join(", ");
    const first = (n) => String(n || "the artist").split(/\s+/)[0];
    const jobs = [];

    if (msg.ch.startsWith("buy:")) {
      const b = this.buyer(msg.ch.slice(4));
      const artist = b && this.member(b.artist_id);
      if (!b || !artist) return;
      const link = this.buyerLink(b);
      const artistLink = `${this.origin}/s/${this.code}#buy:${b.id}`;
      const thisRow = this.sql.exec("SELECT * FROM messages WHERE seq = ?", msg.seq).toArray();

      if (msg.from === artist.id && msg.kind === "text" && b.email && !visible.has(b.id)) {
        // The artist replied and the buyer isn't looking at the page: email the reply.
        const m = renderMail({
          intro: `${artist.name} (${where(artist)}) replied to your message:`,
          blocks: this.mailBlocks(thisRow, b, artist),
          cta: "Open the conversation",
          ctaUrl: link,
          footer: [artist.email ? `Reply to this email to reach ${first(artist.name)} directly, or keep chatting at the link.` : "Keep chatting at the link. Replies to this email aren't read."],
        });
        jobs.push(sendMail(env, { to: b.email, subject: `${artist.name} replied`, ...m, replyTo: artist.email, tag: "reply" }));
      }

      if (msg.from === b.id) {
        const count = this.sql.exec("SELECT COUNT(*) AS n FROM messages WHERE channel = ? AND kind = 'text'", msg.ch).one().n;
        if (msg.kind === "text" && count === 1 && b.email) {
          // First message: give the buyer their private link so they can always get back to the chat.
          const m = renderMail({
            intro: `Your message reached ${artist.name} (${where(artist)}). Their reply will come to this email, and you can keep chatting at your private link.`,
            blocks: this.mailBlocks(thisRow, b, artist),
            cta: "Open the conversation",
            ctaUrl: link,
            footer: ["This link is private to you. Keep it to come back to the conversation."],
          });
          jobs.push(sendMail(env, { to: b.email, subject: `Your message to ${artist.name}`, ...m, replyTo: artist.email, tag: "confirm" }));
        }
        if (msg.kind === "move" && msg.meta && msg.meta.to === "email") {
          const rows = msg.meta.all
            ? this.sql.exec("SELECT * FROM messages WHERE channel = ? ORDER BY seq", msg.ch).toArray()
            : this.sql.exec("SELECT * FROM messages WHERE channel = ? AND kind = 'text' ORDER BY seq DESC LIMIT 1", msg.ch).toArray();
          const blocks = this.mailBlocks(rows, b, artist);
          if (b.email) {
            const m = renderMail({
              intro: `Here's your conversation with ${artist.name} (${where(artist)}).${artist.email ? ` Reply to this email to carry on with ${first(artist.name)} directly.` : ""}`,
              blocks, cta: "Open the conversation", ctaUrl: link,
              footer: artist.email ? [] : [`${first(artist.name)} will reply by email.`],
            });
            jobs.push(sendMail(env, { to: b.email, subject: `Your conversation with ${artist.name}`, ...m, replyTo: artist.email, tag: "move" }));
          }
          if (artist.email) {
            const m = renderMail({
              intro: `${b.name || "A buyer"} from your QR card asked to carry on by email.${b.email ? " Reply to this email to answer them directly." : " They didn't leave an email, so reply in Show Chat."}`,
              blocks, cta: "Open in Show Chat", ctaUrl: artistLink,
            });
            jobs.push(sendMail(env, { to: artist.email, subject: `${b.name || "A buyer"} wants to carry on by email`, ...m, replyTo: b.email, tag: "move-artist" }));
          }
        } else if (artist.email && !visible.has(artist.id) && !this.hasPush(artist.id) && !this.mailThrottled("a:" + b.id, 10 * 60e3)) {
          // The artist has no app alerts set up: email them about the buyer instead.
          const m = renderMail({
            intro: msg.kind === "move" ? `${b.name || "A buyer"} from your QR card wants to carry on by ${msg.meta.to === "text" ? "text" : msg.meta.to}.` : `${b.name || "A buyer"} sent you a message from your QR card:`,
            blocks: this.mailBlocks(thisRow, b, artist),
            cta: "Reply in Show Chat",
            ctaUrl: artistLink,
            footer: [b.email ? "Reply to this email to answer them by email instead." : "Turn on alerts in Show Chat to get these on your phone."],
          });
          jobs.push(sendMail(env, { to: artist.email, subject: `Buyer message from ${b.name || "your QR card"}`, ...m, replyTo: b.email, tag: "artist-alert" }));
        }
      }
    } else if ((msg.kind === "ref" && msg.meta && msg.meta.to) || (msg.ch === "ann" && msg.meta && msg.meta.urgent)) {
      // Time-sensitive: email artists who can't get app alerts.
      const ids = msg.kind === "ref" ? [msg.meta.to] : this.recipients(msg);
      const sender = this.member(msg.from);
      for (const id of ids) {
        const a = this.member(id);
        if (!a || !a.email || visible.has(id) || this.hasPush(id)) continue;
        const isRef = msg.kind === "ref";
        const m = renderMail({
          intro: isRef ? `${sender ? sender.name : "Another artist"}${sender && sender.booth ? ` (Booth ${sender.booth})` : ""} is sending a buyer your way.` : `Urgent announcement from ${show.name}:`,
          blocks: msg.body ? [{ who: sender ? sender.name : show.name, text: msg.body + (isRef && msg.meta.status ? ` · ${msg.meta.status}` : "") }] : [],
          cta: "Open Show Chat",
          ctaUrl: `${this.origin}/s/${this.code}#group`,
          footer: ["Turn on alerts in Show Chat to get these on your phone."],
        });
        jobs.push(sendMail(env, { to: a.email, subject: isRef ? "Buyer heading your way" : `Urgent: ${show.name}`, ...m, tag: isRef ? "ref" : "ann" }));
      }
    }
    await Promise.allSettled(jobs);
  }

  pushContent(msg, to, show) {
    const sender = msg.from.startsWith("b") ? this.buyer(msg.from) : this.member(msg.from);
    const senderName = sender ? sender.name || "A visitor" : "Show Chat";
    const base = `/s/${this.code}`;
    const snip = (s) => (s.length > 140 ? s.slice(0, 137) + "…" : s);
    if (msg.kind === "system") {
      // Being started or added to a group gets an alert; other group notes and show notes don't.
      if (!msg.ch.startsWith("g:") || !msg.meta || !msg.meta.push || to === msg.meta.by) return null;
      const g = this.group(msg.ch.slice(2));
      return { title: g ? g.name : "New group", body: snip(msg.body), url: base + "#" + msg.ch, tag: msg.ch };
    }
    if (!msg.body && msg.meta && msg.meta.img) msg = { ...msg, body: "Sent a photo" };
    if (msg.kind === "move") return { title: `${senderName} moved to ${msg.meta.to === "text" ? "text" : msg.meta.to}`, body: snip(msg.body), url: base + "#" + msg.ch, tag: "buy-" + msg.ch.slice(4), urgent: true };
    if (msg.ch === "ann") {
      if (to.startsWith("v")) return { title: show.name, body: snip(msg.body), url: `/v/${this.code}#news`, tag: "ann-" + msg.seq, urgent: !!(msg.meta && msg.meta.urgent) };
      return { title: (msg.meta && msg.meta.urgent ? "Urgent: " : "Announcement: ") + show.name, body: snip(msg.body), url: base + "#group", tag: "ann-" + msg.seq, urgent: !!(msg.meta && msg.meta.urgent) };
    }
    if (msg.kind === "ref") {
      const target = this.member(msg.meta.to);
      if (to === msg.meta.to) {
        const from = sender && sender.booth ? `${senderName} (Booth ${sender.booth})` : senderName;
        return { title: "Buyer heading your way", body: snip(`From ${from}: ${msg.body || "A buyer is coming to see you."}${msg.meta.status ? " · " + msg.meta.status : ""}`), url: base + "#dm:" + msg.from, tag: "ref-" + msg.seq, urgent: true };
      }
      return { title: show.name, body: snip(`${senderName} sent a buyer to ${target ? target.name : "another artist"}`), url: base + "#chats", tag: "ref" };
    }
    if (msg.ch.startsWith("g:")) {
      const g = this.group(msg.ch.slice(2));
      return { title: `${senderName} · ${g ? g.name : "Group"}`, body: snip(msg.body), url: base + "#" + msg.ch, tag: msg.ch };
    }
    if (msg.ch === "group") return { title: `${senderName} · ${show.name}`, body: snip(msg.body), url: base + "#group", tag: "group" };
    if (msg.ch.startsWith("dm:")) return { title: senderName, body: snip(msg.body), url: base + "#dm:" + msg.from, tag: "dm-" + msg.from };
    if (msg.ch.startsWith("buy:")) {
      const buyerId = msg.ch.slice(4);
      if (to === buyerId) {
        const b = this.buyer(buyerId);
        return { title: `${senderName} replied`, body: snip(msg.body), url: `/b/${this.code}/${b.artist_id}`, tag: "reply" };
      }
      return { title: `Buyer message: ${senderName}`, body: snip((msg.meta && msg.meta.piece ? `About ${msg.meta.piece}: ` : "") + msg.body), url: base + "#buy:" + buyerId, tag: "buy-" + buyerId, urgent: true };
    }
    return null;
  }

  async push(msg, ids, show) {
    return this.pushTo(ids, (id) => this.pushContent(msg, id, show));
  }
  // contentFor(id) gives the alert for one person, or null to skip them.
  async pushTo(ids, contentFor) {
    let vapid;
    try { vapid = await this.vapid(); } catch (e) { console.error("vapid", e); return; }
    const subject = this.origin.startsWith("https://") ? this.origin : "mailto:alerts@example.com";
    const jobs = [];
    for (const id of ids) {
      const content = contentFor(id);
      if (!content) continue;
      const subs = this.sql.exec("SELECT endpoint, data FROM subs WHERE principal = ?", id).toArray();
      for (const s of subs) {
        jobs.push(
          sendPush(JSON.parse(s.data), content, vapid, subject, { urgency: content.urgent ? "high" : "normal" })
            .then((status) => {
              if (status === 404 || status === 410) this.sql.exec("DELETE FROM subs WHERE endpoint = ?", s.endpoint);
              else if (status >= 400) console.warn("push status", status, new URL(s.endpoint).host);
            })
            .catch((e) => console.warn("push failed", String(e)))
        );
      }
    }
    await Promise.allSettled(jobs);
  }

  // ---------- groups: only the people the creator adds ----------
  group(id) {
    return this.sql.exec("SELECT * FROM groups WHERE id = ?", String(id || "")).toArray()[0] || null;
  }
  groupMemberIds(id) {
    return this.sql.exec("SELECT gm.member_id AS id FROM group_members gm JOIN members m ON m.id = gm.member_id WHERE gm.group_id = ? AND m.removed = 0 ORDER BY gm.added", id).toArray().map((r) => r.id);
  }
  inGroup(id, memberId) {
    return this.sql.exec("SELECT COUNT(*) AS n FROM group_members WHERE group_id = ? AND member_id = ?", String(id || ""), memberId).one().n > 0;
  }
  groupsFor(memberId) {
    return this.sql.exec("SELECT g.* FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.member_id = ? ORDER BY g.created", memberId).toArray()
      .map((g) => ({ id: g.id, name: g.name, creator: g.creator, created: g.created, members: this.groupMemberIds(g.id) }));
  }
  // Tell open apps to refresh their group lists (people added, removed, renamed).
  pokeSync(ids) {
    const set = new Set(ids);
    for (const ws of this.ctx.getWebSockets()) { const a = ws.deserializeAttachment() || {}; if (set.has(a.p)) try { ws.send(JSON.stringify({ t: "sync" })); } catch {} }
  }
  groupNote(gid, body, show, by, push = false) {
    // by: who did it, so their own phone doesn't count it as unread; push: tell the others with an alert.
    const { msg } = this.insertMessage({ channel: "g:" + gid, sender: "system", kind: "system", body, meta: { by, push } });
    this.notify(msg, show);
  }
  groupCreate(me, body, show) {
    const gid = typeof body.id === "string" && /^g[a-z0-9]{6,20}$/.test(body.id) ? body.id : "g" + newToken().slice(0, 12).toLowerCase();
    const existing = this.group(gid);
    if (existing) {
      if (!this.inGroup(gid, me.id)) return err("That group id is taken.", 409);
      return json({ group: this.groupsFor(me.id).find((g) => g.id === gid) });
    }
    const picked = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))].filter((id) => id !== me.id && this.member(id)).slice(0, 60);
    if (!picked.length) return err("Add at least one person to the group.");
    const count = this.sql.exec("SELECT COUNT(*) AS n FROM groups").one().n;
    if (count >= 500) return err("This show has too many groups.", 403);
    const names = picked.map((id) => this.member(id).name.split(/\s+/)[0]);
    const name = clean(body.name, LIMITS.group) || [me.name.split(/\s+/)[0], ...names].slice(0, 4).join(", ");
    const now = Date.now();
    this.sql.exec("INSERT INTO groups (id, name, creator, created) VALUES (?, ?, ?, ?)", gid, name, me.id, now);
    [me.id, ...picked].forEach((id, i) => this.sql.exec("INSERT OR IGNORE INTO group_members (group_id, member_id, added) VALUES (?, ?, ?)", gid, id, now + i));
    this.groupNote(gid, `${me.name} started ${name} with ${names.join(", ")}.`, show, me.id, true);
    return json({ group: this.groupsFor(me.id).find((g) => g.id === gid) });
  }
  groupMembers(me, body, show) {
    const g = this.group(body.id);
    if (!g || !this.inGroup(g.id, me.id)) return err("You're not in that group.", 403);
    if (g.creator !== me.id) return err(`Only ${this.member(g.creator) ? this.member(g.creator).name : "the person who started the group"} can add or remove people.`, 403);
    const before = this.groupMemberIds(g.id);
    const add = (Array.isArray(body.add) ? body.add : []).map(String).filter((id) => this.member(id) && !before.includes(id));
    const remove = (Array.isArray(body.remove) ? body.remove : []).map(String).filter((id) => id !== me.id && before.includes(id));
    if (before.length + add.length - remove.length > 61) return err("A group can have up to 61 people.");
    const now = Date.now();
    add.forEach((id, i) => this.sql.exec("INSERT OR IGNORE INTO group_members (group_id, member_id, added) VALUES (?, ?, ?)", g.id, id, now + i));
    for (const id of remove) this.sql.exec("DELETE FROM group_members WHERE group_id = ? AND member_id = ?", g.id, id);
    const nm = (ids) => ids.map((id) => this.member(id).name).join(", ");
    if (add.length) this.groupNote(g.id, `${me.name} added ${nm(add)}.`, show, me.id, true);
    if (remove.length) { this.groupNote(g.id, `${me.name} removed ${nm(remove)}.`, show, me.id); this.pokeSync(remove); }
    return json({ group: this.groupsFor(me.id).find((x) => x.id === g.id) });
  }
  groupRename(me, body, show) {
    const g = this.group(body.id);
    if (!g || !this.inGroup(g.id, me.id)) return err("You're not in that group.", 403);
    if (g.creator !== me.id) return err("Only the person who started the group can rename it.", 403);
    const name = clean(body.name, LIMITS.group);
    if (!name) return err("Give the group a name.");
    if (name !== g.name) { this.sql.exec("UPDATE groups SET name = ? WHERE id = ?", name, g.id); this.groupNote(g.id, `${me.name} renamed the group ${name}.`, show, me.id); }
    return json({ group: this.groupsFor(me.id).find((x) => x.id === g.id) });
  }
  groupLeave(me, body, show) {
    const g = this.group(body.id);
    if (!g || !this.inGroup(g.id, me.id)) return json({ ok: true });
    this.sql.exec("DELETE FROM group_members WHERE group_id = ? AND member_id = ?", g.id, me.id);
    const left = this.groupMemberIds(g.id);
    // If the person who started it leaves, the longest-standing member looks after it.
    if (g.creator === me.id && left.length) this.sql.exec("UPDATE groups SET creator = ? WHERE id = ?", left[0], g.id);
    this.groupNote(g.id, `${me.name} left the group.`, show, me.id);
    this.pokeSync([me.id]);
    return json({ ok: true });
  }

  // ---------- reactions: one per person per message, everyone in the chat sees them live ----------
  canSee(p, channel) {
    if (p.type === "buyer") return channel === "buy:" + p.id;
    if (channel === "ann" || channel === "group") return true;
    if (channel.startsWith("g:")) return this.inGroup(channel.slice(2), p.id);
    if (channel.startsWith("dm:")) return channel.slice(3).split(":").includes(p.id);
    if (channel.startsWith("buy:")) { const b = this.buyer(channel.slice(4)); return !!b && b.artist_id === p.id; }
    return false;
  }
  participants(channel) {
    if (channel === "ann" || channel === "group") return this.sql.exec("SELECT id FROM members WHERE removed = 0").toArray().map((r) => r.id);
    if (channel.startsWith("g:")) return this.groupMemberIds(channel.slice(2));
    if (channel.startsWith("dm:")) return channel.slice(3).split(":");
    if (channel.startsWith("buy:")) { const b = this.buyer(channel.slice(4)); return b ? [b.id, b.artist_id] : []; }
    return [];
  }
  react(p, body) {
    const seq = Number(body.seq);
    const e = body.e ? String(body.e) : "";
    if (e && !REACTIONS.includes(e)) return err("Pick a reaction.");
    const row = Number.isInteger(seq) ? this.sql.exec("SELECT seq, channel, kind FROM messages WHERE seq = ?", seq).toArray()[0] : null;
    if (!row || !this.canSee(p, row.channel)) return err("You can't react to that.", 403);
    if (row.kind === "system" || row.kind === "move") return err("You can't react to that.");
    if (this.floodCheck("r:" + p.id)) return err("Slow down a little. Try again in a moment.", 429);
    const rseq = (this.kvGet("rseq") || 0) + 1;
    this.kvSet("rseq", rseq);
    this.sql.exec("INSERT INTO reactions (seq, who, emoji, channel, rseq) VALUES (?, ?, ?, ?, ?) ON CONFLICT(seq, who) DO UPDATE SET emoji = excluded.emoji, rseq = excluded.rseq", seq, p.id, e, row.channel, rseq);
    const payload = JSON.stringify({ t: "react", seq, ch: row.channel, who: p.id, e, rseq });
    const people = new Set(this.participants(row.channel));
    for (const ws of this.ctx.getWebSockets()) { const a = ws.deserializeAttachment() || {}; if (people.has(a.p)) try { ws.send(payload); } catch {} }
    return json({ ok: true, seq, who: p.id, e, rseq });
  }
  reactionsIn(channel) {
    return this.sql.exec("SELECT seq, who, emoji FROM reactions WHERE channel = ? AND emoji != ''", channel).toArray().map((r) => ({ seq: r.seq, who: r.who, e: r.emoji }));
  }

  // ---------- the show's gallery feed and comments on pieces (Instagram style, public like the QR page) ----------
  publicComment(c, artistRow) {
    const kind = c.author === c.artist ? "artist" : c.author.startsWith("m") ? ((this.member(c.author) || {}).role === "director" ? "show" : "exhibitor") : "visitor";
    return { id: c.id, artist: c.artist, piece: c.piece, by: c.author, name: c.name || (kind === "artist" && artistRow ? artistRow.name : "Visitor"), kind, body: c.body, ts: c.ts };
  }
  commentRows(artist, piece, limit = 300) {
    return this.sql.exec("SELECT * FROM comments WHERE artist = ? AND piece = ? AND removed = 0 ORDER BY ts DESC LIMIT ?", artist, piece, limit).toArray().reverse();
  }
  feed(show) {
    const counts = new Map(this.sql.exec("SELECT artist, piece, COUNT(*) AS n FROM comments WHERE removed = 0 GROUP BY artist, piece").toArray().map((r) => [r.artist + "/" + r.piece, r.n]));
    const artists = {}, posts = [], rxs = new Map();
    for (const r of this.sql.exec("SELECT artist, piece, emoji, COUNT(*) AS n FROM piece_rx GROUP BY artist, piece, emoji").toArray()) {
      const k = r.artist + "/" + r.piece;
      if (!rxs.has(k)) rxs.set(k, {});
      rxs.get(k)[r.emoji] = r.n;
    }
    // The director can show their own work too, so the feed takes pieces from every member who posted some.
    for (const m of this.sql.exec("SELECT * FROM members WHERE removed = 0 AND role IN ('artist', 'director')").toArray()) {
      const g = this.publicGallery(m.id);
      if (!g.pieces.length) continue;
      const pm = this.publicMember(m);
      artists[m.id] = { id: pm.id, name: pm.name, booth: pm.booth, medium: pm.medium, photo: pm.photo, instagram: pm.instagram, bio: pm.bio };
      g.pieces.forEach((pc, i) => {
        const n = counts.get(m.id + "/" + pc.id) || 0;
        posts.push({ artist: m.id, piece: pc, comments: n, rx: rxs.get(m.id + "/" + pc.id) || {}, recent: n ? this.commentRows(m.id, pc.id, 2).map((c) => this.publicComment(c, m)) : [], order: g.updated * 100 + i });
      });
    }
    posts.sort((a, b) => b.order - a.order);
    return json({ show: this.showInfo(show), artists, posts: posts.slice(0, 300).map(({ order, ...p }) => p) });
  }
  commentsFor(artist, piece) {
    const a = this.member(artist);
    const pc = a ? this.galleryPiece(a.id, piece) : null;
    if (!pc) return err("That piece isn't listed any more.", 404);
    return json({ piece: pc, comments: this.commentRows(a.id, pc.id).map((c) => this.publicComment(c, a)) });
  }
  // Comments on an artist's own pieces, newest first, for their app.
  commentsOnMine(memberId) {
    const a = this.member(memberId);
    return this.sql.exec("SELECT * FROM comments WHERE artist = ? AND removed = 0 ORDER BY ts DESC LIMIT 100", memberId).toArray().map((c) => this.publicComment(c, a));
  }
  async comment(p, body, show, req) {
    const a = this.member(body.artist);
    const pc = a ? this.galleryPiece(a.id, body.piece) : null;
    if (!pc) return err("That piece isn't listed any more.", 404);
    const text = clean(body.body, LIMITS.comment);
    if (!text) return err("Write a comment first.");
    if (this.floodCheck("c:" + p.id)) return err("You're commenting very fast. Try again in a moment.", 429);
    const id = clean(body.id, 40) || crypto.randomUUID();
    const prior = this.sql.exec("SELECT * FROM comments WHERE id = ?", id).toArray()[0];
    if (prior) return prior.author === p.id ? json({ comment: this.publicComment(prior, a), held: prior.removed === HELD || undefined }) : err("Try that again.", 409);
    let name = "";
    if (p.type === "member") name = p.row.name;
    else if (p.type === "buyer") name = p.row.name || "";
    else name = clean(body.name, LIMITS.name) || p.row.name || "";
    if (!name) return err("Add your name so the artist knows who's commenting.");
    const total = this.sql.exec("SELECT COUNT(*) AS n FROM comments").one().n;
    if (total > 50000) return err("This show can't take more comments.", 403);

    // Guests (visitors and buyers, no account) pass three quiet checks; exhibitors and the director don't.
    let flag = "";
    if (p.type !== "member") {
      // 1. The bot trap: a field people never see. Bots that fill it are told it worked, and nothing is saved.
      if (clean(body.homepage, 200)) {
        console.warn("comment bot trap", p.id);
        return json({ comment: { id, artist: a.id, piece: pc.id, by: p.id, name, kind: "visitor", body: text, ts: Date.now() } });
      }
      // 2. The person check (Cloudflare Turnstile), once a day per phone, only when its keys are set.
      if (turnstileOn(this.env) && !this.humanOk(p.id)) {
        if (!body.turnstile) return json({ error: "Just a quick check that you're a person.", human: this.env.TURNSTILE_SITE_KEY }, 403);
        const ip = (req && req.headers.get("cf-connecting-ip")) || "";
        const v = await verifyTurnstile(this.env, clean(body.turnstile, 4096), ip);
        if (v === "fail") return json({ error: "We couldn't confirm you're a person. Try again.", human: this.env.TURNSTILE_SITE_KEY }, 403);
        if (v === "ok") this.kvSet("human:" + p.id, Date.now() + 24 * 3600e3);
        else flag = "The person check couldn't run";
      }
      if (p.type === "visitor" && name !== p.row.name) this.sql.exec("UPDATE visitors SET name = ? WHERE id = ?", name, p.id);
      // 3. One small AI check of the name and comment (Workers AI, free daily allowance). Anything doubtful waits for review.
      if (!flag) flag = await screenGuestComment(this.env, { name, text, piece: pc.title || "", artist: a.name || "" }, (k) => this.aiCount(k));
      // The person may have resent while the check ran.
      const again = this.sql.exec("SELECT * FROM comments WHERE id = ?", id).toArray()[0];
      if (again) return again.author === p.id ? json({ comment: this.publicComment(again, a), held: again.removed === HELD || undefined }) : err("Try that again.", 409);
    }
    const now = Date.now();
    this.sql.exec("INSERT INTO comments (id, artist, piece, author, name, body, ts, removed, flag) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", id, a.id, pc.id, p.id, name, text, now, flag ? HELD : 0, flag);
    const row = this.sql.exec("SELECT * FROM comments WHERE id = ?", id).one();
    if (flag) {
      this.ctx.waitUntil(this.flagHeld(row, a, pc, show).catch((e) => console.warn("held flag", String(e))));
      return json({ comment: this.publicComment(row, a), held: true });
    }
    return json({ comment: this.announceComment(row, a, pc) });
  }
  // A live comment: everyone watching sees it, the artist hears about it, and when the artist answers, the people who commented hear back.
  announceComment(row, a, pc) {
    const c = this.publicComment(row, a);
    const payload = JSON.stringify({ t: "comment", c });
    for (const ws of this.ctx.getWebSockets()) try { ws.send(payload); } catch {}
    const title = pc.title || "your piece";
    const snip = (s) => (s.length > 140 ? s.slice(0, 137) + "…" : s);
    const visible = new Set();
    for (const ws of this.ctx.getWebSockets()) { const att = ws.deserializeAttachment() || {}; if (att.vis) visible.add(att.p); }
    if (row.author !== a.id) {
      if (!visible.has(a.id)) this.ctx.waitUntil(this.pushTo([a.id], () => ({ title: `${row.name} commented on ${title}`, body: snip(row.body), url: `/s/${this.code}#post:${a.id}.${pc.id}`, tag: "c-" + pc.id })));
    } else {
      const others = this.sql.exec("SELECT DISTINCT author FROM comments WHERE artist = ? AND piece = ? AND author != ? AND removed = 0", a.id, pc.id, a.id).toArray().map((r) => r.author).filter((id) => !visible.has(id));
      if (others.length) this.ctx.waitUntil(this.pushTo(others, (to) => ({ title: `${a.name} replied about ${pc.title || "their piece"}`, body: snip(row.body), url: to.startsWith("m") ? `/s/${this.code}#post:${a.id}.${pc.id}` : `/v/${this.code}#p=${a.id}.${pc.id}`, tag: "c-" + pc.id })));
    }
    return c;
  }
  humanOk(id) {
    return (this.kvGet("human:" + id) || 0) > Date.now();
  }
  // Counts AI checks per day for this show, so a flood can't run past the free allowance.
  aiCount(day) {
    const k = "ai:" + day, n = (this.kvGet(k) || 0) + 1;
    this.kvSet(k, n);
    return n;
  }
  // ---------- guest comments waiting for review ----------
  heldComments() {
    return this.sql.exec("SELECT * FROM comments WHERE removed = ? ORDER BY ts DESC LIMIT 200", HELD).toArray().map((c) => {
      const a = this.member(c.artist), pc = a ? this.galleryPiece(a.id, c.piece) : null;
      return { ...this.publicComment(c, a), flag: c.flag || "", artistName: a ? a.name : "", pieceTitle: pc ? pc.title || "Untitled" : "", thumb: pc ? pc.thumb || pc.img : "" };
    });
  }
  // The director's app gets a notification and the held list; OWNER_EMAIL gets an email (at most one every 10 minutes).
  async flagHeld(row, a, pc, show) {
    const payload = JSON.stringify({ t: "held" });
    for (const ws of this.ctx.getWebSockets()) try { ws.send(payload); } catch {}
    const dirs = this.sql.exec("SELECT id FROM members WHERE role = 'director' AND removed = 0").toArray().map((r) => r.id);
    const where = `${pc.title || "a piece"} by ${a.name}`;
    const jobs = [this.pushTo(dirs, () => ({ title: "A comment is waiting for your review", body: `${row.name} on ${where}: ${row.body.slice(0, 100)}`, url: `/s/${this.code}#held`, tag: "held" }))];
    if (ownerMailReady(this.env) && !this.mailThrottled("held", 10 * 60e3)) {
      const list = this.heldComments().slice(0, 10);
      const m = renderMail({
        intro: `${list.length === 1 ? "A visitor's comment is" : `${list.length} visitors' comments are`} waiting for review in the ${show.name} Gallery. They stay hidden until you approve them.`,
        blocks: list.map((c) => ({ who: `${c.name} on ${c.pieceTitle} by ${c.artistName} · ${c.flag}`, text: c.body })),
        cta: "Review them",
        ctaUrl: `${this.origin}/s/${this.code}#held`,
        footer: [`Show: ${show.name} (code ${this.code}). Open Show Chat as the director, then Gallery, then Waiting for review.`],
      });
      jobs.push(sendMail(this.env, { owner: true, subject: `Comment to review · ${show.name}`, ...m, tag: "held" }));
    }
    await Promise.allSettled(jobs);
  }
  heldDecide(body, show) {
    const row = this.sql.exec("SELECT * FROM comments WHERE id = ? AND removed = ?", clean(body.id, 40), HELD).toArray()[0];
    if (!row) return json({ ok: true, held: this.heldComments() });
    const a = this.member(row.artist), pc = a ? this.galleryPiece(a.id, row.piece) : null;
    if (body.approve && a && pc) {
      this.sql.exec("UPDATE comments SET removed = 0, ts = ? WHERE id = ?", Date.now(), row.id);
      this.announceComment(this.sql.exec("SELECT * FROM comments WHERE id = ?", row.id).one(), a, pc);
    } else this.sql.exec("UPDATE comments SET removed = 1 WHERE id = ?", row.id);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(JSON.stringify({ t: "held" })); } catch {}
    return json({ ok: true, held: this.heldComments() });
  }
  // Quick reactions on a piece, like Instagram: one per person, tap again to take it back.
  pieceRx(artist, piece) {
    const out = {};
    for (const r of this.sql.exec("SELECT emoji, COUNT(*) AS n FROM piece_rx WHERE artist = ? AND piece = ? GROUP BY emoji", artist, piece).toArray()) out[r.emoji] = r.n;
    return out;
  }
  pieceReact(p, body) {
    const a = this.member(body.artist);
    const pc = a ? this.galleryPiece(a.id, body.piece) : null;
    if (!pc) return err("That piece isn't listed any more.", 404);
    const emoji = typeof body.emoji === "string" ? body.emoji : "";
    if (emoji && !PIECE_RX.includes(emoji)) return err("Pick one of the reactions.");
    if (this.floodCheck("r:" + p.id)) return err("You're reacting very fast. Try again in a moment.", 429);
    if (emoji) this.sql.exec("INSERT OR REPLACE INTO piece_rx (artist, piece, who, emoji, ts) VALUES (?, ?, ?, ?, ?)", a.id, pc.id, p.id, emoji, Date.now());
    else this.sql.exec("DELETE FROM piece_rx WHERE artist = ? AND piece = ? AND who = ?", a.id, pc.id, p.id);
    const rx = this.pieceRx(a.id, pc.id);
    const payload = JSON.stringify({ t: "prx", artist: a.id, piece: pc.id, rx });
    for (const ws of this.ctx.getWebSockets()) try { ws.send(payload); } catch {}
    return json({ rx, mine: emoji });
  }
  commentDelete(p, body) {
    const row = this.sql.exec("SELECT * FROM comments WHERE id = ? AND removed IN (0, ?)", clean(body.id, 40), HELD).toArray()[0];
    if (!row) return json({ ok: true });
    const mod = p.type === "member" && (p.id === row.artist || p.row.role === "director");
    if (row.author !== p.id && !mod) return err("You can only remove your own comments.", 403);
    this.sql.exec("UPDATE comments SET removed = 1 WHERE id = ?", row.id);
    const payload = JSON.stringify({ t: "comment", removed: row.id, artist: row.artist, piece: row.piece });
    for (const ws of this.ctx.getWebSockets()) try { ws.send(payload); } catch {}
    return json({ ok: true });
  }

  // ---------- photos ----------
  async upload(p, req) {
    const type = (req.headers.get("content-type") || "").split(";")[0].trim();
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)) return err("Send a photo (JPEG, PNG, WebP or GIF).");
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return err("That photo was empty.");
    if (buf.byteLength > 1900000) return err("That photo is too big. Try a smaller one.", 413);
    const recent = this.sql.exec("SELECT COUNT(*) AS n FROM images WHERE owner = ? AND created > ?", p.id, Date.now() - 3600e3).one().n;
    if (recent > 120) return err("Too many photos in the last hour.", 429);
    const id = newToken().slice(0, 24);
    this.sql.exec("INSERT INTO images (id, owner, type, size, data, created) VALUES (?, ?, ?, ?, ?, ?)", id, p.id, type, buf.byteLength, buf, Date.now());
    return json({ id, url: `/api/show/${this.code}/img/${id}` });
  }
  image(id) {
    if (!/^[A-Za-z0-9]{16,40}$/.test(id)) return err("Not found", 404);
    const row = this.sql.exec("SELECT type, data FROM images WHERE id = ?", id).toArray()[0];
    if (!row) return err("Not found", 404);
    return new Response(row.data, { headers: { "content-type": row.type, "cache-control": "public, max-age=31536000, immutable" } });
  }

  // ---------- notes: private to the person who wrote them, directors included ----------
  // Every read and write is limited to the member asking. A deleted note keeps only its id, so a phone that was
  // offline can't bring it back. Photos live apart from the images table, because those open for anyone with the address.
  noteRow(memberId, id) {
    return this.sql.exec("SELECT * FROM notes WHERE member = ? AND id = ?", memberId, id).toArray()[0] || null;
  }
  noteOut(r) {
    return {
      id: r.id, title: r.title, body: r.body, items: JSON.parse(r.items || "[]"), photos: JSON.parse(r.photos || "[]"),
      pin: r.pin_kind ? { kind: r.pin_kind, id: r.pin_id, label: r.pin_label } : null,
      rev: r.rev, edit: r.edit, created: r.created, updated: r.updated,
    };
  }
  notesOf(memberId) {
    return this.sql.exec("SELECT * FROM notes WHERE member = ? AND deleted = 0 ORDER BY updated DESC", memberId).toArray().map((r) => this.noteOut(r));
  }
  // A note can point at one of the member's own buyers or pieces. The name is kept, so the note still
  // makes sense if the piece or buyer is gone later.
  notePin(me, pin, row) {
    const kind = pin && ["buyer", "piece"].includes(pin.kind) ? pin.kind : "";
    if (!kind) return { kind: "", id: "", label: "" };
    const id = clean(pin.id, 40);
    if (kind === "buyer") {
      const b = this.buyer(id);
      if (b && b.artist_id === me.id) return { kind, id, label: clean(b.name, NOTE.label) || "Visitor" };
    } else {
      const pc = this.galleryPiece(me.id, id);
      if (pc) return { kind, id, label: clean(pc.title, NOTE.label) || "Untitled" };
    }
    if (row && row.pin_kind === kind && row.pin_id === id) return { kind, id, label: row.pin_label };
    const label = clean(pin.label, NOTE.label);
    return label ? { kind, id: "", label } : { kind: "", id: "", label: "" };
  }
  saveNote(me, body) {
    const id = String(body.id || "");
    if (!/^[A-Za-z0-9-]{8,40}$/.test(id)) return err("That note couldn't be saved.");
    const row = this.noteRow(me.id, id);
    if (row && row.deleted) return json({ error: "That note was deleted.", gone: true }, 409);
    // Changed on another phone since this one last saw it: hand back the newer one, and the app keeps both.
    if (row && Number(body.rev) !== row.rev) return json({ error: "That note changed on another phone.", note: this.noteOut(row) }, 409);
    if (!row) {
      const n = this.sql.exec("SELECT COUNT(*) AS n FROM notes WHERE member = ? AND deleted = 0", me.id).one().n;
      if (n >= NOTE.notes) return err(`You can keep up to ${NOTE.notes} notes in one show. Delete one you don't need first.`);
    }
    // Text is kept as typed (spaces and new lines too), without the odd control character.
    const text = (v, max) => (v == null ? "" : String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max));
    const items = (Array.isArray(body.items) ? body.items : []).filter((x) => x && typeof x === "object").slice(0, NOTE.items).map((x) => ({ t: text(x.t, NOTE.item), d: !!x.d }));
    const mine = new Set(this.sql.exec("SELECT id FROM note_photos WHERE owner = ?", me.id).toArray().map((r) => r.id));
    const photos = [...new Set((Array.isArray(body.photos) ? body.photos : []).filter((x) => typeof x === "string" && mine.has(x)))].slice(0, NOTE.photos);
    const pin = this.notePin(me, body.pin, row);
    const now = Date.now();
    const when = (v, d) => { const n = Math.floor(Number(v)); return n > 0 && n <= now ? n : d; };
    const rev = (row ? row.rev : 0) + 1;
    this.sql.exec(
      `INSERT INTO notes (member, id, title, body, items, photos, pin_kind, pin_id, pin_label, rev, edit, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(member, id) DO UPDATE SET title = excluded.title, body = excluded.body, items = excluded.items, photos = excluded.photos,
         pin_kind = excluded.pin_kind, pin_id = excluded.pin_id, pin_label = excluded.pin_label, rev = excluded.rev, edit = excluded.edit, updated = excluded.updated`,
      me.id, id, text(body.title, NOTE.title), text(body.body, NOTE.body), JSON.stringify(items), JSON.stringify(photos),
      pin.kind, pin.id, pin.label, rev, clean(body.edit, 40), row ? row.created : when(body.created, now), when(body.updated, now)
    );
    if (row) this.dropNotePhotos(me.id, JSON.parse(row.photos || "[]").filter((x) => !photos.includes(x)));
    return json({ note: this.noteOut(this.noteRow(me.id, id)) });
  }
  deleteNote(me, body) {
    const id = String(body.id || "");
    if (!/^[A-Za-z0-9-]{8,40}$/.test(id)) return err("That note isn't here.", 404);
    const row = this.noteRow(me.id, id);
    if (row && !row.deleted) {
      this.sql.exec("UPDATE notes SET title = '', body = '', items = '[]', photos = '[]', pin_kind = '', pin_id = '', pin_label = '', rev = rev + 1, deleted = ? WHERE member = ? AND id = ?", Date.now(), me.id, id);
      this.dropNotePhotos(me.id, JSON.parse(row.photos || "[]"));
    }
    return json({ ok: true });
  }
  // Photos no note uses any more. One shared by another note (a kept copy) stays.
  dropNotePhotos(memberId, ids) {
    if (!ids.length) return;
    const used = new Set(this.sql.exec("SELECT photos FROM notes WHERE member = ? AND deleted = 0", memberId).toArray().flatMap((r) => JSON.parse(r.photos || "[]")));
    for (const id of ids) if (!used.has(id)) this.sql.exec("DELETE FROM note_photos WHERE owner = ? AND id = ?", memberId, id);
  }
  // The phone picks the id, so sending the same photo again after a lost answer doesn't make a second one.
  async addNotePhoto(me, id, req) {
    if (!/^[A-Za-z0-9]{16,40}$/.test(id)) return err("That photo couldn't be added.");
    const type = (req.headers.get("content-type") || "").split(";")[0].trim();
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)) return err("Send a photo (JPEG, PNG, WebP or GIF).");
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return err("That photo was empty.");
    if (buf.byteLength > 1900000) return err("That photo is too big. Try a smaller one.", 413);
    if (this.sql.exec("SELECT COUNT(*) AS n FROM note_photos WHERE owner = ? AND id = ?", me.id, id).one().n) return json({ id });
    const now = Date.now();
    if (this.sql.exec("SELECT COUNT(*) AS n FROM note_photos WHERE owner = ? AND created > ?", me.id, now - 3600e3).one().n >= 120) return err("Too many photos in the last hour.", 429);
    // Tidy up photos that were sent but never made it into a note.
    this.dropNotePhotos(me.id, this.sql.exec("SELECT id FROM note_photos WHERE owner = ? AND created < ?", me.id, now - 86400e3).toArray().map((r) => r.id));
    if (this.sql.exec("SELECT COUNT(*) AS n FROM note_photos WHERE owner = ?", me.id).one().n >= NOTE.allPhotos) return err(`Your notes can hold up to ${NOTE.allPhotos} photos in one show. Delete some you don't need first.`);
    this.sql.exec("INSERT INTO note_photos (owner, id, type, size, data, created) VALUES (?, ?, ?, ?, ?, ?)", me.id, id, type, buf.byteLength, buf, now);
    return json({ id });
  }
  notePhoto(me, id) {
    const row = this.sql.exec("SELECT type, data FROM note_photos WHERE owner = ? AND id = ?", me.id, id).toArray()[0];
    if (!row) return err("Not found", 404);
    return new Response(row.data, { headers: { "content-type": row.type, "cache-control": "private, max-age=31536000, immutable", vary: "authorization" } });
  }

  // A buyer chose to carry on by text, email or Instagram. The artist sees a note in the chat.
  buyerMove(p, body, show) {
    const b = this.buyer(p.id);
    const to = ["text", "email", "instagram"].includes(body.to) ? body.to : null;
    if (!to) return err("Pick text, email or Instagram.");
    this.sql.exec("UPDATE buyers SET moved = ? WHERE id = ?", to, b.id);
    const who = b.name || "This buyer";
    const label = { text: "text message", email: "email", instagram: "Instagram" }[to];
    const { msg } = this.insertMessage({
      id: body.id, channel: "buy:" + b.id, sender: b.id, kind: "move",
      body: `${who} moved this conversation to ${label}${body.all ? " and took the whole thread with them" : ""}.`, meta: { to, all: !!body.all },
    });
    this.notify(msg, show);
    return json({ message: msg, buyer: this.publicBuyer(this.buyer(b.id)) });
  }

  subscribe(p, body) {
    const sub = body.subscription;
    if (!sub || typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
      return err("That notification setup didn't work.");
    }
    const count = this.sql.exec("SELECT COUNT(*) AS n FROM subs WHERE principal = ?", p.id).one().n;
    if (count > 10) this.sql.exec("DELETE FROM subs WHERE endpoint IN (SELECT endpoint FROM subs WHERE principal = ? ORDER BY created LIMIT 1)", p.id);
    this.sql.exec(
      "INSERT INTO subs (endpoint, principal, data, created) VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET principal = excluded.principal, data = excluded.data",
      sub.endpoint, p.id, JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }), Date.now()
    );
    return json({ ok: true });
  }
  unsubscribe(p, body) {
    if (body.endpoint) this.sql.exec("DELETE FROM subs WHERE endpoint = ? AND principal = ?", body.endpoint, p.id);
    return json({ ok: true });
  }
}
