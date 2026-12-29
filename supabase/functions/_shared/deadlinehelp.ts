// Helping with one deadline: first offer three choices, then do the one picked.
//   1. Block study time   -> free sessions before the due date (exact time maths, no AI)
//   2. Email for extension -> the drafter writes it
//   3. Set a reminder      -> the day before it's due
// The choice buttons send fixed phrases, so they're handled here instantly without the AI.

import { freeBlocks, type BusyBlock } from "./freeslots.ts";
import { zonedTime } from "./ical.ts";
import { formatLocal } from "./time.ts";

export interface OpenDeadline {
  id: string;
  title: string;
  course: string | null;
  due_at: string;
  kind?: string;
  estimate_hours?: number | null;
  stakes?: string;
  parent_id?: string | null;
}

export interface Choice {
  label: string;
  prompt: string;
  icon: string;
}

const Q = (s: string) => `“${s}”`;

/** The exact phrases the choice buttons send. */
export const PHRASE = {
  help: /^help me with “(.+?)”/i,
  plan: /^block study time for “(.+?)”/i,
  remind: /^set a reminder for “(.+?)”/i,
  exam: /^plan exam review for “(.+?)”/i,
  steps: /^break “(.+?)”.*\binto steps/i,
  week: /^plan my week\b/i,
  // "next available time", "other times", "more slots", "when else am I free", "any later time?"
  more: /\b(next|other|another|more|different|later|earlier|else)\b[^.?!]*\b(time|times|slot|slots|availab\w*|free|session|sessions)\b|\bwhen (else )?(am i|can i|could i) (free|study|work)/i,
};

/** The deadline we were just talking about: the last one named in the chat. */
export function deadlineFromHistory(history: { from: string; text: string }[], deadlines: OpenDeadline[]): OpenDeadline | null {
  for (const h of [...history].reverse()) {
    const lower = h.text.toLowerCase();
    const hit = deadlines
      .filter((d) => lower.includes(d.title.toLowerCase()))
      .sort((a, b) => b.title.length - a.title.length)[0];
    if (hit) return hit;
  }
  return null;
}

/**
 * Every free gap of at least `minMinutes` between now and the deadline (9 AM–10 PM each day),
 * soonest first. Unlike study sessions, a day can have several gaps.
 */
export function freeWindows(opts: { busy: BusyBlock[]; tz: string; now: Date; until: Date; minMinutes?: number; limit?: number }): { start: Date; end: Date }[] {
  const { busy, tz, now, until, minMinutes = 45, limit = 8 } = opts;
  const timed = busy.filter((b) => !b.all_day).map((b) => [Date.parse(b.starts_at), Date.parse(b.ends_at)] as const).sort((a, b) => a[0] - b[0]);
  const out: { start: Date; end: Date }[] = [];
  const startAt = Math.ceil((now.getTime() + 15 * 60_000) / (15 * 60_000)) * 15 * 60_000;
  const endAt = until.getTime() - 30 * 60_000;
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  for (let day = 0; day < 21 && out.length < limit; day++) {
    const ymd = fmt.format(new Date(now.getTime() + day * 86_400_000));
    const [y, m, d] = ymd.split("-").map(Number);
    const winStart = Math.max(zonedTime(y, m, d, 9, 0, 0, tz).getTime(), startAt);
    const winEnd = Math.min(zonedTime(y, m, d, 22, 0, 0, tz).getTime(), endAt);
    if (winEnd - winStart < minMinutes * 60_000) {
      if (zonedTime(y, m, d, 0, 0, 0, tz).getTime() > endAt) break;
      continue;
    }
    let cursor = winStart;
    for (const [s, e] of [...timed.filter(([s, e]) => s < winEnd && e > winStart), [winEnd, winEnd] as const]) {
      if (s - cursor >= minMinutes * 60_000) out.push({ start: new Date(cursor), end: new Date(Math.min(s, winEnd)) });
      cursor = Math.max(cursor, e);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** How many 90-minute sessions a deadline needs: from the student's estimate, else by type (capped at 6). */
export function sessionsNeeded(d: OpenDeadline, fallback?: number): number {
  const h = Number(d.estimate_hours);
  if (h > 0) return Math.min(6, Math.max(1, Math.ceil(h / 1.5)));
  if (fallback) return fallback;
  if (d.kind === "exam" || d.stakes === "high") return 3;
  if (d.kind === "assignment") return 2;
  return 1; // quizzes, readings and other small items
}

/** Finds the open deadline a title refers to (prefers one whose course is also mentioned). */
export function findDeadline(title: string, text: string, deadlines: OpenDeadline[]): OpenDeadline | null {
  const t = title.trim().toLowerCase();
  if (!t) return null;
  const matches = deadlines.filter((d) => d.title.trim().toLowerCase() === t);
  const pool = matches.length ? matches : deadlines.filter((d) => d.title.toLowerCase().includes(t) || t.includes(d.title.toLowerCase()));
  if (!pool.length) return null;
  const lower = text.toLowerCase();
  return pool.find((d) => d.course && lower.includes(d.course.toLowerCase())) ?? pool[0];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
/** Words that mean the student wants something specific, so the AI should handle it. */
const ACTION = /\b(e-?mail|mail|draft|write|message|text|remind|reminder|extension|extend|clash|conflict|shift|swap|cover|block|schedule it|add)\b/i;

/**
 * Spots a deadline the student is talking about without the AI, e.g. "when should I do my CSCI 2110
 * assignment 6?". Needs the course code, or the title's name/number. Returns null if the message asks
 * for something specific (an email, a reminder...) or names no single deadline.
 */
export function deadlineInText(text: string, deadlines: OpenDeadline[]): OpenDeadline | null {
  if (ACTION.test(text)) return null;
  const q = ` ${norm(text)} `;
  const scored = deadlines.map((d) => {
    const title = norm(d.title);
    const course = d.course ? norm(d.course) : "";
    const courseHit = !!course && (q.includes(` ${course} `) || q.includes(` ${course.replace(" ", "")} `));
    const words = title.split(" ").filter((w) => w.length > 2 && !["the", "and", "for", "due"].includes(w));
    const nums = title.match(/\d+/g) ?? [];
    const wordHits = words.filter((w) => q.includes(` ${w} `)).length;
    const numHit = nums.some((n) => q.includes(` ${n} `));
    const fullTitle = title.length > 3 && q.includes(` ${title} `);
    const score = (fullTitle ? 3 : 0) + (courseHit ? 2 : 0) + (numHit ? 1 : 0) + Math.min(wordHits, 2);
    return { d, score, courseHit, numHit, fullTitle, wordHits };
  }).filter((x) => x.fullTitle || (x.courseHit && (x.numHit || x.wordHits > 0)) || (x.numHit && x.wordHits > 0))
    .sort((a, b) => b.score - a.score);
  if (!scored.length || (scored[1] && scored[1].score === scored[0].score)) return null; // none, or too ambiguous
  return scored[0].d;
}

export function describe(d: OpenDeadline, tz: string): string {
  return `${d.title}${d.course ? ` (${d.course})` : ""}, due ${formatLocal(d.due_at, tz)}`;
}

/** The three choices for a deadline. */
export function choicesFor(d: OpenDeadline, tz: string): Choice[] {
  const course = d.course ? ` (${d.course})` : "";
  return [
    { label: "Block study time", icon: "book", prompt: `Block study time for ${Q(d.title)}${course}` },
    {
      label: "Email prof for an extension",
      icon: "mail",
      prompt: `Draft an email to my professor asking for an extension on ${Q(d.title)}${course}, due ${formatLocal(d.due_at, tz)}.`,
    },
    { label: "Set a reminder", icon: "alarm", prompt: `Set a reminder for ${Q(d.title)}${course}` },
  ];
}

/** Up to `count` study sessions of `minutes` each, in free time before the deadline (at most one a day). */
export function studySessions(opts: {
  deadline: OpenDeadline;
  busy: BusyBlock[];
  today: string;
  tz: string;
  now: Date;
  minutes?: number;
  count?: number;
}): { start: Date; end: Date }[] {
  const { deadline, busy, today, tz, now, minutes = 90, count = sessionsNeeded(opts.deadline) } = opts;
  const due = new Date(deadline.due_at);
  const days = Math.max(0, Math.ceil((due.getTime() - now.getTime()) / 86_400_000));
  const blocks = freeBlocks({
    busy, today, tz, days: Math.min(days, 10), minMinutes: minutes, dayStart: "09:00", dayEnd: "22:00",
    fromToday: true, notBefore: new Date(now.getTime() + 30 * 60_000), limit: 12,
  });
  const sessions: { start: Date; end: Date }[] = [];
  for (const b of blocks) {
    const start = new Date(Math.ceil(b.start.getTime() / (15 * 60_000)) * 15 * 60_000); // tidy :00/:15/:30/:45
    const end = new Date(start.getTime() + minutes * 60_000);
    if (end > b.end || end > new Date(due.getTime() - 60 * 60_000)) continue; // finish at least an hour before it's due
    sessions.push({ start, end });
    if (sessions.length >= count) break;
  }
  return sessions;
}

/**
 * When to remind: 6 PM (local) the day before it's due. If that's passed, 3 hours before it's due;
 * if that's passed too, in 5 minutes.
 */
export function reminderTime(due: Date, now: Date, tz: string): Date | null {
  if (due <= now) return null;
  const soon = now.getTime() + 10 * 60_000;
  const dueDay = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(due); // YYYY-MM-DD
  const dayBefore = new Date(new Date(`${dueDay}T12:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
  const [y, m, d] = dayBefore.split("-").map(Number);
  const evening = zonedTime(y, m, d, 18, 0, 0, tz);
  if (evening.getTime() > soon && evening < due) return evening;
  const threeBefore = new Date(due.getTime() - 3 * 3_600_000);
  if (threeBefore.getTime() > soon) return threeBefore;
  return new Date(now.getTime() + 5 * 60_000);
}

/** Free 90-minute sessions 5, 3, 2 and 1 days before an exam (spaced review). Skips days that are past or full. */
export function examReview(opts: { deadline: OpenDeadline; busy: BusyBlock[]; tz: string; now: Date }): { start: Date; end: Date }[] {
  const { deadline, busy, tz, now } = opts;
  const dueDay = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(deadline.due_at));
  const out: { start: Date; end: Date }[] = [];
  for (const before of [5, 3, 2, 1]) {
    // freeBlocks looks at "today + 1", so ask from the day before the review day.
    const dayBeforeReview = new Date(new Date(`${dueDay}T12:00:00Z`).getTime() - (before + 1) * 86_400_000).toISOString().slice(0, 10);
    const [b] = freeBlocks({ busy, today: dayBeforeReview, tz, days: 1, minMinutes: 90, limit: 1, notBefore: new Date(now.getTime() + 30 * 60_000) });
    if (!b) continue;
    const start = new Date(Math.ceil(b.start.getTime() / (15 * 60_000)) * 15 * 60_000);
    const end = new Date(start.getTime() + 90 * 60_000);
    if (end <= b.end && end < new Date(deadline.due_at)) out.push({ start, end });
  }
  return out;
}

/**
 * One plan for every deadline due in the next 7 days, soonest first, without double-booking:
 * each session is added to "busy" before planning the next deadline.
 */
export function weekPlan(opts: { deadlines: OpenDeadline[]; busy: BusyBlock[]; today: string; tz: string; now: Date }) {
  const { tz, today, now } = opts;
  const busy = [...opts.busy];
  const soon = opts.deadlines
    .filter((d) => new Date(d.due_at).getTime() - now.getTime() < 7 * 86_400_000)
    .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
  const plans: { deadline: OpenDeadline; blocks: { start: Date; end: Date }[] }[] = [];
  const perDay = new Map<string, number>();
  const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const MAX_PER_DAY = 2;
  for (const d of soon) {
    // Days already at the limit count as fully busy for this deadline.
    const full = [...perDay.entries()].filter(([, n]) => n >= MAX_PER_DAY).map(([day]) => {
      const [y, m, dd] = day.split("-").map(Number);
      return { starts_at: zonedTime(y, m, dd, 0, 0, 0, tz).toISOString(), ends_at: zonedTime(y, m, dd, 23, 59, 0, tz).toISOString() };
    });
    const blocks = studySessions({ deadline: d, busy: [...busy, ...full], today, tz, now, count: sessionsNeeded(d) });
    for (const b of blocks) {
      perDay.set(dayOf(b.start), (perDay.get(dayOf(b.start)) ?? 0) + 1);
      // Keep a 30-minute break after each session.
      busy.push({ starts_at: b.start.toISOString(), ends_at: new Date(b.end.getTime() + 30 * 60_000).toISOString() });
    }
    plans.push({ deadline: d, blocks });
  }
  return plans;
}
