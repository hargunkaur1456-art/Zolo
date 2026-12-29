// Briefing Calls, for the signed-in student (Settings):
//   { action: "start_verify", phone }      -> texts a 6-digit code
//   { action: "confirm_verify", code }     -> marks the number verified
//   { action: "set", opt_in?, time?, consent_text? } -> consent on/off (saved with timestamp + wording), call time
//   { action: "call_now" }                 -> builds today's briefing and calls now (same consent + hours rules)
//   { action: "preview" }                  -> the briefing that would be read right now
import { briefingText } from "../_shared/briefing.ts";
import { callBlocker, firstName, getBriefing, placeBriefingCall, PROFILE_FIELDS, saveBriefing, stopCalls, type BriefingProfile } from "../_shared/briefingdb.ts";
import { admin, requireUser } from "../_shared/db.ts";
import { HttpError, json, serve } from "../_shared/http.ts";
import { sendSms, smsConfigured } from "../_shared/sms.ts";

const E164 = /^\+[1-9]\d{7,14}$/;

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  const db = admin();
  const { data: p, error } = await db.from("profiles").select(PROFILE_FIELDS).eq("id", user.id).single();
  if (error || !p) throw new HttpError(404, "Profile not found.");
  const profile = p as BriefingProfile;
  const now = new Date();

  switch (body.action) {
    case "start_verify": {
      const phone = String(body.phone ?? "").replace(/[\s().-]/g, "");
      if (!E164.test(phone)) throw new HttpError(400, "Enter your number with the country code, like +15065550142.");
      if (!smsConfigured()) throw new HttpError(503, "Text messages aren't set up yet, so numbers can't be verified. Try again later.");
      const { data: last } = await db.from("phone_verifications").select("created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (last && now.getTime() - Date.parse(last.created_at) < 60_000) throw new HttpError(429, "Wait a minute before asking for another code.");
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
      await db.from("phone_verifications").insert({ user_id: user.id, phone, code_hash: await sha256(`${user.id}:${code}`), expires_at: new Date(now.getTime() + 10 * 60_000).toISOString() });
      const sent = await sendSms(phone, `Your Zolo code is ${code}. It expires in 10 minutes. If you didn't ask for it, ignore this text.`);
      if (!sent) throw new HttpError(502, "The text didn't go through. Check the number and try again.");
      return json({ ok: true });
    }

    case "confirm_verify": {
      const code = String(body.code ?? "").trim();
      const { data: v } = await db.from("phone_verifications").select("id, phone, code_hash, attempts, expires_at")
        .eq("user_id", user.id).is("verified_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (!v || Date.parse(v.expires_at) < now.getTime()) throw new HttpError(400, "That code has expired. Ask for a new one.");
      if (v.attempts >= 5) throw new HttpError(429, "Too many tries. Ask for a new code.");
      if ((await sha256(`${user.id}:${code}`)) !== v.code_hash) {
        await db.from("phone_verifications").update({ attempts: v.attempts + 1 }).eq("id", v.id);
        throw new HttpError(400, "That code isn't right. Check the text and try again.");
      }
      await db.from("phone_verifications").update({ verified_at: now.toISOString() }).eq("id", v.id);
      await db.from("profiles").update({ briefing_phone: v.phone, briefing_phone_verified_at: now.toISOString() }).eq("id", user.id);
      return json({ ok: true, phone: v.phone });
    }

    case "set": {
      const patch: Record<string, unknown> = {};
      if (typeof body.time === "string") {
        if (!/^(09|1\d|20):[0-5]\d$/.test(body.time)) throw new HttpError(400, "Pick a time between 9:00 am and 8:59 pm.");
        patch.briefing_time = body.time;
      }
      if (body.opt_in === true) {
        if (!profile.briefing_phone_verified_at) throw new HttpError(400, "Verify your phone number first.");
        const wording = String(body.consent_text ?? "").trim();
        if (wording.length < 40) throw new HttpError(400, "Please agree to the call terms first.");
        Object.assign(patch, { briefing_opt_in: true, briefing_consent_at: now.toISOString(), briefing_consent_text: wording, briefing_opted_out_at: null });
      }
      if (Object.keys(patch).length) await db.from("profiles").update(patch).eq("id", user.id);
      if (body.opt_in === false) await stopCalls(db, user.id, "Switched off in Settings");
      return json({ ok: true });
    }

    case "preview": {
      const b = await getBriefing(db, user.id, now, profile.timezone);
      return json({ briefing: b, text: briefingText(b, firstName(profile)) });
    }

    case "call_now": {
      const blocker = callBlocker(profile, now);
      if (blocker) throw new HttpError(400, blocker);
      const b = await getBriefing(db, user.id, now, profile.timezone);
      if (b.empty) return json({ ok: true, empty: true, message: "You're all clear: nothing due, clashing or new, so there's nothing to call about." });
      const id = await saveBriefing(db, profile, b, "on_demand", now);
      const r = await placeBriefingCall(db, profile, id!, b);
      if (!r.ok) throw new HttpError(502, "The call couldn't be placed. Try again in a minute.");
      return json({ ok: true, message: "Calling you now." });
    }

    default:
      throw new HttpError(400, "Unknown action.");
  }
});
