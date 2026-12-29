// Approve, dismiss or mark-sent a pending action. Nothing leaves Zolo without this.
// Body: { actionId, decision: "approve" | "dismiss" | "sent", payloadHash }
//
// Approval lock: the hash the app shows the student must match the stored
// payload's hash, so an approval can only ever release the exact text she saw.

import { admin, logActivity, requireUser } from "../_shared/db.ts";
import { HttpError, json, serve } from "../_shared/http.ts";
import { payloadHash } from "../_shared/hash.ts";
import { canSendEmail } from "../_shared/policy.ts";

serve(async (req) => {
  const user = await requireUser(req);
  const { actionId, decision, payloadHash: seenHash } = await req.json().catch(() => ({}));
  if (!actionId || !["approve", "dismiss", "sent"].includes(decision)) throw new HttpError(400, "Missing actionId or decision.");
  const db = admin();

  const { data: action } = await db.from("actions").select("*").eq("id", actionId).eq("user_id", user.id).single();
  if (!action) throw new HttpError(404, "That draft wasn't found.");
  const now = new Date().toISOString();

  if (decision === "dismiss") {
    if (action.status !== "pending") throw new HttpError(409, "That draft was already handled.");
    await db.from("actions").update({ status: "dismissed", decided_at: now }).eq("id", action.id);
    await logActivity(db, user.id, "dismissed", "You chose not to send a draft", action.payload.subject);
    return json({ ok: true });
  }

  if (decision === "sent") {
    // The student sent the approved email from her own mail app.
    if (action.status !== "approved") throw new HttpError(409, "Approve the draft first.");
    await db.from("actions").update({ status: "sent" }).eq("id", action.id);
    if (action.conflict_id) await db.from("conflicts").update({ status: "resolved" }).eq("id", action.conflict_id);
    await logActivity(db, user.id, "sent", `Sent to ${action.payload.to}`, action.payload.subject);
    return json({ ok: true });
  }

  // approve
  if (action.status !== "pending") throw new HttpError(409, "That draft was already handled.");
  const actual = await payloadHash(action.payload);
  if (actual !== action.payload_hash || seenHash !== actual) {
    await logActivity(db, user.id, "blocked", "Blocked an approval: the draft changed", "Review the latest version and approve again.");
    throw new HttpError(409, "This draft changed since you opened it. Review it again.");
  }
  const { data: profile } = await db.from("profiles").select("*").eq("id", user.id).single();
  const rule = canSendEmail(profile, action.payload.to);
  if (!rule.ok) {
    await logActivity(db, user.id, "blocked", "Lifeguard stopped an email", rule.reason);
    throw new HttpError(403, `Not sent: ${rule.reason}.`);
  }
  await db.from("approvals").insert({ action_id: action.id, user_id: user.id, payload_hash: actual });
  await db.from("actions").update({ status: "approved", decided_at: now }).eq("id", action.id);
  await logActivity(db, user.id, "approved", `You approved a message to ${action.payload.to}`, action.payload.subject);
  return json({ ok: true, payload: action.payload });
});
