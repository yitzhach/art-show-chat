# Handoff: 2026-12-01

Read this first, then `README.md`. The plan doc with every round and Isaac's open questions is **"Art Show Chat plan"**: https://claude.ai/artifact/YPBqi5BWJYnScXW6uZjC3G

## How the app is built

- One Cloudflare Worker (`src/worker.js`) plus static `public/` (`app.js`, `style.css`). Each show is a SQLite-backed Durable Object (`ShowRoom`).
- Push uses Web Push (VAPID). Email uses Resend (`src/mail.js`). `mailReady` needs `RESEND_API_KEY` plus a verified `MAIL_FROM`, and `ownerMailReady` needs `OWNER_EMAIL`. Texts are stubbed (`src/sms.js`, see `docs/MESSAGING_PLAN.md`).
- One per-show Durable Object alarm (`scheduleAlarm`/`alarm`) runs hold reminders, hold expiry and the after-show follow-up. It reads the show code and origin from the `where` kv entry saved in `fetch`.
- WebSocket nudges: `{t:"insights"}` goes to artists, and `{t:"live"}` goes to directors (throttled to once per 5 s, with a trailing timer).
- Tests: `npm test` runs jsdom screen tests and API tests against `npx wrangler dev --local --port 8787`. `test/mail.test.mjs` runs a fake Resend server. CI is GitHub Actions; Workers Builds deploys `main`.
- Standing approval from Isaac: once the GitHub tests pass, merge PRs to `main` and deploy, then report what went live.

## Shipped (round 1, all live)

| | Feature | PR |
|---|---|---|
| A | Follow an artist with just an email (`/visitor/follow`, confirm link) | #6 |
| B | Ask to hold a piece, sent to the artist's phone; hold 24/48/72 h, decline, release, sold | #7 |
| C | After-show follow-up sent by itself (show `ends`, `tz`, `autoFollowup`) | #8 |
| D | Live today card for the director | #9 |
| E | Collector letter: a clear opt-in, the artist's What's new, director preview and send (at most every 90 days), one-click leave | #10 |

## Shipped (round 2, Dec 1, issues 1 to 4)

| Issue | What | PRs |
|---|---|---|
| Art-Talk-Back#69 | Assistant FAQ: four new answer topics, private notes the assistant follows but never quotes, a "Fill in from my FAQ draft" button in Studio | ATB #73, site #19 |
| Art-Talk-Back#70 | Collector circle, first slice: join with ticked perks (nothing on by default), members change them on their page, "in progress" first looks, a private thank-you record per member in Studio (no money, never shown to them) | ATB #74 |
| IA-ART-SITE-REPO#18 | `/circle` sign-up page, works without JS | site #20 |
| Art-Talk-Back#71 | Ask about this piece opener; "Ping Isaac now" (urgent lead, always emailed, pushed through Show Chat inside his hours, 2 per visitor and 20 per studio a day) | site #20, ATB #75, chat #13, site #21 |
| (Show Chat) | Artists can add a circle link shown in the Follow sheet; profile "Site pings" makes the private ping link | chat #12, chat #13 |

Still to come from #70, each its own slice: one login across site and Show Chat, show dates sent early, backstage feed, guest passes, group chat, hand-picked artists, sending Show Chat follows across to studio followers (needs a shared key Isaac sets). #72 (other artists) is parked. Texts for urgent pings are a later idea and need Isaac's yes before any paid text service.

**Waiting on Isaac:** every email stays off until he verifies a sender domain in Resend and sets the `MAIL_FROM` secret.

## Planned, not started (needs Isaac's go-ahead)

Round 2 (in the plan doc): F monthly note in the app, G social links, H video call by mutual request, I tappable booth photo (3D walkthrough later), J See it on your wall (reuse the site's `wall-core.js`), K Art Talkback assistant (no separate one).

Round 3 (in the plan doc): L one login with Art Talkback accounts, M show schedule from Studio, N collector circle, O collector thank-you (never "discount").

Filed as issues on Dec 1, 2026 (1 to 4 shipped, see above):

- yitzhach/Art-Talk-Back#69: assistant FAQ update (trade pricing, budget, samples, turnaround, care, framing, reply times)
- yitzhach/Art-Talk-Back#70: collector circle umbrella (one login, previews, showings, credit, backstage pass, guest passes, group chat)
- yitzhach/IA-ART-SITE-REPO#18: collector sign-up page from Isaac's mockup
- yitzhach/Art-Talk-Back#71: "Ask about this piece" and "Ping Isaac now"
- yitzhach/Art-Talk-Back#72: later, the adaptable sign-up for other artists

Show Chat's own part in these: a "Join the collector circle" option in the Follow sheet, sending follows across to studio followers, and the piece-page Ask button for artists linked to a studio.

## Open questions for Isaac

1. Round 2 order (G+F, J, I, H, K)?
2. Video calls: Cloudflare Calls built in, or a Jitsi link?
3. `wall-core.js`: copy it into Show Chat, or load it from the site?

Decided by Isaac on Dec 1: it's called the **collector thank-you**. Prices stay the same for everyone. The thank-you is perks and benefits (possibly a thank-you painting) with no dollar value, it grows with multi-year commitment over a one-year term, and it's offered by invitation, low-key. First look can include pieces in progress. All of this is recorded in Art-Talk-Back#70.

## Related repos (read-only from here unless an issue says otherwise)

- `yitzhach/Art-Talk-Back`: studio-api (accounts, followers, collector pages, first look, shows), the assistant (`POST /assistant/visitor`), and the tool registry. Its own handoff is `docs/HANDOFF.md` there.
- `yitzhach/IA-ART-SITE-REPO`: Isaac's site, including `public/site/wall-core.js`, `/shows`, `/follow` and `/ask`.
- `booth-studio`: Isaac's 3D booth app (share links are on its roadmap, 5.8).
