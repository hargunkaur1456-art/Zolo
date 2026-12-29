// Replays a finished call's events into Zolo's voice-webhook, for when Retell's webhook didn't arrive
// (e.g. the webhook signing key wasn't set). Fetches the call from Retell, then sends call_ended and
// call_analyzed, signed with RETELL_API_KEY, exactly as Retell would.
//   RETELL_API_KEY=... node supabase/voice/replay-call.mjs <call_id>
import { createHmac } from "node:crypto";

const KEY = process.env.RETELL_API_KEY;
const callId = process.argv[2];
if (!KEY || !callId) throw new Error("Usage: RETELL_API_KEY=... node replay-call.mjs <call_id>");
const WEBHOOK = "https://dqajoiifjevhftchtgqh.supabase.co/functions/v1/voice-webhook";

const res = await fetch(`https://api.retellai.com/v2/get-call/${callId}`, { headers: { Authorization: `Bearer ${KEY}` } });
if (!res.ok) throw new Error(`get-call ${res.status}`);
const call = await res.json();

for (const event of ["call_ended", "call_analyzed"]) {
  const body = JSON.stringify({ event, call });
  const ts = String(Date.now());
  const sig = `v=${ts},d=${createHmac("sha256", KEY).update(body + ts).digest("hex")}`;
  const r = await fetch(WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json", "x-retell-signature": sig }, body });
  console.log(event, r.status);
}
