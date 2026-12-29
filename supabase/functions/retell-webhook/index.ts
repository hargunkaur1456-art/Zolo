// Receives Retell AI requests for reminder calls:
//   - custom function calls during the call:  { name, args, call }  -> { result }
//     (send_plan, remind_later { minutes }, not_now)
//   - call events:                             { event, call }      -> 204
//     (call_started, call_ended, call_analyzed)
// Deploy with --no-verify-jwt. Every request must carry ?token=<CALL_WEBHOOK_SECRET or VAPI_WEBHOOK_SECRET>.
// Retell's X-Retell-Signature (HMAC-SHA256) is also checked and logged.

import { finishCall, runCallAction, type CallRow } from "../_shared/callactions.ts";
import { admin } from "../_shared/db.ts";
import { json } from "../_shared/http.ts";

const enc = new TextEncoder();

/** Retell signs with "v=<timestamp ms>,d=<hex HMAC-SHA256 of body + timestamp>" using the API key. */
async function signatureOk(raw: string, header: string | null, key: string | undefined): Promise<boolean | null> {
  if (!header || !key) return null;
  const m = header.match(/v=(\d+),d=([0-9a-f]+)/i);
  if (!m) return null;
  if (Math.abs(Date.now() - Number(m[1])) > 5 * 60_000) return false;
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(raw + m[1])));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === m[2].toLowerCase();
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("CALL_WEBHOOK_SECRET") ?? Deno.env.get("VAPI_WEBHOOK_SECRET");
  if (!secret || new URL(req.url).searchParams.get("token") !== secret) return json({ error: "Not allowed." }, 401);

  const raw = await req.text();
  const sig = await signatureOk(raw, req.headers.get("x-retell-signature"), Deno.env.get("RETELL_WEBHOOK_KEY") ?? Deno.env.get("RETELL_API_KEY"));
  if (sig === false) console.warn("retell-webhook: X-Retell-Signature did not match (token was valid)");

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    return json({ error: "Bad JSON." }, 400);
  }
  const retellCall = (body.call ?? {}) as { call_id?: string; metadata?: { zolo_call_id?: string }; disconnection_reason?: string; call_analysis?: { call_summary?: string } };
  const db = admin();
  const zoloId = retellCall.metadata?.zolo_call_id;
  const { data } = zoloId
    ? await db.from("calls").select("id, user_id, reason, status, outcome").eq("id", zoloId).maybeSingle()
    : await db.from("calls").select("id, user_id, reason, status, outcome").eq("vapi_call_id", retellCall.call_id ?? "").maybeSingle();
  const call = data as CallRow | null;

  // A function the agent called during the conversation.
  if (typeof body.name === "string") {
    const args = (body.args && typeof body.args === "object" ? body.args : {}) as Record<string, unknown>;
    const result = call ? await runCallAction(db, call, body.name, args) : "I couldn't find this reminder, but I'll leave it in the app.";
    return json({ result });
  }

  // Call lifecycle events.
  if (call && typeof body.event === "string") {
    if (body.event === "call_started") {
      await db.from("calls").update({ status: "ongoing" }).eq("id", call.id);
    } else if (body.event === "call_ended") {
      await finishCall(db, call, retellCall.disconnection_reason, null);
    } else if (body.event === "call_analyzed" && retellCall.call_analysis?.call_summary) {
      await db.from("calls").update({ summary: retellCall.call_analysis.call_summary }).eq("id", call.id);
    }
  }
  return new Response(null, { status: 204 });
});
