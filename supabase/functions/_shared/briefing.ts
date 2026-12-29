// The daily briefing, computed by Zolo (never guessed by the AI): what's due, what's clashing,
// and what's important, ranked and capped at the 5 most urgent things plus a "+N more" count.
// Pure: no database, no Deno APIs, so it runs in edge functions and in Node unit tests.

export interface BDeadline {
  id: string;
  title: string;
  course: string | null;
  due_at: string;
  kind: string; // assignment | quiz | exam | admin | other
  status: string; // open | done
  stakes?: string | null; // normal | high
  submitted?: boolean | null;
  parent_id?: string | null;
  estimate_hours?: number | null;
  prev_due_at?: string | null;
  due_changed_at?: string | null;
}

export interface BEvent {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  kind: string; // school | work | sport | other
}

export interface BReminder {
  id: string;
  text: string;
  due_at: string;
}

export type ItemType = "overdue" | "due" | "clash" | "important";

export interface BriefingItem {
  ref: string; // D1, C1, I1: what the agent passes to tools. Never spoken.
  type: ItemType;
  text: string; // one plain-English line the agent can say
  tier: number; // lower = more urgent
  at: number; // ms, for ordering inside a tier
  deadline_id?: string;
  event_ids?: string[];
  reminder_id?: string;
}

export interface Briefing {
  generated_at: string;
  tz: string;
  items: BriefingItem[]; // the top 5, most urgent first
  more_count: number; // everything else that's worth a look in the app
  total: number;
  empty: boolean;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const MAX_ITEMS = 5;

// ---------------------------------------------------------------- privacy

/** Never on a call: grades, money, discipline. These are left out (and counted as "more in the app"). */
const NEVER_SAY = /\b(grades?|graded|marks?|score|gpa|transcript|tuition|fees?|payment|invoice|bursary|loan|refund|owing|balance|disciplin\w*|probation|misconduct|plagiarism|academic integrity|suspension)\b/i;
/** Health-related titles are spoken generically ("a placement document") instead of read out. */
const HEALTH = /\b(immuni[sz]\w*|vaccin\w*|medical|health record|doctor|physician|clinic visit|tb test|mental health|counsell?ing|therapy|diagnos\w*)\b/i;

export function isSensitive(title: string): boolean {
  return NEVER_SAY.test(title);
}

/** What the agent may say for this item's name. */
export function speakableTitle(d: Pick<BDeadline, "title" | "kind" | "course">): string {
  if (HEALTH.test(d.title)) return d.kind === "admin" || /placement|clinical/i.test(d.course ?? "") ? "a placement document" : "a personal admin item";
  return d.title;
}

// ---------------------------------------------------------------- time words

function parts(ms: number, tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "long" });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), weekday: p.weekday as string };
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
}

/** "4 pm", "11:59 pm", "9:30 am", "noon" */
export function clockWords(ms: number, tz: string): string {
  const { hour, minute } = parts(ms, tz);
  if (hour === 12 && minute === 0) return "noon";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const ap = hour < 12 ? "am" : "pm";
  return minute ? `${h12}:${String(minute).padStart(2, "0")} ${ap}` : `${h12} ${ap}`;
}

/** Natural day words: "today at 4 pm", "tonight at 11:59 pm", "tomorrow morning at 9 am", "Friday at 5 pm", "December 14". */
export function whenWords(ms: number, now: number, tz: string): string {
  const t = parts(ms, tz), n = parts(now, tz);
  const d = dayDiff(n.date, t.date);
  const clock = clockWords(ms, tz);
  if (d === 0) return t.hour >= 18 ? `tonight at ${clock}` : `today at ${clock}`;
  if (d === 1) return t.hour < 12 ? `tomorrow morning at ${clock}` : t.hour >= 18 ? `tomorrow night at ${clock}` : `tomorrow at ${clock}`;
  if (d === -1) return `yesterday at ${clock}`;
  if (d > 1 && d < 7) return `${t.weekday} at ${clock}`;
  if (d < -1 && d > -7) return `last ${t.weekday}`;
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, month: "long", day: "numeric" }).format(new Date(ms));
}

const KIND_NOUN: Record<string, string> = { school: "class", work: "shift", sport: "practice", other: "plan" };
const isStudyBlock = (e: BEvent) => /^Study · /.test(e.title);

// ---------------------------------------------------------------- clashes

export interface Clash {
  kind: "overlap" | "bunched" | "during";
  start: number; // when the clash starts (ms)
  text: string;
  event_ids?: string[];
  deadline_ids?: string[];
}

/** Timed events that overlap each other in [from, to). Study blocks Zolo planned are left out. */
export function eventOverlaps(events: BEvent[], from: number, to: number, tz: string, now: number): Clash[] {
  const list = events
    .filter((e) => !e.all_day && !isStudyBlock(e))
    .map((e) => ({ e, s: Date.parse(e.starts_at), en: Date.parse(e.ends_at) }))
    .filter((x) => x.en > from && x.s < to && x.en > x.s)
    .sort((a, b) => a.s - b.s);
  const out: Clash[] = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length && list[j].s < list[i].en; j++) {
      const a = list[i], b = list[j];
      if (a.e.title === b.e.title && a.s === b.s) continue; // the same thing from two calendars
      const s = Math.max(a.s, b.s), en = Math.min(a.en, b.en);
      if (en <= s) continue;
      out.push({ kind: "overlap", start: s, event_ids: [a.e.id, b.e.id], text: `${a.e.title} overlaps ${b.e.title} ${whenWords(s, now, tz)} until ${clockWords(en, tz)}.` });
    }
  }
  return out;
}

/** Two or more deadlines within the same 24 hours. Each bunch is reported once. */
export function bunchedDeadlines(deadlines: BDeadline[], now: number, tz: string): Clash[] {
  const list = deadlines.map((d) => ({ d, t: Date.parse(d.due_at) })).sort((a, b) => a.t - b.t);
  const out: Clash[] = [];
  let i = 0;
  while (i < list.length) {
    let j = i;
    while (j + 1 < list.length && list[j + 1].t - list[i].t <= DAY) j++;
    if (j > i) {
      const group = list.slice(i, j + 1);
      const names = group.map((g) => `${speakableTitle(g.d)} ${whenWords(g.t, now, tz)}`);
      const count = group.length === 2 ? "Two things are" : `${group.length} things are`;
      out.push({ kind: "bunched", start: group[0].t, deadline_ids: group.map((g) => g.d.id), text: `${count} due within a day: ${joinWords(names)}.` });
      i = j + 1;
    } else i++;
  }
  return out;
}

/** A deadline that falls while she's at a class, shift or practice. */
export function deadlinesDuringEvents(deadlines: BDeadline[], events: BEvent[], now: number, tz: string): Clash[] {
  const out: Clash[] = [];
  for (const d of deadlines) {
    const t = Date.parse(d.due_at);
    const e = events.find((x) => !x.all_day && !isStudyBlock(x) && Date.parse(x.starts_at) <= t && t < Date.parse(x.ends_at));
    if (!e) continue;
    const noun = KIND_NOUN[e.kind] ?? "plan";
    out.push({
      kind: "during",
      start: t,
      deadline_ids: [d.id],
      event_ids: [e.id],
      text: `${speakableTitle(d)} is due ${whenWords(t, now, tz)}, while you're at ${e.title}, your ${noun} from ${clockWords(Date.parse(e.starts_at), tz)} to ${clockWords(Date.parse(e.ends_at), tz)}. Submit it before it starts.`,
    });
  }
  return out;
}

function joinWords(list: string[]): string {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

// ---------------------------------------------------------------- the briefing

export interface BriefingInput {
  deadlines: BDeadline[];
  events: BEvent[];
  reminders: BReminder[];
  now: Date;
  tz: string;
}

/**
 * Builds the ranked briefing. Tiers (lower = sooner on the call):
 *   0 overdue · 1 clash in the next 72 h · 2 due in the next 24 h · 3 moved due dates and high-stakes paperwork
 *   4 reminders she set · 5 clash later this week · 6 due later this week
 */
export function buildBriefing({ deadlines, events, reminders, now, tz }: BriefingInput): Briefing {
  const n = now.getTime();
  const weekEnd = n + 7 * DAY;
  let hidden = 0;

  const open = deadlines.filter((d) => d.status === "open" && !d.submitted && !d.parent_id);
  const safe = open.filter((d) => {
    if (!isSensitive(d.title)) return true;
    const t = Date.parse(d.due_at);
    if (t > n - 7 * DAY && t <= weekEnd) hidden++;
    return false;
  });
  const overdue = safe.filter((d) => Date.parse(d.due_at) <= n && Date.parse(d.due_at) > n - 7 * DAY);
  const upcoming = safe.filter((d) => Date.parse(d.due_at) > n && Date.parse(d.due_at) <= weekEnd);

  type Draft = Omit<BriefingItem, "ref">;
  const drafts: Draft[] = [];
  const effort = (d: BDeadline) => (d.estimate_hours ? ` It's about ${Number(d.estimate_hours)} hours of work.` : "");
  const course = (d: BDeadline) => (d.course && !HEALTH.test(d.title) ? ` for ${d.course}` : "");
  const highStakes = (d: BDeadline) => d.stakes === "high" || d.kind === "exam";

  for (const d of overdue) {
    const t = Date.parse(d.due_at);
    drafts.push({ type: "overdue", tier: 0, at: t, deadline_id: d.id, text: `${speakableTitle(d)}${course(d)} was due ${whenWords(t, n, tz)} and isn't marked done yet.` });
  }

  for (const d of upcoming) {
    const t = Date.parse(d.due_at);
    const changed = d.due_changed_at && d.prev_due_at && Date.parse(d.due_changed_at) > n - 3 * DAY;
    if (changed) {
      drafts.push({
        type: "important", tier: 3, at: t, deadline_id: d.id,
        text: `Heads up: the due date for ${speakableTitle(d)}${course(d)} moved from ${whenWords(Date.parse(d.prev_due_at!), n, tz)} to ${whenWords(t, n, tz)}.`,
      });
      continue;
    }
    const stakes = highStakes(d) ? (d.kind === "exam" ? " It's an exam." : " It's high stakes.") : "";
    drafts.push({
      type: "due", tier: t - n <= DAY ? 2 : 6, at: t - (highStakes(d) ? HOUR : 0), deadline_id: d.id,
      text: `${speakableTitle(d)}${course(d)} is due ${whenWords(t, n, tz)}.${stakes}${effort(d)}`,
    });
  }

  // High-stakes paperwork a bit further out (8 to 14 days) is still worth a mention.
  for (const d of safe) {
    const t = Date.parse(d.due_at);
    if (t > weekEnd && t <= n + 14 * DAY && d.kind === "admin" && d.stakes === "high") {
      drafts.push({ type: "important", tier: 3, at: t, deadline_id: d.id, text: `${speakableTitle(d)} is due ${whenWords(t, n, tz)}. It's high stakes, so it's worth starting early.` });
    }
  }

  // Things she asked to be reminded about in the next 24 hours (or missed in the last 24).
  for (const r of reminders) {
    const t = Date.parse(r.due_at);
    if (t <= n - DAY || t > n + DAY || isSensitive(r.text)) continue;
    const what = HEALTH.test(r.text) ? "a personal admin item" : r.text;
    drafts.push({ type: "important", tier: 4, at: t, reminder_id: r.id, text: `You asked to be reminded: ${what}, ${t < n ? "from" : ""} ${whenWords(t, n, tz)}.`.replace(",  ", ", ") });
  }

  // Clashes
  const clashes = [...eventOverlaps(events, n, weekEnd, tz, n), ...bunchedDeadlines(upcoming, n, tz), ...deadlinesDuringEvents(upcoming, events, n, tz)];
  for (const c of clashes) {
    drafts.push({ type: "clash", tier: c.start - n <= 3 * DAY ? 1 : 5, at: c.start, event_ids: c.event_ids, deadline_id: c.deadline_ids?.[0], text: c.text });
  }

  const ranked = rank(drafts);
  const prefix: Record<ItemType, string> = { overdue: "D", due: "D", clash: "C", important: "I" };
  const used: Record<string, number> = {};
  const items = ranked.slice(0, MAX_ITEMS).map((d) => {
    const p = prefix[d.type];
    used[p] = (used[p] ?? 0) + 1;
    return { ref: `${p}${used[p]}`, ...d, text: d.text.charAt(0).toUpperCase() + d.text.slice(1) };
  });
  const total = ranked.length + hidden;
  return { generated_at: now.toISOString(), tz, items, more_count: total - items.length, total, empty: total === 0 };
}

export function rank<T extends { tier: number; at: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.tier - b.tier || a.at - b.at);
}

// ---------------------------------------------------------------- call variables

/** "Wednesday morning", "Friday evening" */
export function briefingLabel(now: Date, tz: string): string {
  const p = parts(now.getTime(), tz);
  return `${p.weekday} ${p.hour < 12 ? "morning" : p.hour < 17 ? "afternoon" : "evening"}`;
}

/** Everything the agent needs to speak without a tool call. All values are strings (Retell requires it). */
export function briefingVariables(b: Briefing, firstName: string, briefingId: string): Record<string, string> {
  const now = Date.parse(b.generated_at);
  const [top, ...rest] = b.items;
  const of = (t: ItemType[]) => rest.filter((i) => t.includes(i.type)).map((i) => i.text).join(" ") || "none";
  return {
    first_name: firstName || "there",
    briefing_label: briefingLabel(new Date(now), b.tz),
    now_local: new Intl.DateTimeFormat("en-CA", { timeZone: b.tz, weekday: "long", hour: "numeric", minute: "2-digit" }).format(new Date(now)),
    top_item: top?.text ?? "none",
    due_summary: of(["overdue", "due"]),
    clash_summary: of(["clash"]),
    important_summary: of(["important"]),
    more_count: String(b.more_count),
    item_refs: b.items.map((i) => `${i.ref}: ${i.text}`).join(" | ") || "none",
    briefing_id: briefingId,
  };
}

/** The full briefing as a message (for send_summary_text and the "all clear" note). */
export function briefingText(b: Briefing, firstName: string): string {
  if (b.empty) return `You're all clear today, ${firstName || "there"}. Nothing due, clashing or new.`;
  const lines = b.items.map((i, n) => `${n + 1}. ${i.text}`);
  if (b.more_count > 0) lines.push(`+${b.more_count} more in the Zolo app.`);
  return `Your Zolo briefing:\n${lines.join("\n")}`;
}
