// Writes an email or message the student asked for in the chat, with all the context Zolo has.
// A dedicated step (not a side job of the chat answer) so drafts are specific, complete and ready to send.

import { z } from "npm:zod@3.23.8";
import { kindLabel } from "./clashcheck.ts";
import type { FreeBlock } from "./freeslots.ts";
import { generateJSON } from "./llm.ts";
import { formatLocal } from "./time.ts";

export interface DraftContext {
  request: string;
  history: { from: "me" | "zolo"; text: string }[];
  studentName: string;
  fullName?: string | null;
  studentId?: string | null;
  contacts?: { course: string; name: string; email: string }[];
  job?: string;
  managerName?: string | null;
  managerEmail?: string | null;
  courses: string[];
  events: { title: string; kind: string; starts_at: string; ends_at: string; all_day?: boolean }[];
  deadlines: { title: string; course: string | null; due_at: string; kind?: string }[];
  free: FreeBlock[];
  tz: string;
  now: Date;
}

export interface Draft {
  channel: "email" | "text";
  to: string;
  subject: string;
  body: string;
  missing: string[]; // things the student should fill in, e.g. "your professor's name"
}

const Out = z.object({
  channel: z.string(),
  to: z.string(),
  subject: z.string(),
  body: z.string().min(20),
  missing: z.array(z.string()),
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const RULES = `
You write emails and short messages on behalf of a university student. They will send it themselves.

Quality bar (every draft must meet all of these):
1. Cover EVERYTHING the student asked for and mentioned: every reason, date, offer, request and detail in their message and the earlier chat. Leave nothing out.
2. Use the real facts given: exact course codes, assignment names, due dates and times, shift dates and times, and what clashes. Never be vague ("an upcoming assignment", "a bit later") when the facts are available.
3. Get to the point: the request is in the first two sentences.
4. Make a concrete proposal: a specific new date for an extension (if the student didn't give one, suggest a reasonable one, usually 2-3 days, in [brackets] so they can change it); for a shift swap, offer the specific free times listed, and offer to help find cover.
5. Greet the person by name when known ("Hi Dana,", "Dear Professor Patel,"). Use the professor listed for that course under "Professors & contacts". Only if no name is known, use "Dear Professor [Last name],".
6. Sound like a capable, polite student: warm but professional for professors, friendly and direct for a manager, casual for a group chat. No filler ("I hope this email finds you well", "I am writing to"), no grovelling, no over-apologising, no emojis in emails.
7. Never invent facts (illness, family events, grades, workload, policies). Use the student's own reason if they gave one. If they gave none, only state a reason that is a specific, checkable fact from the schedule given (e.g. "my shift overlaps your Thursday 1:00 PM lecture", or naming the other deadlines due the same day); otherwise write [reason] and list it in "missing". Never write vague claims like "a busy week" or "things overlapping".
8. Sign off with the student's full name. For professors, add a line under the name with the course code and the student ID (use "[Student ID]" only if it isn't given).
9. Emails: a specific subject line that says what it's about (e.g. "Extension request: CSCI 2110 Assignment 4 (due Fri Dec 4)"). Under 170 words. Texts for a group chat or SMS: 1-3 sentences, no subject.
10. Recipient: the student's address if they gave one; else the professor's email for that course from "Professors & contacts"; else the manager's email for work emails; else "".
11. Changing an earlier draft: if the request asks to change a draft from earlier in the chat (shorter, more formal, friendlier, try again, add or remove something), rewrite THAT draft: keep every fact, the recipient and the purpose, and apply only the change asked for. "Shorter" means about half the length with nothing important lost.

List in "missing" anything the student must fill in before sending (each [bracket] you used), in plain words, e.g. "your professor's last name".

Example of the standard (extension):
Subject: Extension request: CSCI 2110 Assignment 4 (due Fri, Dec 4)
Dear Professor [Last name],
Could I have a short extension on Assignment 4 for CSCI 2110, currently due Friday, Dec 4 at 11:59 PM? [reason], and I want to hand in work that reflects what I've learned.
Would Monday, Dec 7 at 11:59 PM work? I'm happy to submit what I have by the original deadline if that helps.
Thank you for considering it.
Best,
Sam Rivera
CSCI 2110, [Student ID]

Example of the standard (group chat text asking for cover):
Hey team! Could anyone cover my shift this Thursday, Dec 3 (1-5 PM)? It clashes with two of my lectures. Happy to take one of your shifts in return, e.g. Friday or Saturday. Thanks!

Example of the standard (shift swap):
Subject: Swap request: Thu, Dec 3 shift (1-5 PM)
Hi Jordan,
Could I swap my Thursday, Dec 3 shift (1:00-5:00 PM)? It overlaps two of my lectures, CSCI 2134 (1:00-2:30) and CSCI 2100 (4:00-5:30).
I can take Friday, Dec 4 from 2:00 PM or Saturday, Dec 5 any time instead, and I'm happy to ask the team if someone can cover.
Thanks for understanding,
Sam
`.trim();

export async function writeDraft(c: DraftContext): Promise<Draft> {
  const t = (iso: string | Date) => formatLocal(iso, c.tz);
  const facts = [
    `Today: ${t(c.now)} (${c.tz}).`,
    `Student's full name: ${c.fullName || c.studentName || "[Your name]"}.`,
    c.studentId ? `Student ID: ${c.studentId}.` : "Student ID: not saved.",
    "Professors & contacts:",
    ...(c.contacts?.length ? c.contacts.map((x) => `- ${x.course}: ${x.name || "(name not saved)"}${x.email ? ` <${x.email}>` : ""}`) : ["- none saved"]),
    c.job ? `Student's job: ${c.job}.` : "",
    c.managerEmail ? `Manager: ${c.managerName ?? "(name unknown)"} <${c.managerEmail}>.` : c.managerName ? `Manager: ${c.managerName} (no email saved).` : "Manager: not saved.",
    c.courses.length ? `Courses this term: ${c.courses.join(", ")}.` : "",
    "Schedule, next 14 days:",
    ...c.events.map((e) => `- ${e.title} [${kindLabel(e.kind)}]: ${e.all_day ? "all day" : `${t(e.starts_at)} to ${t(e.ends_at)}`}`),
    "Open deadlines:",
    ...(c.deadlines.length ? c.deadlines.map((d) => `- ${d.course ? d.course + " " : ""}${d.title}${d.kind ? ` (${d.kind})` : ""}, due ${t(d.due_at)}`) : ["- none saved"]),
    "Times the student is free this week (offer these for swaps):",
    ...(c.free.length ? c.free.map((f) => `- ${t(f.start)} to ${t(f.end)}`) : ["- none found"]),
  ].filter(Boolean).join("\n");

  const convo = c.history.length
    ? "Earlier in the chat:\n" + c.history.map((h) => `${h.from === "me" ? "Student" : "Zolo"}: ${h.text}`).join("\n")
    : "";

  const jsonSchema = {
    type: "object",
    properties: {
      channel: { type: "string", enum: ["email", "text"] },
      to: { type: "string" },
      subject: { type: "string" },
      body: { type: "string" },
      missing: { type: "array", items: { type: "string" } },
    },
    required: ["channel", "to", "subject", "body", "missing"],
  };
  // Facts we check in code rather than trusting the model with.
  const mine = [c.request, ...c.history.filter((h) => h.from === "me").map((h) => h.text)].join("\n");
  const reasonGiven = REASON_WORDS.test(mine);
  const prev = previousDraftWords(c.history);
  const shorter = prev > 0 && /\b(shorter|shorten|brief|concise|cut it down|trim)\b/i.test(c.request);
  const rules: DraftRules = { reasonGiven, maxWords: shorter ? Math.max(40, Math.round(prev * 0.7)) : undefined };

  const constraints = [
    reasonGiven ? "" : "The student has NOT given a reason. Do not invent one or use their classes, labs or workload as a reason: write [reason] where the reason goes.",
    rules.maxWords ? `This is a "shorter" rewrite: the body must be at most ${rules.maxWords} words (the previous draft was ${prev}).` : "",
  ].filter(Boolean).join("\n");
  const basePrompt = `${facts}\n\n${convo}\n\nThe student's request (cover all of it):\n<request>\n${c.request}\n</request>\n${constraints ? `\nHard requirements:\n${constraints}\n` : ""}\nWrite the draft. channel = "email" or "text".`;

  let draft = tidy(await generateJSON({ system: RULES, prompt: basePrompt, schema: Out, temperature: 0.4, jsonSchema }), c);

  // Quality check: if the draft breaks a rule we can detect, rewrite it once with the exact problems.
  const issues = problemsWith(draft, c, rules);
  if (issues.length) {
    try {
      const revised = await generateJSON({
        system: RULES,
        prompt: `${basePrompt}\n\nYour previous draft:\nSubject: ${draft.subject}\n${draft.body}\n\nFix these problems and return the improved draft:\n${issues.map((i) => `- ${i}`).join("\n")}`,
        schema: Out,
        temperature: 0.3,
        jsonSchema,
      });
      const better = tidy(revised, c);
      if (problemsWith(better, c, rules).length <= issues.length) draft = better;
    } catch (e) {
      console.warn("draft revision failed, keeping first draft", e);
    }
  }
  return { ...draft, missing: missingFrom(`${draft.subject}\n${draft.body}`, draft.channel === "email" && !draft.to) };
}

/** Cleans the model's output and fills in anything we know for sure. */
function tidy(out: z.infer<typeof Out>, c: DraftContext): Omit<Draft, "missing"> {
  const channel = out.channel === "text" ? "text" : "email";
  let body = out.body.trim()
    .replace(/^I hope (this|you)[^.\n]*[.!]\s*/im, "") // filler the rules forbid, in case it slips through
    .replace(/\n{3,}/g, "\n\n");
  const name = c.fullName || c.studentName;
  if (name) body = body.replace(/\[(your|student'?s?)\s*(full\s*)?name\]/gi, name);
  if (c.studentId) body = body.replace(/\[(your\s*)?student\s*(id|number|#)\]/gi, c.studentId);
  const subject = channel === "email" ? out.subject.trim().slice(0, 150) : "";

  let to = EMAIL.test(out.to.trim()) ? out.to.trim().toLowerCase() : "";
  if (!to && channel === "email") {
    // A professor for a course the draft is about?
    const about = `${subject}\n${body}\n${c.request}`.toLowerCase();
    const prof = (c.contacts ?? []).find((x) => x.email && x.course && about.includes(x.course.toLowerCase()));
    if (prof) to = prof.email.toLowerCase();
    else if (c.managerEmail && /manager|shift|swap|cover|schedule|work/i.test(c.request)) to = c.managerEmail;
  }
  return { channel, to, subject, body: body.slice(0, 2500) };
}

/** Rule breaks we can spot without AI. Empty means the draft is fine. */
export interface DraftRules {
  reasonGiven: boolean;
  maxWords?: number;
}

/** Words that mean the student gave their own reason ("because…", "I'm sick", "family emergency", a clash…). */
const REASON_WORDS = /\b(because|since|due to|as i\b|so i can|sick|ill\b|illness|injur|hospital|doctor|medical|family|funeral|emergenc|appointment|religious|interview|tournament|game|meet\b|travel|clash|conflict|overlap|shift\b|work shift|my job)/i;

/** Word count of the latest draft in the chat, or 0. */
function previousDraftWords(history: DraftContext["history"]): number {
  const last = [...history].reverse().find((h) => h.from === "zolo" && h.text.includes("[Draft]"));
  if (!last) return 0;
  const body = last.text.split("[Draft]")[1] ?? "";
  return body.split(/\s+/).filter(Boolean).length;
}

export function problemsWith(
  d: Omit<Draft, "missing">,
  c: Pick<DraftContext, "studentName" | "fullName" | "studentId" | "contacts" | "managerName">,
  rules: DraftRules = { reasonGiven: true },
): string[] {
  const p: string[] = [];
  const words = d.body.split(/\s+/).filter(Boolean).length;
  if (rules.maxWords && words > rules.maxWords) p.push(`It must be at most ${rules.maxWords} words; it is ${words}. Cut it down while keeping the request, dates and proposal.`);
  if (!rules.reasonGiven && !/\[reason\]/i.test(d.body) && /\b(extension|more time|extra time|later date|excuse|miss(ing)?)\b/i.test(d.body)) {
    p.push("The student gave no reason, so the draft must say [reason] where the reason goes, not a reason you made up.");
  }
  if (d.channel === "email") {
    if (!d.subject) p.push("The email has no subject line. Add a specific one.");
    if (words > 190) p.push(`It is ${words} words. Keep it under 170 words.`);
    if (!/^(hi|hello|hey|dear|good (morning|afternoon|evening))\b/i.test(d.body)) p.push("It doesn't open with a greeting to the person by name.");
  } else if (words > 70) {
    p.push(`The message is ${words} words. A group chat or text should be 1-3 short sentences.`);
  }
  if (/\[(last name|professor'?s? name)\]/i.test(d.body) && (c.contacts ?? []).some((x) => x.name && d.body.includes(x.course))) {
    p.push("The professor's name is known (see Professors & contacts). Use it instead of [Last name].");
  }
  if (/\[manager'?s? name\]/i.test(d.body) && c.managerName) p.push(`The manager's name is ${c.managerName}. Use it.`);
  if (/\b(busy week|busy schedule|heavy (work)?load|a lot on my plate|lots going on|swamped|overwhelmed|things overlapping|multiple (lectures|classes|labs)|hope this (email|message) finds you|I am writing to)\b/i.test(d.body)) {
    p.push("It uses a vague claim or filler (e.g. 'heavy workload', 'busy schedule'). Use the student's own reason, a specific checkable fact from the schedule (name the other deadlines or the clashing class and time), or write [reason].");
  }
  return p;
}

/** What the student still has to fill in: every [placeholder] actually left in the draft, plus the address if there's none. */
export function missingFrom(text: string, needsAddress: boolean): string[] {
  const nice: Record<string, string> = {
    "last name": "your professor's last name",
    "student id": "your student ID",
    "reason": "your reason",
    "manager name": "your manager's name",
  };
  const found = [...new Set([...text.matchAll(/\[([^\]\n]{1,40})\]/g)].map((m) => m[1].trim()))];
  const out = found.map((f) => nice[f.toLowerCase()] ?? f.charAt(0).toLowerCase() + f.slice(1));
  if (needsAddress) out.push("the recipient's email address");
  return out.slice(0, 5);
}
