// Briefing Calls: end-of-call results from the voice platform (Retell call events).
//   call_started  -> the call is ringing
//   call_ended    -> status, duration, why it ended
//   call_analyzed -> summary, transcript, extracted fields; retry or finish the briefing
// Deploy with --no-verify-jwt. Every request must carry a valid X-Retell-Signature.
import { stopCalls } from "../_shared/briefingdb.ts";
import { admin } from "../_shared/db.ts";
import { json } from "../_shared/http.ts";
import { callStatus, voiceProvider } from "../_shared/voice.ts";

const RETRY_AFTER_MS = 30 * 60_000;
const MAX_ATTEMPTS = 2; // the first call plus one retry, then give up for the day

const iso = (ms?: number) => (ms ? new Date(ms).toISOString() : null);
const bool = (v: unknown) => (v === true || v === "true" ? true : v === false || v === "false" ? false : null);

Deno.serve(async (req) => {
  const raw = await req.text();
  if (!(await voiceProvider().verify(raw, req.headers))) {
    console.warn("voice-webhook: bad or missing signature");
    return json({ error: "Not allowed." }, 401);
  }
  // deno-lint-ignore no-explicit-any
  let body: { event?: string; call?: any };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const { event, call } = body;
  if (!call?.call_id) return new Response(null, { status: 204 });

  const db = admin();
  const briefingId = call.metadata?.briefing_id ?? call.retell_llm_dynamic_variables?.briefing_id ?? null;
  const studentId = call.metadata?.student_id ?? null;

  // Make sure there's a history row (the call may have been started outside the scheduler).
  const { data: existing } = await db.from("voice_calls").select("id, user_id").eq("provider_call_id", call.call_id).maybeSingle();
  if (!existing) {
    if (!studentId) return new Response(null, { status: 204 });
    await db.from("voice_calls").insert({ user_id: studentId, briefing_id: briefingId, provider: "retell", provider_call_id: call.call_id, status: "queued" });
  }

  if (event === "call_started") {
    await db.from("voice_calls").update({ status: "ringing", started_at: iso(call.start_timestamp) ?? new Date().toISOString() }).eq("provider_call_id", call.call_id).eq("status", "queued");
    return new Response(null, { status: 204 });
  }

  const status = callStatus(call);
  const duration = call.start_timestamp && call.end_timestamp ? Math.round((call.end_timestamp - call.start_timestamp) / 1000) : null;
  const base = {
    status,
    ended_at: iso(call.end_timestamp),
    started_at: iso(call.start_timestamp),
    duration_s: duration,
    disconnection_reason: call.disconnection_reason ?? null,
  };

  if (event === "call_ended") {
    await db.from("voice_calls").update(base).eq("provider_call_id", call.call_id);
    return new Response(null, { status: 204 });
  }

  if (event !== "call_analyzed") return new Response(null, { status: 204 });

  const a = call.call_analysis ?? {};
  const x = a.custom_analysis_data ?? {};
  const optOut = bool(x.opt_out) === true;
  const callbackAt = typeof x.callback_requested_at === "string" && Number.isFinite(Date.parse(x.callback_requested_at)) ? new Date(x.callback_requested_at).toISOString() : null;
  await db.from("voice_calls").update({
    ...base,
    summary: a.call_summary ?? null,
    transcript: typeof call.transcript === "string" ? call.transcript.slice(0, 20_000) : null,
    reached_student: bool(x.reached_student),
    items_acknowledged: x.items_acknowledged ? String(x.items_acknowledged) : null,
    actions_taken: x.actions_taken ? String(x.actions_taken) : null,
    ...(optOut ? { opt_out: true } : {}),
    ...(callbackAt ? { callback_requested_at: callbackAt } : {}),
  }).eq("provider_call_id", call.call_id);

  const userId = existing?.user_id ?? studentId;
  if (optOut && userId) await stopCalls(db, userId, "Said stop on a briefing call");

  // Finish the briefing, or queue its retry or callback.
  if (briefingId) {
    const { data: b } = await db.from("briefings").select("status, attempts, next_attempt_at").eq("id", briefingId).maybeSingle();
    if (b && b.status === "calling") {
      const now = Date.now();
      const updated_at = new Date(now).toISOString();
      const callback = b.next_attempt_at && Date.parse(b.next_attempt_at) > now ? b.next_attempt_at : null;
      let next: Record<string, unknown> = { status, updated_at };
      if (optOut) next = { status: "stopped", next_attempt_at: null, updated_at };
      else if (callback) next = { status: "pending", next_attempt_at: callback, updated_at };
      else if (["no_answer", "busy", "voicemail"].includes(status) && (b.attempts ?? 0) < MAX_ATTEMPTS) {
        next = { status: "pending", next_attempt_at: new Date(now + RETRY_AFTER_MS).toISOString(), updated_at };
      }
      await db.from("briefings").update(next).eq("id", briefingId);
    }
  }
  return new Response(null, { status: 204 });
});
