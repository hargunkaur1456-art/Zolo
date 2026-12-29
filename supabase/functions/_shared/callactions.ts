// What happens when a student answers during a reminder call ("text me the plan", "remind me later",
// "not now"), and when a call ends. Shared by the Vapi and Retell webhooks so both behave the same.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { logActivity } from "./db.ts";
import { sendPush } from "./push.ts";

export interface CallRow {
  id: string;
  user_id: string;
  reason: string;
  status: string | null;
  outcome: string | null;
}

/** Runs one in-call action and returns what the voice agent should say about it. */
export async function runCallAction(db: SupabaseClient, call: CallRow, name: string, args: Record<string, unknown>): Promise<string> {
  const { data: p } = await db.from("profiles").select("push_token").eq("id", call.user_id).single();
  if (name === "send_plan") {
    await db.from("calls").update({ outcome: "sent_plan" }).eq("id", call.id);
    await sendPush(p?.push_token ?? null, "Your plan from Zolo", call.reason + " Open Zolo to review the draft.", { screen: "zolo" });
    await logActivity(db, call.user_id, "nudged", "Sent you the plan after the call", call.reason);
    return "The plan is on its way to the Zolo app.";
  }
  if (name === "remind_later") {
    const minutes = Math.min(Math.max(Number(args.minutes) || 120, 15), 24 * 60);
    await db.from("calls").update({ outcome: "remind_later", remind_after: new Date(Date.now() + minutes * 60_000).toISOString() }).eq("id", call.id);
    return `Okay, I'll remind them in about ${minutes} minutes.`;
  }
  if (name === "not_now") {
    await db.from("calls").update({ outcome: "not_now" }).eq("id", call.id);
    return "Okay, no more reminders about this today.";
  }
  return "Unknown action.";
}

/** Records how a call ended. If nobody picked up, sends a push so the reminder isn't lost. */
export async function finishCall(db: SupabaseClient, call: CallRow, endedReason: string | null | undefined, summary: string | null | undefined) {
  const noAnswer = endedReason ? /no[-_]?answer|voicemail|busy|fail|not[-_]?connected|dial/i.test(endedReason) : false;
  await db.from("calls").update({
    status: "ended",
    outcome: call.outcome ?? (noAnswer ? "no_answer" : "answered"),
    ...(summary ? { summary } : {}),
  }).eq("id", call.id);
  if (call.status === "ended") return; // already recorded (webhooks can repeat)
  if (noAnswer) {
    const { data: p } = await db.from("profiles").select("push_token").eq("id", call.user_id).single();
    await sendPush(p?.push_token ?? null, "Zolo tried to call", call.reason, { screen: "home" });
  }
  await logActivity(db, call.user_id, "called", noAnswer ? "Called, no answer (left a note in the app)" : "Reminder call finished", call.reason);
}
