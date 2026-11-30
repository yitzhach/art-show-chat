// Text messages (SMS), switched off until the show adds Twilio secrets. Nothing here runs today.
// See docs/MESSAGING_PLAN.md for how this plugs into notify() next to email and push.
//
// Secrets (Cloudflare: Workers & Pages > art-show-chat > Settings > Variables and Secrets, type Secret):
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM (a Twilio number or Messaging Service SID, "MG...").

export function smsReady(env) {
  return !!(env && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM);
}

// US numbers as people type them: "(305) 555-0100" -> "+13055550100". Returns "" if it can't tell.
export function toE164(raw, defaultCountry = "1") {
  const s = String(raw || "").trim();
  const digits = s.replace(/[^\d]/g, "");
  if (s.startsWith("+") && digits.length >= 8 && digits.length <= 15) return "+" + digits;
  if (digits.length === 10) return "+" + defaultCountry + digits;
  if (digits.length === 11 && digits.startsWith(defaultCountry)) return "+" + digits;
  return "";
}

// Texts must be short and must say how to stop them; carriers require it.
export function smsBody(text, link) {
  const tail = (link ? `\n${link}` : "") + "\nReply STOP to opt out.";
  const room = 300 - tail.length;
  const body = text.length > room ? text.slice(0, room - 1) + "…" : text;
  return body + tail;
}

export async function sendSms(env, { to, body }, fetcher = fetch) {
  if (!smsReady(env)) return { ok: false, skipped: true };
  const dest = toE164(to);
  if (!dest) return { ok: false, error: "bad number" };
  const from = env.TWILIO_FROM;
  const form = new URLSearchParams({ To: dest, Body: body });
  form.set(from.startsWith("MG") ? "MessagingServiceSid" : "From", from);
  const base = env.TWILIO_API || "https://api.twilio.com";
  const r = await fetcher(`${base}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST",
    headers: { authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`), "content-type": "application/x-www-form-urlencoded" },
    body: form,
  });
  return { ok: r.ok, status: r.status };
}
