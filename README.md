# Art Show Chat

A show chat for art fair exhibitors, show directors and their buyers. Beta 1.0, built for Red Dot Miami.

- **Show chat:** a group chat for everyone exhibiting at the show.
- **Direct messages:** one-to-one chats between exhibitors, saved over time.
- **Refer a buyer:** send a buyer to another artist, who gets a heads-up alert.
- **Announcements:** the director posts to every exhibitor. Urgent ones stay pinned, with a count of how many phones each one reached.
- **Buyer QR cards:** each artist has a printable card. Buyers scan it and message the artist with no app or account, and can keep the conversation going later. Phone (for a text back) is asked first, then email. Artists can also link their Instagram.
- **Booth and pieces:** once the booth is set up, an artist adds booth shots and a photo of each piece (title, price, sold). Buyers who scan the card see them at the top of the chat and can tap a piece to ask about it, so the artist sees exactly which piece the message is about.
- **Visitor app:** one show QR (on tickets, the entrance and the map) opens the show for visitors, no account or download. They type a booth number or scan a booth's card, tap a heart on pieces and booths they like, take their own photos at booths that aren't on Show Chat, and see all their favorites in one list. They can leave an email for one recap after the fair, and separately choose whether artists and the show may contact them.
- **Follow an artist:** a Follow button on each booth page and on the artist's QR card page. A visitor follows with just an email (one tap once it's on file), and the artist gets a notification. Following is a yes to hearing from that artist only: the artist sees the email in their list, the visitor can stop from **After the fair**, and with email set up the first follow sends one welcome email whose link confirms the address and opens their favorites on any device.
- **Ask to hold:** under each piece, visitors can tap **Ask to hold** (name, phone or email, and an optional note). The artist gets a notification (or an email if notifications are off and email is set up) and answers from **Buyers → Hold requests**: hold 24 or 48 hours, can't hold, and later extend, release or mark sold. Other visitors see **On hold** on that piece until the hold ends; the artist gets a reminder 2 hours before. The visitor hears back by notification, and by email when email is set up. No money moves.
- **Notes:** private notes for each artist and director, from **Buyers → Notes** (directors: **Visitors → Notes**), a buyer's chat, or your own piece. A note has a title, text, a checklist and up to 6 photos, and can link to one of your buyers or pieces. Nobody else at the show can see them, the director included. Notes save by themselves, wait on the phone when there's no signal, and show in one list across every show that phone is signed in to. If a note changes on two phones at once, both versions are kept. Each note belongs to the show it was written in, so an artist who is removed from a show can't open the notes they wrote there.
- **After the show:** the director sets the last day of the show in **Visitors → After the show**. At 9 AM the next morning (show time), each visitor who asked gets their favorites recap, and each artist with an email gets their follow-up list: followers, visitors who said yes to artists, people who asked to hold a piece, and buyers who messaged from the QR card. Each goes out once. The director can turn off automatic sending or press **Send now**. Needs a verified email sender (`MAIL_FROM`).
- **Live today (director):** the top of the Visitors tab shows today so far, in the show's time zone, and updates by itself as things happen: visitors, the last hour, booth visits, saves, new follows, hold requests, buyer chats, shared sales, the busiest booths, the latest moments by booth, and how far the last announcement reached. Booths only: no visitor names, piece titles or prices, and artists who keep their name out of the report stay out of it.
- **Collector letter:** a short email a few times a year with new work from the artists each person liked. Visitors sign up only with their own unticked box (on the Follow sheet or in **After the fair**), and it starts once they confirm their email. Artists write **What's new, for collectors** under Buyers (a note, where they show next, up to 3 pieces). The director adds a note on top, previews, and sends from **Visitors → Collector letter**. Each person only hears about artists they followed or saved, and it can't go out more than once every 90 days (`LETTER_MIN_DAYS`). Every letter has a one-click leave link and the List-Unsubscribe headers mail apps show. Needs a verified email sender.
- **Booth claiming:** booths visitors saved before the artist joined show up for the director, who prints claim cards ("3 visitors saved your work"). The artist scans, joins with the booth filled in, and sees what was saved.
- **Visitor numbers:** each artist sees saves and asks per piece, visitors who stopped by, busiest hours, an anonymous rank in the show, and the visitors who said yes to hearing from them. The director's Visitors tab shows totals by booth (visits, scans, saves), busiest hours, unclaimed booths and the contacts visitors chose to share with the show, as a CSV. Shows never see sales, prices, chats or buyers; artists can keep their name out of the report, or choose to share their results.
- **Recorded sales:** artists can record a sale (no payment moves). If the show sets a commission, sales recorded under it are shared with the show with the commission worked out; otherwise only sales the artist chooses to share.
- **Bad signal:** messages queue on the phone and send by themselves when signal returns. The app opens offline.
- **Alerts:** web push on Android and desktop, and on iPhone once Show Chat is added to the Home Screen (iOS 16.4+). A one-tap "Turn on notifications" card, and a step-by-step Add to Home Screen guide on iPhone (Android gets the real Install button).
- **Gallery:** every piece at the show as an Instagram-style feed, in the artist app and the visitor app. Visitors double-tap or heart to like (it saves to their favorites), comment, or message the artist about that piece. Artists get a notification for each comment and can reply or remove comments on their work; when the artist replies, the people who commented hear back.
- **Show news for visitors:** the director can send an announcement to exhibitors only, or to exhibitors and visitors. Visitors see it at the top of the visitor app and get a notification if they turned on show news.
- **Native feel:** bottom tab bar, large titles, iMessage-style bubbles, slide transitions, swipe from the left edge to go back in the Home Screen app, light and dark, app icon and iPhone splash screens.

## How it runs

One Cloudflare Worker serves the app (`public/`) and the API (`src/worker.js`). Each show is a SQLite-backed Durable Object, so there is no database to create and nothing to pay for on the free plan. Push alerts use Web Push with keys the Worker makes and keeps itself (`src/webpush.js`).

## Deploy

Connect this repo to Cloudflare Workers (Workers & Pages, Create, Import a repository). Name the Worker `art-show-chat` to match `wrangler.jsonc`, and keep the default build settings (deploy command `npx wrangler deploy`). Every push to `main` deploys.

## Email (optional, free with Resend)

Email stays off until you add secrets to the Worker in Cloudflare (Workers & Pages > art-show-chat > Settings > Variables and Secrets, type Secret). Secrets survive every deploy.

- `RESEND_API_KEY`: an API key from resend.com.
- `OWNER_EMAIL`: your own address. You get every buyer's first message (then at most one email per buyer every 5 minutes) and every "text me" or "email me" request, with the conversation and a Text button. This works with Resend's test sender, as long as it's the address your Resend account is under.
- `MAIL_FROM` (later): a sender on a domain verified in Resend, such as `Show Chat <chat@yourdomain.com>`. With it, Show Chat also emails buyers their private link and each artist reply, sends "email me" conversations, and emails artists who haven't turned on app alerts. It also turns on the after-show emails: visitors' favorites recaps and each artist's follow-up list, sent the morning after the last day the director sets (or when they press Send now). Each person gets each email once.

Test it locally with `npm run test:mail`, which uses a fake Resend server.

## Guest comment protection

Visitors comment in the Gallery without an account, so their comments pass three quiet checks (exhibitors and the director skip them):

- **Bot trap:** a hidden form field people never see. Bots that fill it are told the comment posted, and nothing is saved.
- **Person check (Cloudflare Turnstile):** a guest's first comment of the day runs Turnstile's invisible check; it only shows a box in the rare case it needs a tap. Off until you add two secrets to the Worker: `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` (Cloudflare dashboard > Turnstile > Add widget, hostname `art-show-chat.<you>.workers.dev`, mode Managed or Invisible).
- **AI screen (Workers AI, not Claude):** one small call per guest comment (about 2 of Cloudflare's 10,000 free daily "neurons"). Links, spam, rude or unkind comments are held. At most 800 checks per show per day (`AI_DAILY_CAP`); past that, new guest comments wait for review.

Held comments stay hidden until the director approves them in **Gallery > Waiting for review**. The director's app gets a notification, and `OWNER_EMAIL` gets an email (at most one every 10 minutes). If Turnstile or Workers AI can't be reached, the comment is held rather than lost. Without the Turnstile secrets or the AI binding, comments post as before. Checks: `npm run test:guard`.

## Text messages (later)

Not on. The plan, costs and wiring are in [docs/MESSAGING_PLAN.md](docs/MESSAGING_PLAN.md), and `src/sms.js` is the helper it will use once Twilio secrets exist.

## Develop

```
npm install
npm run dev
```

`npm run dev` runs fully local (`--local`), with the AI screen off, since Workers AI only runs on Cloudflare.

Then, with the dev server running, `npm test` runs the push encryption check and the end-to-end API checks, `node test/ui.test.mjs` runs the screen checks, `node test/gallery.test.mjs` checks booth and piece photos, and `node test/visitor.test.mjs` and `node test/visitor-ui.test.mjs` check the visitor app.

## Using it

1. Director: open the site, tap **Start a show chat**, pick a show code (for example `REDDOT`).
2. Share the invite. Artists open the link or type the code, then add their name, booth and Instagram.
3. Each artist adds booth and piece photos from **Buyers → Booth and pieces** once they're set up.
4. Print QR cards from **You → Print QR cards for all artists** (four per letter page). The director's set includes the visitor QR.
5. Director: the **Visitors** tab has the visitor QR, an optional map photo, the numbers, and claim cards for booths visitors saved.
