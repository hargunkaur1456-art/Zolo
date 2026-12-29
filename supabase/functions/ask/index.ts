// The chat. Answers questions about the student's week, checks whether an activity
// clashes, drafts emails and messages, sets reminders, and suggests the next step.
// Nothing is sent from here: drafts come back for the student to copy or open in Mail.
//
// Body: { question, history?: { from: "me" | "zolo", text }[] }
//   ->  { answer, reminder, check, draft, suggestions }

import { z } from "npm:zod@3.23.8";
import { checkPlan, kindLabel, type Busy } from "../_shared/clashcheck.ts";
import { admin, logActivity, requireUser } from "../_shared/db.ts";
import { writeDraft } from "../_shared/drafter.ts";
import { choicesFor, deadlineFromHistory, deadlineInText, describe, examReview, findDeadline, freeWindows, PHRASE, weekPlan, reminderTime, studySessions, type OpenDeadline } from "../_shared/deadlinehelp.ts";
import { freeBlocks } from "../_shared/freeslots.ts";
import { weekStart } from "../_shared/goals.ts";
import { HttpError, json, serve } from "../_shared/http.ts";
import { zonedTime } from "../_shared/ical.ts";
import { generateJSON } from "../_shared/llm.ts";
import { persona, toneLine } from "../_shared/persona.ts";
import { DAY, formatLocal, localParts } from "../_shared/time.ts";

/** Does the message name a day or a time? ("tomorrow", "Friday", "at 3", "in 2 hours", "Dec 5", "tonight"…) */
export function saysWhen(text: string): boolean {
  const t = text.toLowerCase();
  return /\d/.test(t) ||
    /\b(today|tonight|tomorrow|tmrw|tmr|morning|afternoon|evening|night|noon|midnight|weekend|week|month|later|soon|after|before|next|this)\b/.test(t) ||
    /\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day)?\b/.test(t) ||
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/.test(t);
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Ends text with exactly one full stop ("5:00 p.m." stays as is, no "p.m.."). */
const sentence = (s: string) => (s.endsWith(".") ? s : `${s}.`);

const Reply = z.object({
  answer: z.string().min(1),
  reminder: z.object({ create: z.boolean(), text: z.string(), due_local: z.string() }),
  check: z.object({ wanted: z.boolean(), title: z.string(), kind: z.string(), start_local: z.string(), end_local: z.string() }),
  draft: z.object({ wanted: z.boolean(), channel: z.string(), to: z.string(), subject: z.string(), body: z.string() }),
  suggestions: z.array(z.object({ label: z.string(), prompt: z.string() })),
  focus: z.object({ deadline_title: z.string(), wants_options: z.boolean() }),
});

const History = z.array(z.object({ from: z.enum(["me", "zolo"]), text: z.string().max(1500) })).max(8);

type Suggestion = { label: string; prompt: string; icon?: string };
type Draft = { channel: "email" | "text"; to: string; subject: string; body: string };

serve(async (req) => {
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 500) throw new HttpError(400, "Ask a question under 500 characters.");
  const parsedHistory = History.safeParse(body.history ?? []);
  const history = parsedHistory.success ? parsedHistory.data : [];

  const db = admin();
  const { data: p } = await db.from("profiles")
    .select("name, timezone, work_cap_hours, assistant_name, tone, hourly_wage, weekly_budget, target_gpa, study_goal_hours, manager_name, manager_email, routine, wake_time, full_name, student_id, contacts")
    .eq("id", user.id).single();
  const tz = p?.timezone ?? "America/Halifax";
  const me = persona(p);
  const first = (p?.name ?? "").split(" ")[0] || "the student";
  const manager = p?.manager_name || "my manager";
  const job = p?.routine?.job?.title as string | undefined;
  const now = Date.now();
  const today = localParts(new Date(), tz).date;
  const [{ data: events }, { data: deadlines }, { data: reminders }, { data: study }] = await Promise.all([
    db.from("events").select("title, starts_at, ends_at, kind, all_day").eq("user_id", user.id)
      .gte("ends_at", new Date(now).toISOString()).lte("starts_at", new Date(now + 14 * DAY).toISOString()).order("starts_at"),
    db.from("deadlines").select("id, title, course, due_at, status, kind, estimate_hours, stakes, parent_id").eq("user_id", user.id).eq("status", "open")
      .gte("due_at", new Date(now).toISOString()).order("due_at").limit(30),
    db.from("reminders").select("text, due_at").eq("user_id", user.id).eq("status", "open").order("due_at").limit(20),
    db.from("study_log").select("minutes").eq("user_id", user.id).gte("studied_on", weekStart(today)),
  ]);
  const studied = (study ?? []).reduce((m, s) => m + s.minutes, 0);
  const open = (deadlines ?? []) as OpenDeadline[];

  const t12 = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d);
  const planFor = (dl: OpenDeadline) => {
    const blocks = studySessions({ deadline: dl, busy: (events ?? []) as Busy[], today, tz, now: new Date() });
    return blocks.length
      ? {
          deadline: { id: dl.id, title: dl.title, course: dl.course, due_at: dl.due_at },
          blocks: blocks.map((b) => ({ start: b.start.toISOString(), end: b.end.toISOString(), label: `${formatLocal(b.start, tz)} – ${t12(b.end)}` })),
        }
      : null;
  };
  /** The three choices, with the free times shown up front. */
  const offer = (dl: OpenDeadline) => {
    const plan = planFor(dl);
    return json({
      answer: plan
        ? `What would you like to do for ${describe(dl, tz)}? You’re free at these times before it’s due:`
        : `What would you like to do for ${describe(dl, tz)}? I couldn’t find a free 90-minute block before it’s due.`,
      reminder: null, check: null, draft: null, plan, suggestions: choicesFor(dl, tz),
    });
  };

  const asPlan = (dl: OpenDeadline, blocks: { start: Date; end: Date }[]) => ({
    deadline: { id: dl.id, title: dl.title, course: dl.course, due_at: dl.due_at },
    blocks: blocks.map((b) => ({ start: b.start.toISOString(), end: b.end.toISOString(), label: `${formatLocal(b.start, tz)} – ${t12(b.end)}` })),
  });
  const none = { reminder: null, check: null, draft: null, plan: null };

  // "Plan my week": every deadline due in the next 7 days, planned together without overlaps.
  if (PHRASE.week.test(question)) {
    const plans = weekPlan({ deadlines: open.filter((x) => !x.parent_id), busy: (events ?? []) as Busy[], today, tz, now: new Date() }).filter((x) => x.blocks.length);
    if (!plans.length) return json({ ...none, answer: "Nothing's due in the next 7 days that needs study time. Enjoy it!", suggestions: [] });
    const total = plans.reduce((n, x) => n + x.blocks.length, 0);
    return json({ ...none, answer: `Here's your week: ${total} study session${total > 1 ? "s" : ""} for ${plans.length} deadline${plans.length > 1 ? "s" : ""}, fitted around everything else and never overlapping. Add the ones you like.`, plans: plans.map((x) => asPlan(x.deadline, x.blocks)), suggestions: [] });
  }

  // Exam review: spaced sessions 5, 3, 2 and 1 days before.
  const examAsk = question.match(PHRASE.exam);
  if (examAsk) {
    const dl = findDeadline(examAsk[1], question, open);
    if (!dl) return json({ ...none, answer: "I couldn't find that exam anymore.", suggestions: [] });
    const blocks = examReview({ deadline: dl, busy: (events ?? []) as Busy[], tz, now: new Date() });
    if (!blocks.length) return json({ ...none, answer: `I couldn't find free review time before ${dl.title}. Want a reminder instead?`, suggestions: choicesFor(dl, tz).filter((c) => c.label === "Set a reminder") });
    return json({ ...none, answer: `Spaced review beats cramming. Here's a ${blocks.length}-session review plan for ${dl.title}, ending the day before:`, plan: asPlan(dl, blocks), suggestions: [] });
  }

  // Break a big deadline into dated steps (the AI suggests, the code checks the dates).
  const stepsAsk = question.match(PHRASE.steps);
  if (stepsAsk) {
    const dl = findDeadline(stepsAsk[1], question, open);
    if (!dl) return json({ ...none, answer: "I couldn't find that deadline anymore.", suggestions: [] });
    const due = new Date(dl.due_at);
    const out = await generateJSON({
      system: "You split a student's assignment or project into 3-4 concrete steps with their own mini-deadlines, spread out between now and the due date, the last one at least a day before it's due. Titles are short actions (e.g. 'Research sources', 'Write outline', 'First draft', 'Proofread & submit'). Dates are local YYYY-MM-DDTHH:MM, usually 21:00.",
      prompt: `Today is ${today} (time zone ${tz}). Now: ${formatLocal(new Date(), tz)}.\nDeadline: ${describe(dl, tz)} (${dl.kind ?? "assignment"}).\nEvery step date must be between ${today} and ${localParts(new Date(due.getTime() - 86_400_000), tz).date} (YYYY-MM-DD), in that order.`,
      schema: z.object({ steps: z.array(z.object({ title: z.string().min(1).max(80), due_local: z.string() })).min(1).max(5) }),
      jsonSchema: { type: "object", properties: { steps: { type: "array", items: { type: "object", properties: { title: { type: "string" }, due_local: { type: "string" } }, required: ["title", "due_local"] } } }, required: ["steps"] },
      temperature: 0.3,
    });
    // Use the AI's dates when they're valid; otherwise space the steps evenly (9 PM each, last one a day before).
    const lastDay = new Date(due.getTime() - 86_400_000);
    const evenly = (i: number, n: number) => {
      const t = new Date(Date.now() + ((lastDay.getTime() - Date.now()) * (i + 1)) / n);
      const [y, mo, dd] = localParts(t, tz).date.split("-").map(Number);
      const at = zonedTime(y, mo, dd, 21, 0, 0, tz);
      return at > new Date() && at < due ? at : t;
    };
    const items = lastDay.getTime() - Date.now() < 6 * 3_600_000 ? [] : out.steps.map((st, i) => {
      const m = st.due_local.match(LOCAL);
      const fromAi = m ? zonedTime(+m[1], +m[2], +m[3], +m[4], +m[5], 0, tz) : null;
      const at = fromAi && fromAi > new Date() && fromAi <= lastDay ? fromAi : evenly(i, out.steps.length);
      return { title: st.title, due_at: at.toISOString(), label: formatLocal(at, tz) };
    }).sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
    if (!items.length) return json({ ...none, answer: `There isn't enough time before ${dl.title} is due to split it up. Want study time instead?`, suggestions: choicesFor(dl, tz).filter((c) => c.label === "Block study time") });
    return json({ ...none, answer: `Here's ${dl.title} in ${items.length} steps. Add them and each one gets its own reminder.`, steps: { deadline: { id: dl.id, title: dl.title, course: dl.course }, items }, suggestions: [] });
  }

  // "Next available time" (or "other times", "when else am I free"): every free gap before the deadline we're on.
  if (PHRASE.more.test(question) && !/^(help me with|block study time for|set a reminder for) “/i.test(question)) {
    const dl = deadlineInText(question.replace(PHRASE.more, " "), open) ?? deadlineFromHistory(history, open);
    if (dl) {
      const windows = freeWindows({ busy: (events ?? []) as Busy[], tz, now: new Date(), until: new Date(dl.due_at) });
      if (!windows.length) {
        return json({ ...none, answer: `You don't have any free time left before ${describe(dl, tz)}. Want me to draft an extension email?`, suggestions: choicesFor(dl, tz).filter((c) => c.label !== "Block study time") });
      }
      const hours = (a: Date, b: Date) => Math.round(((b.getTime() - a.getTime()) / 3_600_000) * 2) / 2;
      return json({
        ...none,
        answer: `Here's when you're free next before ${describe(dl, tz).replace(/\.$/, "")}. Add the ones that suit you; I'll put a 90-minute session at the start of each (or the whole gap if it's shorter).`,
        plan: {
          deadline: { id: dl.id, title: dl.title, course: dl.course, due_at: dl.due_at },
          blocks: windows.map((w) => {
            const end = new Date(Math.min(w.end.getTime(), w.start.getTime() + 90 * 60_000));
            return { start: w.start.toISOString(), end: end.toISOString(), label: `${formatLocal(w.start, tz)} – ${t12(w.end)}`, free: `${hours(w.start, w.end)} h free` };
          }),
        },
        suggestions: [],
      });
    }
  }

  // A deadline mentioned in plain words ("when should I do my CSCI 2110 assignment 6?"): choices + free times, no AI needed.
  const mentioned = /^(help me with|block study time for|set a reminder for) “/i.test(question) ? null : deadlineInText(question, open);
  if (mentioned) return offer(mentioned);

  // Deadline help. The choice buttons send fixed phrases, handled here without the AI.
  const help = question.match(PHRASE.help), plan = question.match(PHRASE.plan), remind = question.match(PHRASE.remind);
  const picked = help ?? plan ?? remind;
  if (picked) {
    const dl = findDeadline(picked[1], question, open);
    if (!dl) {
      return json({ answer: "I couldn't find that deadline anymore. It may be done or past. Check the Deadlines tab.", reminder: null, check: null, draft: null, plan: null, suggestions: [] });
    }
    if (help) return offer(dl);
    if (plan) {
      const studyPlan = planFor(dl);
      const others = choicesFor(dl, tz).filter((c) => c.label !== "Block study time");
      if (!studyPlan) {
        return json({
          answer: `I couldn't find a free 90-minute block before ${dl.title} is due. Want to ask for an extension or set a reminder instead?`,
          reminder: null, check: null, draft: null, plan: null, suggestions: others,
        });
      }
      const n = studyPlan.blocks.length;
      return json({
        answer: `Here ${n > 1 ? "are" : "is"} ${n} free study session${n > 1 ? "s" : ""} before ${dl.title} is due. Add them to your calendar and I'll count them toward your study goal.`,
        reminder: null, check: null, draft: null, suggestions: others, plan: studyPlan,
      });
    }
    // remind
    const at = reminderTime(new Date(dl.due_at), new Date(), tz);
    if (!at) return json({ answer: `${dl.title} is already due.`, reminder: null, check: null, draft: null, plan: null, suggestions: [] });
    const text = `Work on ${dl.title}${dl.course ? ` (${dl.course})` : ""}`.slice(0, 200);
    const { data: saved } = await db.from("reminders").insert({ user_id: user.id, text, due_at: at.toISOString() }).select("id, text, due_at").single();
    if (saved) await logActivity(db, user.id, "reminder", `Set a reminder: ${text}`, formatLocal(at, tz));
    return json({
      answer: saved ? `Done. I'll remind you ${formatLocal(at, tz)}, and follow up if it slips.` : "I couldn't save that reminder. Try again in a moment.",
      reminder: saved ?? null, check: null, draft: null, plan: null,
      suggestions: choicesFor(dl, tz).filter((c) => c.label === "Block study time"),
    });
  }

  const ctx = [
    `Now: ${formatLocal(new Date(), tz)} (time zone ${tz}, today is ${today}). Student's first name: ${first}.`,
    job ? `Job: ${job}.` : "",
    p?.manager_email ? `Manager: ${p.manager_name ?? "(name not set)"} <${p.manager_email}>.` : "Manager: not set.",
    `Weekly work cap: ${p?.work_cap_hours ?? 16} h. ${p?.hourly_wage ? `Hourly wage: $${p.hourly_wage} before tax.` : "Hourly wage: not set."}`,
    p?.weekly_budget ? `Weekly budget: $${p.weekly_budget}.` : "",
    p?.study_goal_hours ? `Study goal: ${p.study_goal_hours} h a week; done so far this week: ${(studied / 60).toFixed(1)} h.` : "",
    p?.target_gpa ? `Target GPA: ${p.target_gpa}.` : "",
    "Everything on the student's schedule for the next 14 days (classes, labs, tutorials, personal study time, practices and club activities, work shifts):",
    ...(events ?? []).map((e) => `- ${e.title} [${kindLabel(e.kind)}]: ${e.all_day ? "all day " + formatLocal(e.starts_at, tz).split(",")[0] : `${formatLocal(e.starts_at, tz)} to ${formatLocal(e.ends_at, tz)}`}`),
    "Open deadlines:",
    ...(deadlines ?? []).map((d) => `- ${d.course ? d.course + ": " : ""}${d.title} (${d.kind}), due ${formatLocal(d.due_at, tz)}`),
    "Open reminders:",
    ...(reminders ?? []).map((r) => `- ${r.text} (${formatLocal(r.due_at, tz)})`),
  ].filter(Boolean).join("\n");

  const convo = history.length
    ? "Earlier in this chat:\n" + history.map((h) => `${h.from === "me" ? "Student" : me.name}: ${h.text}`).join("\n") + "\n\n"
    : "";

  const out = await generateJSON({
    system: [
      `You are ${me.name}, an assistant for a busy student. ${toneLine(me.tone)}`,
      "Be proactive: always think about the student's likely next step and offer to do it.",
      "Answer in at most three short sentences, using only the information given. Use the earlier chat to understand words like 'it'.",
      "CLASH CHECKS: if the student mentions an activity with a day and time (whether asking about a clash or just telling you), set check.wanted = true,",
      "check.title (short name), check.kind ('work' for a shift or job, 'school', 'sport', or 'other'), and check.start_local / check.end_local as YYYY-MM-DDTHH:MM local (assume one hour if no end).",
      "The app does the clash maths itself. Otherwise check.wanted = false and other check fields \"\".",
      "DRAFTS: if the student asks you to write, draft or send an email or message, or a task clearly needs one (e.g. 'email my prof about an extension', 'ask for a shift swap', 'help me get this done: email…'), or asks to change a draft from earlier in the chat ('shorter', 'more formal', 'friendlier', 'try again', 'add …'),",
      "set draft.wanted = true and leave the other draft fields \"\": a specialist writes the draft with full context. Otherwise draft.wanted = false. You never send anything yourself.",
      "REMINDERS: if asked to be reminded, reminder.create = true, reminder.text = short to-do, reminder.due_local = YYYY-MM-DDTHH:MM (09:00 if a day but no time).",
      "If they give no day or time, create = false and ask when. Otherwise create = false, text = \"\", due_local = \"\".",
      "DEADLINE FOCUS: if the student talks about one of their open deadlines (by name, course or 'my assignment') but has NOT asked for a specific action (a study plan, an email, a reminder), set focus.deadline_title to that deadline's exact title from the list and focus.wants_options = true; otherwise focus.deadline_title = \"\" and wants_options = false.",
      "SUGGESTIONS: offer up to 2 next steps as buttons: label = 2-6 words, prompt = the exact message the student would send to ask you for it (first person).",
      "Prefer actions you can do: drafting an email or message, setting a reminder, checking a clash, planning study time. Don't repeat what you just did. Empty list if nothing useful.",
      "Pay estimates are hours times wage, before tax; say it's an estimate.",
    ].join(" "),
    prompt: `${ctx}\n\n${convo}Student: ${question}`,
    schema: Reply,
    jsonSchema: {
      type: "object",
      properties: {
        answer: { type: "string" },
        reminder: {
          type: "object",
          properties: { create: { type: "boolean" }, text: { type: "string" }, due_local: { type: "string" } },
          required: ["create", "text", "due_local"],
        },
        check: {
          type: "object",
          properties: {
            wanted: { type: "boolean" }, title: { type: "string" }, kind: { type: "string" },
            start_local: { type: "string" }, end_local: { type: "string" },
          },
          required: ["wanted", "title", "kind", "start_local", "end_local"],
        },
        draft: {
          type: "object",
          properties: {
            wanted: { type: "boolean" }, channel: { type: "string" }, to: { type: "string" },
            subject: { type: "string" }, body: { type: "string" },
          },
          required: ["wanted", "channel", "to", "subject", "body"],
        },
        suggestions: {
          type: "array",
          items: { type: "object", properties: { label: { type: "string" }, prompt: { type: "string" } }, required: ["label", "prompt"] },
        },
        focus: {
          type: "object",
          properties: { deadline_title: { type: "string" }, wants_options: { type: "boolean" } },
          required: ["deadline_title", "wants_options"],
        },
      },
      required: ["answer", "reminder", "check", "draft", "suggestions", "focus"],
    },
  });

  const modelSuggestions: Suggestion[] = out.suggestions
    .filter((s) => s.label.trim() && s.prompt.trim())
    .slice(0, 2)
    .map((s) => ({ label: s.label.trim().slice(0, 40), prompt: s.prompt.trim().slice(0, 400) }));

  // 0. A deadline mentioned without a specific ask: offer the three choices first.
  if (out.focus.wants_options && !out.draft.wanted && !out.check.wanted) {
    const dl = findDeadline(out.focus.deadline_title, question, open);
    if (dl) return offer(dl);
  }

  // 1. A draft (email or message): written by the dedicated drafter with everything Zolo knows,
  //    shown in the chat for the student to copy or open in Mail. Nothing is sent.
  if (out.draft.wanted) {
    const courses = ((p?.routine?.courses ?? []) as { name: string }[]).map((x) => x.name).filter(Boolean);
    const free = freeBlocks({
      busy: (events ?? []) as Busy[],
      today, tz,
      dayStart: (p?.wake_time ?? "09:00").slice(0, 5) > "09:00" ? (p?.wake_time as string).slice(0, 5) : "09:00",
      dayEnd: "22:00",
    });
    const written = await writeDraft({
      request: question, history, studentName: p?.name ?? "", fullName: p?.full_name, studentId: p?.student_id,
      contacts: Array.isArray(p?.contacts) ? p.contacts : [], job, managerName: p?.manager_name, managerEmail: p?.manager_email,
      courses, events: events ?? [], deadlines: deadlines ?? [], free, tz, now: new Date(),
    });
    const draft: Draft = { channel: written.channel, to: written.to, subject: written.subject, body: written.body };
    await logActivity(db, user.id, "drafted", draft.channel === "email" ? `Drafted an email: ${draft.subject}` : "Drafted a message", "In the chat, for you to copy or send.");
    const m = written.missing;
    const list = m.length > 1 ? `${m.slice(0, -1).join(", ")} and ${m[m.length - 1]}` : m[0];
    const fill = m.length ? ` Before sending, fill in ${list}.` : "";
    const answer = `Here’s your ${draft.channel === "email" ? "email" : "message"}.${fill} Copy it or open it in ${draft.channel === "email" ? "Mail" : "Messages"}.`;
    return json({ answer, reminder: null, check: null, draft, suggestions: modelSuggestions });
  }

  // 2. Clash check: exact overlap against everything on the schedule for that day, then the obvious next steps.
  const c = out.check;
  const sm = c.start_local.match(LOCAL), em = c.end_local.match(LOCAL);
  if (c.wanted && sm) {
    const start = zonedTime(+sm[1], +sm[2], +sm[3], +sm[4], +sm[5], 0, tz);
    let end = em ? zonedTime(+em[1], +em[2], +em[3], +em[4], +em[5], 0, tz) : new Date(start.getTime() + 3_600_000);
    if (end <= start) end = new Date(end.getTime() + DAY); // e.g. 10 PM to 2 AM
    const { data: around } = await db.from("events").select("title, kind, starts_at, ends_at, all_day").eq("user_id", user.id)
      .lt("starts_at", new Date(end.getTime() + 18 * 3_600_000).toISOString())
      .gt("ends_at", new Date(start.getTime() - 18 * 3_600_000).toISOString());
    const result = checkPlan(start, end, (around ?? []) as Busy[]);
    const t = (iso: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
    const day = formatLocal(start, tz).replace(/,[^,]*$/, "");
    const span = (x: Busy) => `${x.title} (${kindLabel(x.kind)}, ${t(x.starts_at)}–${t(x.ends_at)})`;
    const what = `${c.title || "That"} on ${day}, ${t(start)}–${t(end)}`;
    const suggestions: Suggestion[] = [];
    let answer: string;
    if (result.clashes.length) {
      const names = result.clashes.map((x) => x.title).join(" and ");
      answer = `Yes, that clashes. ${what} overlaps ${result.clashes.map(span).join(" and ")}.`;
      const isShift = c.kind === "work" || /shift|work/i.test(c.title);
      const shiftClash = result.clashes.find((x) => x.kind === "work");
      if (isShift || shiftClash) {
        const shiftWhen = isShift ? `my shift on ${day}, ${t(start)}–${t(end)}` : `my shift on ${day}, ${t(shiftClash!.starts_at)}–${t(shiftClash!.ends_at)}`;
        const reason = isShift ? names : `${c.title || "something I have"} (${t(start)}–${t(end)})`;
        answer += ` Want me to draft a swap request to ${p?.manager_name || "your manager"}, or a message to your team asking someone to cover?`;
        suggestions.push(
          { label: `Draft swap request to ${p?.manager_name || "manager"}`, prompt: `Draft an email to ${manager} asking to swap ${shiftWhen}, because it clashes with ${reason}.` },
          { label: "Message my team for cover", prompt: `Draft a short text for my work group chat asking if anyone can cover ${sentence(shiftWhen)} I can take one of their shifts in return.` },
        );
      } else if (result.clashes.some((x) => x.kind === "school")) {
        answer += " Want me to draft a note to your prof?";
        suggestions.push({ label: "Draft a note to my prof", prompt: `Draft an email to my professor for ${names} on ${day} letting them know I have a conflict (${c.title || "another commitment"}, ${t(start)}–${t(end)}) and asking how to catch up.` });
      } else {
        suggestions.push({ label: "Find another time", prompt: `When else this week could I fit in ${c.title || "this"} for ${Math.round((end.getTime() - start.getTime()) / 60_000)} minutes without clashing?` });
      }
    } else {
      answer = `No clash. ${what} fits.`;
      if (result.before) answer += ` Before it: ${span(result.before)}.`;
      if (result.after) answer += ` After it: ${span(result.after)}.`;
      if (!result.before && !result.after) answer += " Nothing else is on that day.";
      suggestions.push({ label: "Remind me before it", prompt: `Remind me about ${c.title || "this"} on ${day} at ${sentence(t(new Date(start.getTime() - 30 * 60_000)))}` });
    }
    return json({ answer, reminder: null, check: { clashes: result.clashes }, draft: null, suggestions });
  }

  // 3. Reminder. The model sometimes invents a time, so only trust it if the student actually said when.
  const r = out.reminder;
  if ((r.create || /\bremind\b/i.test(question)) && !saysWhen(question)) {
    return json({
      answer: "Sure, when should I remind you? For example “tomorrow at 9am” or “Friday after class”.",
      reminder: null, check: null, draft: null, suggestions: [],
    });
  }
  let saved: { id: string; text: string; due_at: string } | null = null;
  const rm = r.due_local.match(LOCAL);
  if (r.create && r.text.trim() && rm) {
    const due = zonedTime(+rm[1], +rm[2], +rm[3], +rm[4], +rm[5], 0, tz);
    if (due.getTime() > now - 60_000 && due.getTime() < now + 366 * DAY) {
      const { data, error } = await db.from("reminders")
        .insert({ user_id: user.id, text: r.text.trim().slice(0, 200), due_at: due.toISOString() })
        .select("id, text, due_at").single();
      if (!error && data) {
        saved = data;
        await logActivity(db, user.id, "reminder", `Set a reminder: ${data.text}`, formatLocal(data.due_at, tz));
      }
    }
  }
  const answer = r.create && !saved ? "I couldn't set that reminder. Try again with a day and time, like “Friday at 3pm”." : out.answer.slice(0, 1000);
  return json({ answer, reminder: saved, check: null, draft: null, suggestions: modelSuggestions });
});
