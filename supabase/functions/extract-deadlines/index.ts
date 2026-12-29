// Reads an uploaded course outline (PDF) and saves every due date it finds.
// Body: { documentId }

import { z } from "npm:zod@3.23.8";
import { Buffer } from "node:buffer";
import { admin, logActivity, requireUser } from "../_shared/db.ts";
import { HttpError, json, serve } from "../_shared/http.ts";
import { generateJSON } from "../_shared/llm.ts";

const item = z.object({
  title: z.string().min(2).max(160),
  course: z.string().max(80).nullable(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  due_time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  kind: z.enum(["assignment", "quiz", "exam", "admin", "other"]),
  weight_percent: z.number().min(0).max(100).nullable(),
});
const schema = z.object({ deadlines: z.array(item).max(80) });
const jsonSchema = {
  type: "object",
  properties: {
    deadlines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          course: { type: ["string", "null"] },
          due_date: { type: "string", description: "YYYY-MM-DD" },
          due_time: { type: ["string", "null"], description: "HH:MM, 24-hour, or null if not given" },
          kind: { type: "string", enum: ["assignment", "quiz", "exam", "admin", "other"] },
          weight_percent: { type: ["number", "null"] },
        },
        required: ["title", "course", "due_date", "due_time", "kind", "weight_percent"],
      },
    },
  },
  required: ["deadlines"],
};

serve(async (req) => {
  const user = await requireUser(req);
  const { documentId } = await req.json().catch(() => ({}));
  if (!documentId) throw new HttpError(400, "Missing documentId.");
  const db = admin();

  const { data: doc } = await db.from("documents").select("*").eq("id", documentId).eq("user_id", user.id).single();
  if (!doc) throw new HttpError(404, "That file wasn't found.");
  const { data: profile } = await db.from("profiles").select("timezone").eq("id", user.id).single();
  const tz = profile?.timezone ?? "America/Halifax";

  const { data: file, error: dlErr } = await db.storage.from("documents").download(doc.storage_path);
  if (dlErr || !file) throw new HttpError(404, "Couldn't open the uploaded file.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 15 * 1024 * 1024) throw new HttpError(413, "That PDF is over 15 MB. Try a smaller file.");

  try {
    const year = new Date().getFullYear();
    const out = await generateJSON({
      system: "You extract every dated deliverable (assignments, quizzes, tests, exams, labs, forms) from a course outline.",
      prompt: `List every due date in this course outline. If a date has no year, assume the academic year around ${year}. Skip items with no specific date. Use null when a time, course code or weight isn't stated.`,
      pdfBase64: Buffer.from(bytes).toString("base64"),
      schema,
      jsonSchema,
    });

    const rows = out.deadlines.map((d) => {
      const local = `${d.due_date}T${d.due_time ?? "23:59"}:00`;
      return {
        user_id: user.id,
        document_id: doc.id,
        title: d.title,
        course: d.course,
        due_at: zonedToUtc(local, tz).toISOString(),
        kind: d.kind,
        stakes: d.kind === "exam" || (d.weight_percent ?? 0) >= 15 ? "high" : "normal",
      };
    });
    if (rows.length) {
      const { error } = await db.from("deadlines").insert(rows);
      if (error) throw error;
    }
    await db.from("documents").update({ status: "processed", error: null }).eq("id", doc.id);
    await logActivity(db, user.id, "extracted", `Found ${rows.length} due dates in ${doc.file_name}`);
    return json({ count: rows.length });
  } catch (e) {
    await db.from("documents").update({ status: "failed", error: String(e).slice(0, 300) }).eq("id", doc.id);
    throw new HttpError(422, "I couldn't read due dates from that PDF. Check it's a course outline and try again.");
  }
});

/** Converts a wall-clock time in `tz` to a UTC Date. */
function zonedToUtc(local: string, tz: string): Date {
  const guess = new Date(local + "Z");
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(guess).map((x) => [x.type, x.value]));
  const asLocal = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return new Date(guess.getTime() - (asLocal - guess.getTime()));
}
