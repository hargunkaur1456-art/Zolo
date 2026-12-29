// Runs every 15 minutes (pg_cron). For each student: find clashes, draft fixes,
// send nudges inside their limits, and place a reminder call when it's urgent.
// Deploy with --no-verify-jwt; it checks its own x-cron-secret header instead.

import { admin, logActivity } from "../_shared/db.ts";
import { env, HttpError, json, serve } from "../_shared/http.ts";
import { requireUser } from "../_shared/db.ts";
import { findClashes, type CalEvent } from "../_shared/conflicts.ts";
import { canCall, canNudge, isCallWorthy, type PolicyProfile } from "../_shared/policy.ts";
import { DAY, formatLocal, HOUR, localParts } from "../_shared/time.ts";
import { sendPush } from "../_shared/push.ts";
import { draftClashEmail, savePendingEmail } from "../_shared/drafting.ts";
import { syncUserFeeds } from "../_shared/feeds.ts";
import { studyBehind, weekStart } from "../_shared/goals.ts";
import { persona } from "../_shared/persona.ts";
import { placeReminderCall } from "../_shared/calls.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

serve(async (req) => {
  // Two callers: pg_cron (x-cron-secret, scans everyone) and the app after a
  // calendar sync (the student's JWT, scans only her).
  const db = admin();
  const fromCron = req.headers.get("x-cron-secret") === env("CRON_SECRET");
  let query = db.from("profiles").select("*").eq("onboarded", true);
  if (!fromCron) {
    const user = await requireUser(req).catch(() => {
      throw new HttpError(401, "Not allowed.");
    });
    query = query.eq("id", user.id);
  }
  const { data: profiles, error } = await query;
  if (error) throw error;
  const results: Record<string, string> = {};
  for (const p of profiles ?? []) {
    try {
      results[p.id] = await scanStudent(db, p);
    } catch (e) {
      console.error("scan failed for", p.id, e);
      results[p.id] = "error";
    }
  }
  return json({ scanned: Object.keys(results).length, results });
});

type Profile = PolicyProfile & {
  id: string; name: string | null; manager_name: string | null; push_token: string | null;
  assistant_name: string | null; tone: string | null; study_goal_hours: number | null;
};

async function scanStudent(db: SupabaseClient, p: Profile): Promise<string> {
  // Pull the latest shifts from connected shift-app links first, so new shifts count.
  await syncUserFeeds(db, p.id, p.timezone);
  const me = persona(p);
  const now = new Date();
  const { data: events } = await db.from("events").select("*").eq("user_id", p.id)
    .gte("ends_at", new Date(now.getTime() - HOUR).toISOString())
    .lte("starts_at", new Date(now.getTime() + 21 * DAY).toISOString())
    .order("starts_at");
  const evs = (events ?? []) as (CalEvent & { kind: string })[];
  const byId = new Map(evs.map((e) => [e.id, e]));
  const busyNow = evs.filter((e) => Date.parse(e.starts_at) <= now.getTime() && now.getTime() < Date.parse(e.ends_at));

  // nudges already sent today (in the student's time zone)
  const today = localParts(now, p.timezone).date;
  const { data: recentNudges } = await db.from("nudges").select("key, sent_at").eq("user_id", p.id)
    .gte("sent_at", new Date(now.getTime() - 30 * HOUR).toISOString());
  let nudgesToday = (recentNudges ?? []).filter((n) => localParts(new Date(n.sent_at), p.timezone).date === today).length;

  async function nudge(key: string, title: string, body: string, urgent: boolean, data: Record<string, unknown>) {
    const ok = canNudge(p, now, nudgesToday, busyNow, urgent);
    if (!ok.ok) return false;
    const { error } = await db.from("nudges").insert({ user_id: p.id, key, title, body });
    if (error) return false; // already sent (unique key)
    nudgesToday++;
    await sendPush(p.push_token, title, body, data);
    await logActivity(db, p.id, "nudged", title, body);
    return true;
  }

  // 1. Clashes
  const clashes = findClashes(evs).filter((c) => c.overlapEnd.getTime() > now.getTime());
  for (const c of clashes) {
    const { data: inserted } = await db.from("conflicts").upsert({
      user_id: p.id, event_a: c.a.id, event_b: c.b.id,
      overlap_start: c.overlapStart.toISOString(), overlap_end: c.overlapEnd.toISOString(),
    }, { onConflict: "user_id,event_a,event_b", ignoreDuplicates: true }).select();
    const conflict = inserted?.[0];
    if (!conflict) continue; // known clash
    const shift = c.a.kind === "work" ? c.a : c.b.kind === "work" ? c.b : null;
    const other = shift === c.a ? c.b : c.a;
    await logActivity(db, p.id, "found_clash", `Found a clash: ${c.a.title} and ${c.b.title}`, formatLocal(c.overlapStart, p.timezone));
    if (shift && p.manager_email) {
      try {
        const payload = await draftClashEmail({
          studentName: p.name ?? "", managerName: p.manager_name, managerEmail: p.manager_email, tz: p.timezone,
          shift, other, upcoming: evs,
        });
        await savePendingEmail(db, p.id, conflict.id, payload);
        await logActivity(db, p.id, "drafted", `Drafted a message to ${p.manager_name ?? p.manager_email}`, payload.subject);
      } catch (e) {
        console.error("draft failed", e);
      }
    }
    const soon = c.overlapStart.getTime() - now.getTime() < 48 * HOUR;
    await nudge(`conflict:${conflict.id}:new`, "I spotted a clash", `${shift?.title ?? c.a.title} overlaps ${other.title} (${formatLocal(c.overlapStart, p.timezone)}).${shift && p.manager_email ? " I drafted a note for you to approve." : ""}`, soon, { screen: "zolo", conflictId: conflict.id });
  }

  // 2. Deadlines: a nudge a week out, 3 days out and the day before
  const { data: deadlines } = await db.from("deadlines").select("*").eq("user_id", p.id).eq("status", "open")
    .gte("due_at", now.toISOString()).lte("due_at", new Date(now.getTime() + 8 * DAY).toISOString());
  for (const d of deadlines ?? []) {
    const left = Date.parse(d.due_at) - now.getTime();
    const stage = left <= DAY ? "1d" : left <= 3 * DAY ? "3d" : left <= 7 * DAY ? "7d" : null;
    if (!stage) continue;
    const label = { "1d": "is due tomorrow", "3d": "is due in 3 days", "7d": "is due in a week" }[stage];
    await nudge(`deadline:${d.id}:${stage}`, d.title, `${d.course ? d.course + ": " : ""}${d.title} ${label} (${formatLocal(d.due_at, p.timezone)}).`, stage === "1d" && d.stakes === "high", { screen: "deadlines", deadlineId: d.id });
  }
  // "Submitted yet?" 2 hours before an assignment is due, unless it's marked submitted. Steps are skipped.
  for (const d of deadlines ?? []) {
    const left = Date.parse(d.due_at) - now.getTime();
    if (d.parent_id || d.submitted || !["assignment", "other"].includes(d.kind) || left <= 0 || left > 2 * HOUR) continue;
    await nudge(`deadline:${d.id}:submit`, "Submitted yet?", `${d.course ? d.course + " " : ""}${d.title} is due at ${formatLocal(d.due_at, p.timezone)}. Mark it submitted in Zolo once it's in.`, true, { screen: "deadlines", deadlineId: d.id });
  }

  // 3. "Remind me later" from a call
  const { data: later } = await db.from("calls").select("*").eq("user_id", p.id).eq("outcome", "remind_later")
    .lte("remind_after", now.toISOString());
  for (const c of later ?? []) {
    await nudge(`call:${c.id}:remind`, `Your reminder from ${me.name}`, c.reason, true, { screen: "home" });
  }

  // 3b. Reminders the student asked for: one nudge when due, and a follow-up a day later if it's still open.
  const { data: dueReminders } = await db.from("reminders").select("id, text, due_at").eq("user_id", p.id).eq("status", "open")
    .lte("due_at", now.toISOString()).gte("due_at", new Date(now.getTime() - 8 * DAY).toISOString());
  for (const r of dueReminders ?? []) {
    await nudge(`reminder:${r.id}:due`, `Reminder from ${me.name}`, r.text, true, { screen: "zolo", reminderId: r.id });
    if (now.getTime() - Date.parse(r.due_at) >= DAY) {
      await nudge(`reminder:${r.id}:followup`, "Did you get to this?", `${r.text}. Mark it done in ${me.name} when it's sorted.`, false, { screen: "zolo", reminderId: r.id });
    }
  }

  // 3c. Weekly study goal: from Thursday, a nudge if they're under half of it.
  if (p.study_goal_hours) {
    const week = weekStart(today);
    const { data: logged } = await db.from("study_log").select("minutes").eq("user_id", p.id).gte("studied_on", week);
    const minutes = (logged ?? []).reduce((m, s) => m + s.minutes, 0);
    if (studyBehind(p.study_goal_hours, minutes, today)) {
      const nextBlock = evs.find((e) => e.title.startsWith("Study ·") && Date.parse(e.starts_at) > now.getTime());
      const done = (minutes / 60).toFixed(minutes % 60 ? 1 : 0);
      await nudge(`study:${week}:behind`, "Study goal check-in",
        `${done} of ${p.study_goal_hours} study hours done this week.${nextBlock ? ` Your next block: ${nextBlock.title.replace("Study · ", "")}, ${formatLocal(nextBlock.starts_at, p.timezone)}.` : ""}`,
        false, { screen: "home" });
    }
  }

  // 4. Urgent reminder call (at most one per scan, and the rules engine caps it at one a day)
  const { data: recentCalls } = await db.from("calls").select("id, conflict_id, deadline_id, created_at").eq("user_id", p.id)
    .neq("reason", "Test call").gte("created_at", new Date(now.getTime() - 7 * DAY).toISOString());
  const callsToday = (recentCalls ?? []).filter((c) => localParts(new Date(c.created_at), p.timezone).date === today).length;
  const calledFor = new Set((recentCalls ?? []).flatMap((c) => [c.conflict_id, c.deadline_id]).filter(Boolean));
  const nudgedAt = async (prefix: string) => {
    const { data } = await db.from("nudges").select("sent_at").eq("user_id", p.id).like("key", `${prefix}%`).order("sent_at").limit(1);
    return data?.[0] ? new Date(data[0].sent_at) : null;
  };

  const callGate = canCall(p, now, callsToday, busyNow);
  if (!callGate.ok) return `ok (no call: ${callGate.reason})`;

  const { data: openConflicts } = await db.from("conflicts").select("*").eq("user_id", p.id).eq("status", "open");
  for (const c of openConflicts ?? []) {
    if (calledFor.has(c.id)) continue;
    const a = byId.get(c.event_a), b = byId.get(c.event_b);
    if (!a || !b) continue;
    const highStakes = a.kind === "work" || b.kind === "work";
    if (!isCallWorthy({ dueAt: new Date(c.overlap_start), highStakes, nudgedAt: await nudgedAt(`conflict:${c.id}`), resolved: false }, now)) continue;
    const reminder = `${a.title} still clashes with ${b.title} on ${formatLocal(c.overlap_start, p.timezone)}, and it isn't sorted yet.`;
    return await call(db, p, reminder, { conflict_id: c.id });
  }
  for (const d of deadlines ?? []) {
    if (calledFor.has(d.id)) continue;
    if (!isCallWorthy({ dueAt: new Date(d.due_at), highStakes: d.stakes === "high", nudgedAt: await nudgedAt(`deadline:${d.id}`), resolved: d.status === "done" }, now)) continue;
    const reminder = `${d.title} is due ${formatLocal(d.due_at, p.timezone)}, and it isn't marked done yet.`;
    return await call(db, p, reminder, { deadline_id: d.id });
  }
  return "ok";
}

async function call(db: SupabaseClient, p: Profile, reminder: string, link: { conflict_id?: string; deadline_id?: string }): Promise<string> {
  const { data: row, error } = await db.from("calls").insert({ user_id: p.id, reason: reminder, ...link }).select().single();
  if (error) throw error;
  try {
    const me = persona(p);
    const { id } = await placeReminderCall({
      phone: p.phone!, studentName: (p.name ?? "there").split(" ")[0], reminder, callRowId: row.id, assistantName: me.name, tone: me.tone,
    });
    await db.from("calls").update({ vapi_call_id: id, status: "ringing" }).eq("id", row.id);
    await logActivity(db, p.id, "called", "Called you with an urgent reminder", reminder);
    return "called";
  } catch (e) {
    await db.from("calls").update({ status: "failed", summary: String(e) }).eq("id", row.id);
    throw e;
  }
}
