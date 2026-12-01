// The text-message helper: off without secrets, and the request it would make with them. No network.
import { smsReady, toE164, smsBody, sendSms } from "../src/sms.js";
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok" : "FAIL"} - ${m}`); if (!c) fails++; };
ok(!smsReady({}) && !smsReady({ TWILIO_ACCOUNT_SID: "AC1" }), "texts stay off until all three secrets are set");
ok(toE164("(305) 555-0100") === "+13055550100" && toE164("+44 20 7946 0958") === "+442079460958" && toE164("555") === "", "phone numbers are cleaned up the way people type them");
const b = smsBody("x".repeat(500), "https://show.example/b/RD/m1");
ok(b.length <= 300 && b.endsWith("Reply STOP to opt out.") && b.includes("https://show.example/b/RD/m1"), "texts are kept short and say how to opt out");
ok((await sendSms({}, { to: "3055550100", body: "hi" })).skipped, "sending does nothing without secrets");
let seen;
const env = { TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: "tok", TWILIO_FROM: "+13055550000" };
const r = await sendSms(env, { to: "(305) 555-0100", body: "hello" }, async (url, o) => { seen = { url, o }; return { ok: true, status: 201 }; });
const form = new URLSearchParams(seen.o.body);
ok(r.ok && seen.url.endsWith("/Accounts/AC123/Messages.json") && form.get("To") === "+13055550100" && form.get("From") === "+13055550000", "with secrets it would post one text to Twilio");
if (fails) process.exit(1);
console.log("\nAll text message helper checks passed.");
