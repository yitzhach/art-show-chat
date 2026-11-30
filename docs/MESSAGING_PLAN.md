# Email and text messages: plan

Short version: push notifications and email are built. Text messages are designed and stubbed (`src/sms.js`) but nothing sends a text until the show adds Twilio secrets and we wire one call. No paid service is turned on by this change.

## What works today (free)

| Channel | Who gets it | Status |
|---|---|---|
| Push notifications | Artists, directors, buyers on the QR page, visitors who turned on show news | On. iPhone needs the app on the Home Screen (iOS 16.4+). |
| Email (Resend) | Owner copy of buyer messages; buyers and artists once a sender domain is verified | Off until `RESEND_API_KEY` (+ `OWNER_EMAIL`, later `MAIL_FROM`) are set. See README. |
| "Text it" / "Email it" buttons | Artist to buyer, from the artist's own phone (`sms:` and `mailto:` links) | On. Costs nothing, comes from the artist's own number. |
| Instagram | Buyer opens the artist's Instagram DMs (`ig.me` link), with the chat copied | On. A real Instagram DM integration needs Meta business review; not planned. |

## Text messages (SMS): the plan

**Provider:** Twilio (Telnyx is a cheaper drop-in with the same shape). Per-message cost is about a cent in the US, plus a monthly number. US texting from an app also needs a one-time A2P 10DLC brand and campaign registration, which takes days to a few weeks. Check current pricing before turning it on.

**Secrets** (Cloudflare, type Secret): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (a number, or a Messaging Service SID starting `MG`). `smsReady(env)` is false until all three exist.

**Who gets a text** (each only with consent, and at most one text per conversation every 10 minutes, like email):

1. A buyer who left a phone number and ticked "Text me replies" gets the artist's reply as a text with a link back to the chat. The QR page needs that checkbox before we wire this (carrier and TCPA consent rules).
2. An artist with no push notifications on gets a text for a new buyer message, if they turned on "Text me buyer messages" under You.
3. Optional: urgent director announcements to exhibitors who opted in.

**Wiring** (about 40 lines, in `src/worker.js`): next to `mailFor` in `notify()`, add `if (smsReady(this.env)) this.ctx.waitUntil(this.smsFor(msg, show, visible))`. `smsFor` picks recipients by the rules above, skips anyone who saw it live or has push, throttles with the existing `mailThrottled`, and calls `sendSms(env, { to, body: smsBody(text, link) })`.

**Replies by text** (phase 2): a Twilio webhook at `/api/sms/in` looks up the sender's number in a small table on the `__config__` object (number to show and buyer), checks Twilio's signature, and posts the text into the buyer's chat. STOP and HELP are handled by Twilio's opt-out, and we mark the buyer as opted out when Twilio reports it.

**Tests:** `test/sms.test.mjs` covers the helper (off without secrets, number clean-up, length and opt-out line, the request it would send). The wiring gets a fake-Twilio test like `test/mail.test.mjs` uses a fake Resend.
