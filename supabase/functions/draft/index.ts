// Drafts (or redrafts) the message to the student's manager about a clash.
// Body: { conflictId, instruction? }

import { admin, logActivity, requireUser } from "../_shared/db.ts";
import { HttpError, json, serve } from "../_shared/http.ts";
import { draftClashEmail, savePendingEmail, type EmailPayload } from "../_shared/drafting.ts";
import { DAY } from "../_shared/time.ts";

serve(async (req) => {
  const user = await requireUser(req);
  const { conflictId, instruction } = await req.json().catch(() => ({}));
  if (!conflictId) throw new HttpError(400, "Missing conflictId.");
  if (instruction && String(instruction).length > 500) throw new HttpError(400, "Keep the change request under 500 characters.");
  const db = admin();

  const { data: p } = await db.from("profiles").select("*").eq("id", user.id).single();
  if (!p?.manager_email) throw new HttpError(400, "Add your manager's email in Settings first.");
  const { data: c } = await db.from("conflicts").select("*").eq("id", conflictId).eq("user_id", user.id).single();
  if (!c) throw new HttpError(404, "That clash wasn't found.");
  const { data: pair } = await db.from("events").select("*").in("id", [c.event_a, c.event_b]);
  const shift = pair?.find((e) => e.kind === "work") ?? pair?.[0];
  const other = pair?.find((e) => e.id !== shift?.id);
  if (!shift || !other) throw new HttpError(404, "The events for this clash have changed. Pull to refresh.");

  const now = Date.now();
  const { data: upcoming } = await db.from("events").select("title, starts_at, ends_at, kind").eq("user_id", user.id)
    .gte("starts_at", new Date(now).toISOString()).lte("starts_at", new Date(now + 14 * DAY).toISOString()).order("starts_at");
  const { data: prev } = await db.from("actions").select("payload").eq("user_id", user.id).eq("conflict_id", conflictId)
    .eq("status", "pending").order("created_at", { ascending: false }).limit(1);

  const payload = await draftClashEmail({
    studentName: p.name ?? "", managerName: p.manager_name, managerEmail: p.manager_email, tz: p.timezone,
    shift, other, upcoming: upcoming ?? [], instruction: instruction ? String(instruction) : undefined,
    previous: prev?.[0]?.payload as EmailPayload | undefined,
  });
  const action = await savePendingEmail(db, user.id, conflictId, payload);
  await logActivity(db, user.id, "drafted", instruction ? "Revised your draft" : "Drafted a message", payload.subject);
  return json({ action });
});
