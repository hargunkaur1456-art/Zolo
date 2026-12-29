// Receives Vapi server messages for reminder calls: tool calls during the call
// (send_plan, remind_later, not_now) and the end-of-call report.
// Deploy with --no-verify-jwt; it checks ?token= against VAPI_WEBHOOK_SECRET.

import { finishCall, runCallAction } from "../_shared/callactions.ts";
import { admin } from "../_shared/db.ts";
import { env, json, serve } from "../_shared/http.ts";

serve(async (req) => {
  const token = new URL(req.url).searchParams.get("token");
  if (token !== env("VAPI_WEBHOOK_SECRET")) return json({ error: "Not allowed." }, 401);
  const { message } = await req.json().catch(() => ({ message: null }));
  if (!message) return json({ ok: true });
  const db = admin();

  const zoloId = message.call?.metadata?.zolo_call_id as string | undefined;
  const { data: call } = zoloId
    ? await db.from("calls").select("*").eq("id", zoloId).single()
    : await db.from("calls").select("*").eq("vapi_call_id", message.call?.id ?? "").single();

  if (message.type === "tool-calls") {
    const results = [];
    for (const tc of message.toolCallList ?? []) {
      const name = tc.function?.name ?? tc.name;
      let args: Record<string, unknown> = {};
      try { args = typeof tc.function?.arguments === "string" ? JSON.parse(tc.function.arguments) : (tc.function?.arguments ?? {}); } catch { /* keep {} */ }
      const result = call ? await runCallAction(db, call, name, args) : "Done.";
      results.push({ toolCallId: tc.id, result });
    }
    return json({ results });
  }

  // "ended" is recorded by the end-of-call report (finishCall), which also handles no-answer pushes.
  if (message.type === "status-update" && call && message.status && message.status !== "ended") {
    await db.from("calls").update({ status: message.status }).eq("id", call.id);
  }

  if (message.type === "end-of-call-report" && call) {
    await finishCall(db, call, message.endedReason, (message.analysis?.summary ?? message.summary ?? null) as string | null);
  }
  return json({ ok: true });
});
