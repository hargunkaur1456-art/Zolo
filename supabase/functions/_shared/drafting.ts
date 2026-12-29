// Drafts the message to a student's manager about a clash.

import { z } from "npm:zod@3.23.8";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { generateJSON } from "./llm.ts";
import { payloadHash } from "./hash.ts";
import { formatLocal } from "./time.ts";

export interface EmailPayload { to: string; subject: string; body: string }

const draftSchema = z.object({ subject: z.string().min(3).max(120), body: z.string().min(20).max(2000) });
const draftJsonSchema = {
  type: "object",
  properties: { subject: { type: "string" }, body: { type: "string" } },
  required: ["subject", "body"],
};

interface Ev { title: string; starts_at: string; ends_at: string; kind: string }

export async function draftClashEmail(opts: {
  studentName: string;
  managerName: string | null;
  managerEmail: string;
  tz: string;
  shift: Ev;
  other: Ev;
  upcoming: Ev[];
  instruction?: string;
  previous?: EmailPayload;
}): Promise<EmailPayload> {
  const when = (e: Ev) => `${e.title}: ${formatLocal(e.starts_at, opts.tz)} to ${formatLocal(e.ends_at, opts.tz)}`;
  const schedule = opts.upcoming.slice(0, 40).map((e) => `- ${when(e)} (${e.kind})`).join("\n");
  const prompt = [
    `Student: ${opts.studentName || "the student"}. Manager: ${opts.managerName || "the manager"}.`,
    `Clash: their work shift "${when(opts.shift)}" overlaps "${when(opts.other)}".`,
    `Their schedule for the next two weeks:\n${schedule || "(none)"}`,
    opts.previous ? `Previous draft:\nSubject: ${opts.previous.subject}\n${opts.previous.body}` : "",
    opts.instruction ? `The student asked for this change: "${opts.instruction}"` : "",
    "Write a short, polite email from the student asking to swap or give up that shift. Offer one or two specific times they are actually free (not overlapping anything above). Sign it with the student's first name. Plain text, no placeholders.",
  ].filter(Boolean).join("\n\n");

  const out = await generateJSON({
    system: "You write brief, friendly, professional emails for a busy student. Never invent facts that are not in the schedule.",
    prompt,
    schema: draftSchema,
    jsonSchema: draftJsonSchema,
    temperature: 0.4,
  });
  return { to: opts.managerEmail, subject: out.subject.trim(), body: out.body.trim() };
}

/** Stores a draft as a pending action; any older pending draft for the same clash is superseded. */
export async function savePendingEmail(db: SupabaseClient, userId: string, conflictId: string | null, payload: EmailPayload) {
  if (conflictId) {
    await db.from("actions").update({ status: "superseded", decided_at: new Date().toISOString() })
      .eq("user_id", userId).eq("conflict_id", conflictId).eq("status", "pending");
  }
  const { data, error } = await db.from("actions").insert({
    user_id: userId,
    kind: "email",
    conflict_id: conflictId,
    payload,
    payload_hash: await payloadHash(payload),
  }).select().single();
  if (error) throw error;
  return data;
}
