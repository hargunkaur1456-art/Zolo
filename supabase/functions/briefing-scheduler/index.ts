// Briefing Calls scheduler. pg_cron calls this every 5 minutes (x-cron-secret).
// 1) Opted-in students whose briefing time has come today: build the briefing, then call,
//    or send a "you're all clear" push when there's nothing to say.
// 2) Retries (no answer, busy, voicemail) and callbacks the student asked for.
// Deploy with --no-verify-jwt; it checks its own x-cron-secret header.
import { briefingText } from "../_shared/briefing.ts";
import { callBlocker, firstName, getBriefing, placeBriefingCall, PROFILE_FIELDS, saveBriefing, type BriefingProfile } from "../_shared/briefingdb.ts";
import { admin } from "../_shared/db.ts";
import { env, HttpError, json, serve } from "../_shared/http.ts";
import { sendPush } from "../_shared/push.ts";
import { localParts, timeToMinutes } from "../_shared/time.ts";

const CATCH_UP_MIN = 60; // if a run is missed, still call within the hour after the chosen time

serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== env("CRON_SECRET")) throw new HttpError(401, "Not allowed.");
  const db = admin();
  const now = new Date();
  const out = { scheduled: 0, called: 0, clear: 0, skipped: 0, retried: 0, errors: 0 };

  // 1) Today's scheduled briefings
  const { data: students } = await db.from("profiles").select(PROFILE_FIELDS)
    .eq("briefing_opt_in", true).not("briefing_phone_verified_at", "is", null).not("briefing_consent_at", "is", null);
  for (const p of (students ?? []) as BriefingProfile[]) {
    try {
      const local = localParts(now, p.timezone);
      const start = timeToMinutes(p.briefing_time || "09:00");
      if (local.minutes < start || local.minutes >= start + CATCH_UP_MIN) continue;
      const { data: done } = await db.from("briefings").select("id").eq("user_id", p.id).eq("kind", "scheduled").eq("local_date", local.date).maybeSingle();
      if (done) continue;
      out.scheduled++;

      const b = await getBriefing(db, p.id, now, p.timezone);
      if (b.empty) {
        if (await saveBriefing(db, p, b, "scheduled", now, "skipped_clear")) {
          out.clear++;
          await sendPush(p.push_token, "You're all clear today", briefingText(b, firstName(p)));
        }
        continue;
      }
      if (callBlocker(p, now)) {
        await saveBriefing(db, p, b, "scheduled", now, "skipped_hours");
        out.skipped++;
        continue;
      }
      const id = await saveBriefing(db, p, b, "scheduled", now);
      if (!id) continue;
      const r = await placeBriefingCall(db, p, id, b);
      r.ok ? out.called++ : out.errors++;
    } catch (e) {
      console.error("scheduler", p.id, e);
      out.errors++;
    }
  }

  // 2) Retries and callbacks that are due
  const { data: due } = await db.from("briefings").select("id, user_id")
    .eq("status", "pending").not("next_attempt_at", "is", null).lte("next_attempt_at", now.toISOString()).limit(100);
  for (const row of due ?? []) {
    try {
      const { data } = await db.from("profiles").select(PROFILE_FIELDS).eq("id", row.user_id).single();
      const p = data as BriefingProfile;
      if (callBlocker(p, now)) {
        await db.from("briefings").update({ status: p.briefing_opt_in ? "skipped_hours" : "stopped", next_attempt_at: null, updated_at: now.toISOString() }).eq("id", row.id);
        continue;
      }
      // Fresh data for the retry: things may have changed since the first try.
      const b = await getBriefing(db, row.user_id, now, p.timezone);
      if (b.empty) {
        await db.from("briefings").update({ status: "skipped_clear", payload: b, next_attempt_at: null, updated_at: now.toISOString() }).eq("id", row.id);
        continue;
      }
      await db.from("briefings").update({ payload: b }).eq("id", row.id);
      const r = await placeBriefingCall(db, p, row.id, b);
      r.ok ? out.retried++ : out.errors++;
    } catch (e) {
      console.error("scheduler retry", row.id, e);
      out.errors++;
    }
  }

  return json(out);
});
