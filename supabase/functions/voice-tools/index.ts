// Briefing Calls: the agent's follow-up tools (Retell custom functions POST here).
//   { name, args, call } -> { result: "<what the agent should know>" }
// Deploy with --no-verify-jwt. Every request must carry a valid X-Retell-Signature.
// The briefing itself arrives as call variables, so tools are only for follow-ups.
import { briefingText, whenWords, type Briefing, type BriefingItem } from "../_shared/briefing.ts";
import { firstName, stopCalls } from "../_shared/briefingdb.ts";
import { admin } from "../_shared/db.ts";
import { json } from "../_shared/http.ts";
import { sendPush } from "../_shared/push.ts";
import { voiceProvider } from "../_shared/voice.ts";
import { inCallingHours, parseWhen } from "../_shared/whenparse.ts";

const TIMEOUT_MS = 12_000; // the tool is configured with 15 s; answer well before that

type Ctx = {
  db: ReturnType<typeof admin>;
  briefingId: string;
  callId: string | null;
  userId: string;
  briefing: Briefing;
  profile: { name: string | null; timezone: string; push_token: string | null };
  now: Date;
};

function findItem(b: Briefing, ref: unknown): BriefingItem | null {
  const r = String(ref ?? "").trim();
  if (!r) return null;
  const byRef = b.items.find((i) => i.ref.toLowerCase() === r.toLowerCase());
  if (byRef) return byRef;
  const words = r.toLowerCase();
  return b.items.find((i) => i.text.toLowerCase().includes(words)) ?? null;
}

const handlers: Record<string, (args: Record<string, unknown>, c: Ctx) => Promise<string>> = {
  async get_item_details(args, c) {
    const item = findItem(c.briefing, args.item_ref);
    if (!item) return "That item isn't in today's briefing. Suggest they check the Zolo app.";
    const lines = [item.text];
    if (item.deadline_id) {
      const { data: d } = await c.db.from("deadlines").select("title, due_at, estimate_hours, weight").eq("id", item.deadline_id).eq("user_id", c.userId).maybeSingle();
      if (d) {
        if (d.weight != null && !/immuni|vaccin|medical/i.test(d.title)) lines.push(`It's worth ${Number(d.weight)} percent of the course.`);
        if (d.estimate_hours) lines.push(`They estimated about ${Number(d.estimate_hours)} hours of work.`);
        lines.push(`Exact due time: ${whenWords(Date.parse(d.due_at), c.now.getTime(), c.profile.timezone)}.`);
      }
    }
    if (item.event_ids?.length) {
      const { data: evs } = await c.db.from("events").select("title, starts_at, ends_at").in("id", item.event_ids).eq("user_id", c.userId);
      const clock = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: c.profile.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
      for (const e of evs ?? []) lines.push(`${e.title}: ${whenWords(Date.parse(e.starts_at), c.now.getTime(), c.profile.timezone)} to ${clock(e.ends_at)}.`);
    }
    return lines.join(" ");
  },

  async mark_done(args, c) {
    const item = findItem(c.briefing, args.item_ref);
    if (!item?.deadline_id) return "I can only mark deadlines as done, and I couldn't match that one. Ask which item they mean.";
    const { error } = await c.db.from("deadlines").update({ status: "done" }).eq("id", item.deadline_id).eq("user_id", c.userId);
    if (error) return "That didn't save. Suggest they tick it off in the app.";
    await c.db.from("activity").insert({ user_id: c.userId, kind: "deadline_done", title: "Marked done on a briefing call", detail: item.text });
    return "Done. It's marked as finished in the app.";
  },

  async set_reminder(args, c) {
    const at = parseWhen(String(args.when ?? ""), c.now, c.profile.timezone);
    if (!at) return "I couldn't tell when. Ask for a time like 'tonight at 8' or 'in 2 hours'.";
    const item = findItem(c.briefing, args.item_ref);
    const text = item ? `From your briefing: ${item.text}`.slice(0, 200) : "Check your Zolo briefing";
    const { error } = await c.db.from("reminders").insert({ user_id: c.userId, text, due_at: at.toISOString() });
    if (error) return "That reminder didn't save. Suggest they add it in the app.";
    return `Reminder set for ${whenWords(at.getTime(), c.now.getTime(), c.profile.timezone)}. They'll get a notification from Zolo.`;
  },

  async send_summary_text(_args, c) {
    const text = briefingText(c.briefing, firstName(c.profile));
    await c.db.from("activity").insert({ user_id: c.userId, kind: "briefing", title: "Your briefing", detail: text });
    const pushed = await sendPush(c.profile.push_token, "Your Zolo briefing", text.split("\n").slice(1, 3).join(" "), { screen: "activity" });
    return pushed ? "Sent. It's in their Zolo app now, with a notification." : "Saved to their Zolo app, under recent activity.";
  },

  async reschedule_call(args, c) {
    const at = parseWhen(String(args.when ?? ""), c.now, c.profile.timezone);
    if (!at) return "I couldn't tell when. Ask for a time, like 'in an hour' or 'at 6'.";
    if (!inCallingHours(at, c.profile.timezone)) return "Calls only go out between 9 am and 9 pm their time. Ask for a time in that window, or offer to send the briefing to the app instead.";
    if (at.getTime() - c.now.getTime() > 36 * 3_600_000) return "I can only call back within the next day. Offer tomorrow's regular briefing instead.";
    await c.db.from("briefings").update({ next_attempt_at: at.toISOString(), updated_at: c.now.toISOString() }).eq("id", c.briefingId);
    if (c.callId) await c.db.from("voice_calls").update({ callback_requested_at: at.toISOString() }).eq("provider_call_id", c.callId);
    return `Booked. I'll call back ${whenWords(at.getTime(), c.now.getTime(), c.profile.timezone)}.`;
  },

  async stop_calls(_args, c) {
    await stopCalls(c.db, c.userId, "Asked on a briefing call");
    if (c.callId) await c.db.from("voice_calls").update({ opt_out: true }).eq("provider_call_id", c.callId);
    return "Done. Calls are switched off right away. They can turn them back on in Zolo's Settings. Confirm, say goodbye, and end the call.";
  },
};

Deno.serve(async (req) => {
  const raw = await req.text();
  if (!(await voiceProvider().verify(raw, req.headers))) {
    console.warn("voice-tools: bad or missing signature");
    return json({ error: "Not allowed." }, 401);
  }
  // deno-lint-ignore no-explicit-any
  let body: { name?: string; args?: Record<string, unknown>; call?: Record<string, any> };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ result: "Bad request." }, 400);
  }
  const name = body.name ?? "";
  const handler = handlers[name];
  if (!handler) return json({ result: `Unknown tool ${name}.` });

  const call = body.call ?? {};
  const briefingId = call.metadata?.briefing_id ?? call.retell_llm_dynamic_variables?.briefing_id;
  if (!briefingId) return json({ result: "I can't find today's briefing. Suggest they check the Zolo app." });

  const db = admin();
  const { data: row } = await db.from("briefings").select("id, user_id, payload").eq("id", briefingId).maybeSingle();
  if (!row) return json({ result: "I can't find today's briefing. Suggest they check the Zolo app." });
  const { data: profile } = await db.from("profiles").select("name, timezone, push_token").eq("id", row.user_id).single();
  const ctx: Ctx = { db, briefingId, callId: call.call_id ?? null, userId: row.user_id, briefing: row.payload as Briefing, profile: profile!, now: new Date() };

  const result = await Promise.race([
    handler(body.args ?? {}, ctx).catch((e) => {
      console.error(`voice-tools ${name}`, e);
      return "Something went wrong on my side. Suggest they do it in the app.";
    }),
    new Promise<string>((r) => setTimeout(() => r("That's taking too long. Suggest they do it in the app."), TIMEOUT_MS)),
  ]);
  return json({ result });
});
