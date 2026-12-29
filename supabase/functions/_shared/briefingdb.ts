// Briefing Calls, database side: load a student's data, build the briefing, check consent and
// calling hours, and place the call through the voice layer.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { briefingVariables, buildBriefing, type Briefing } from "./briefing.ts";
import { inWindow, localParts, timeToMinutes } from "./time.ts";
import { voiceProvider } from "./voice.ts";
import { inCallingHours } from "./whenparse.ts";

const DAY = 86_400_000;

export const PROFILE_FIELDS =
  "id, name, timezone, bed_time, wake_time, push_token, briefing_opt_in, briefing_time, briefing_phone, briefing_phone_verified_at, briefing_consent_at";

export interface BriefingProfile {
  id: string;
  name: string | null;
  timezone: string;
  bed_time: string;
  wake_time: string;
  push_token: string | null;
  briefing_opt_in: boolean;
  briefing_time: string;
  briefing_phone: string | null;
  briefing_phone_verified_at: string | null;
  briefing_consent_at: string | null;
}

export const firstName = (p: { name: string | null }) => (p.name ?? "").trim().split(/\s+/)[0] || "there";

/** getBriefing(studentId, now): what's due, clashing and important, ranked and capped at 5. */
export async function getBriefing(db: SupabaseClient, studentId: string, now = new Date(), tz?: string): Promise<Briefing> {
  const n = now.getTime();
  const zone = tz ?? ((await db.from("profiles").select("timezone").eq("id", studentId).single()).data?.timezone as string | undefined) ?? "America/Halifax";
  const [dl, ev, rem] = await Promise.all([
    db.from("deadlines")
      .select("id, title, course, due_at, kind, status, stakes, submitted, parent_id, estimate_hours, prev_due_at, due_changed_at")
      .eq("user_id", studentId).eq("status", "open")
      .gte("due_at", new Date(n - 7 * DAY).toISOString()).lte("due_at", new Date(n + 14 * DAY).toISOString()),
    db.from("events")
      .select("id, title, starts_at, ends_at, all_day, kind")
      .eq("user_id", studentId)
      .lt("starts_at", new Date(n + 7 * DAY).toISOString()).gt("ends_at", now.toISOString()),
    db.from("reminders")
      .select("id, text, due_at")
      .eq("user_id", studentId).eq("status", "open")
      .gte("due_at", new Date(n - DAY).toISOString()).lte("due_at", new Date(n + DAY).toISOString()),
  ]);
  for (const r of [dl, ev, rem]) if (r.error) throw r.error;
  return buildBriefing({ deadlines: dl.data ?? [], events: ev.data ?? [], reminders: rem.data ?? [], now, tz: zone });
}

/** Why we can't call this student right now, or null if we can. Consent first, then the clock. */
export function callBlocker(p: BriefingProfile, now: Date): string | null {
  if (!p.briefing_opt_in || !p.briefing_consent_at) return "Briefing calls are switched off.";
  if (!p.briefing_phone || !p.briefing_phone_verified_at) return "Verify your phone number first.";
  if (!inCallingHours(now, p.timezone)) return "Calls only go out between 9 am and 9 pm your time.";
  const m = localParts(now, p.timezone).minutes;
  if (inWindow(m, timeToMinutes(p.bed_time), timeToMinutes(p.wake_time))) return "It's your quiet hours.";
  return null;
}

/** Saves a briefing and returns its row id. */
export async function saveBriefing(db: SupabaseClient, p: BriefingProfile, b: Briefing, kind: "scheduled" | "on_demand", now: Date, status = "pending"): Promise<string | null> {
  const { data, error } = await db.from("briefings")
    .insert({ user_id: p.id, local_date: localParts(now, p.timezone).date, kind, payload: b, status })
    .select("id").single();
  if (error) {
    if (error.code === "23505") return null; // already have today's scheduled briefing
    throw error;
  }
  return data.id as string;
}

/** Places the call for a saved briefing and records it in the call history. */
export async function placeBriefingCall(db: SupabaseClient, p: BriefingProfile, briefingId: string, b: Briefing): Promise<{ ok: true; callId: string } | { ok: false; error: string }> {
  const { data: claimed } = await db.from("briefings")
    .update({ status: "calling", updated_at: new Date().toISOString(), next_attempt_at: null })
    .eq("id", briefingId).in("status", ["pending"]).select("attempts").maybeSingle();
  if (!claimed) return { ok: false, error: "This briefing is already being called." };
  await db.from("briefings").update({ attempts: (claimed.attempts ?? 0) + 1 }).eq("id", briefingId);
  try {
    const { callId } = await voiceProvider().placeCall({
      to: p.briefing_phone!,
      variables: briefingVariables(b, firstName(p), briefingId),
      metadata: { student_id: p.id, briefing_id: briefingId },
    });
    await db.from("voice_calls").insert({ user_id: p.id, briefing_id: briefingId, provider: voiceProvider().name, provider_call_id: callId, status: "queued" });
    return { ok: true, callId };
  } catch (e) {
    console.error("placeBriefingCall", e);
    await db.from("briefings").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", briefingId);
    await db.from("voice_calls").insert({ user_id: p.id, briefing_id: briefingId, status: "failed", summary: "The call couldn't be placed." });
    return { ok: false, error: (e as Error).message };
  }
}

/** Opt-out: takes effect immediately and cancels anything queued. */
export async function stopCalls(db: SupabaseClient, studentId: string, how: string): Promise<void> {
  const at = new Date().toISOString();
  await db.from("profiles").update({ briefing_opt_in: false, briefing_opted_out_at: at }).eq("id", studentId);
  await db.from("briefings").update({ status: "stopped", next_attempt_at: null, updated_at: at }).eq("user_id", studentId).eq("status", "pending");
  await db.from("activity").insert({ user_id: studentId, kind: "settings", title: "Briefing calls stopped", detail: how });
}
