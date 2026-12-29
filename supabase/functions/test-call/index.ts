// Lets a student hear a reminder call once, from Settings. Still respects
// "calls on", a valid number, quiet hours and one test per 10 minutes.

import { admin, logActivity, requireUser } from "../_shared/db.ts";
import { HttpError, json, serve } from "../_shared/http.ts";
import { isSleeping } from "../_shared/policy.ts";
import { persona } from "../_shared/persona.ts";
import { placeReminderCall } from "../_shared/calls.ts";

serve(async (req) => {
  const user = await requireUser(req);
  const db = admin();
  const { data: p } = await db.from("profiles").select("*").eq("id", user.id).single();
  if (!p?.calls_enabled) throw new HttpError(400, "Turn on urgent calls in Settings first.");
  if (!p.phone || !/^\+[1-9]\d{7,14}$/.test(p.phone)) throw new HttpError(400, "Add your phone number with country code, like +15065550142.");
  if (isSleeping(p, new Date())) throw new HttpError(400, "It's inside your quiet hours, so Zolo won't call now.");
  const { data: recent } = await db.from("calls").select("id").eq("user_id", user.id)
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if (recent?.length) throw new HttpError(429, "Zolo called recently. Try again in a few minutes.");

  const reminder = "this is a test call, so you know what my urgent reminders sound like.";
  const { data: row } = await db.from("calls").insert({ user_id: user.id, reason: "Test call", status: "queued" }).select().single();
  const me = persona(p);
  const { id } = await placeReminderCall({
    phone: p.phone, studentName: (p.name ?? "there").split(" ")[0], reminder, callRowId: row!.id, assistantName: me.name, tone: me.tone,
  });
  await db.from("calls").update({ vapi_call_id: id, status: "ringing" }).eq("id", row!.id);
  await logActivity(db, user.id, "called", "Placed a test call", p.phone.replace(/\d(?=\d{4})/g, "•"));
  return json({ ok: true });
});
