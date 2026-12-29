// Live check of the X-Retell-Signature verification on the deployed voice-tools function.
// Sends one correctly signed, read-only request (get_item_details for a briefing that doesn't exist)
// and one forged request. Expected once RETELL_API_KEY is a Supabase secret: signed -> 200, forged -> 401.
//   RETELL_API_KEY=... node supabase/voice/test-signature.mjs
import { createHmac } from "node:crypto";

const KEY = process.env.RETELL_API_KEY;
if (!KEY) throw new Error("Set RETELL_API_KEY in the environment.");
const URL = "https://dqajoiifjevhftchtgqh.supabase.co/functions/v1/voice-tools";
const body = JSON.stringify({ name: "get_item_details", args: { item_ref: "D1" }, call: { call_id: "signature-test", metadata: { briefing_id: "00000000-0000-0000-0000-000000000000" } } });

async function send(sig) {
  const res = await fetch(URL, { method: "POST", headers: { "Content-Type": "application/json", "x-retell-signature": sig }, body });
  return `${res.status} ${(await res.text()).slice(0, 120)}`;
}

const ts = String(Date.now());
const good = `v=${ts},d=${createHmac("sha256", KEY).update(body + ts).digest("hex")}`;
const forged = `v=${ts},d=${createHmac("sha256", "not-the-key").update(body + ts).digest("hex")}`;
console.log("signed: ", await send(good));
console.log("forged: ", await send(forged));
