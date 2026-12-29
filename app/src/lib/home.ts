// Pure helpers behind the Home cards: what's on now/next, the next free slot,
// today's focus pick, the study streak, the daily brief, and payday.
import { DAY, sameDay, startOfDay, timeLabel } from './format';
import type { Deadline, EventRow, Routine, StudyLog } from './types';
import { localDay } from './week';

const MIN = 60_000;
const timed = (events: EventRow[]) => events.filter((e) => !e.all_day);

/** Things you leave home for, so "leave by" makes sense. */
const GO_OUT = new Set(['school', 'work', 'sport']);

export interface UpNext {
  current: EventRow | null;
  next: EventRow | null; // the next thing today
  freeFor: number | null; // minutes until `next` when nothing is on now
  leaveBy: Date | null; // when to head out for `next`, if a commute is set
}

export function upNext(events: EventRow[], now: Date, commuteMin?: number): UpNext {
  const list = timed(events);
  const current = list.find((e) => new Date(e.starts_at) <= now && new Date(e.ends_at) > now) ?? null;
  const next =
    list
      .filter((e) => new Date(e.starts_at) > now && sameDay(new Date(e.starts_at), now))
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0] ?? null;
  const freeFor = !current && next ? Math.round((new Date(next.starts_at).getTime() - now.getTime()) / MIN) : null;
  let leaveBy: Date | null = null;
  if (next && commuteMin && GO_OUT.has(next.kind)) {
    const at = new Date(new Date(next.starts_at).getTime() - commuteMin * MIN);
    if (at.getTime() > now.getTime() - 10 * MIN) leaveBy = at;
  }
  return { current, next, freeFor, leaveBy };
}

/** "in 25 min", "in 1 h 10 min", "in 3 h". */
export function inLabel(minutes: number): string {
  if (minutes < 1) return 'now';
  if (minutes < 60) return `in ${minutes} min`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h >= 3 || !m ? `in ${h} h` : `in ${h} h ${m} min`;
}

/**
 * The first free gap of at least `minMinutes`, 9 AM–10 PM, today or tomorrow, starting 15 minutes from now
 * (rounded up to the quarter hour) and ending 30 minutes before `until`.
 */
export function nextFreeSlot(events: EventRow[], now: Date, until?: Date, minMinutes = 45): { start: Date; end: Date } | null {
  const busy = timed(events)
    .map((e) => ({ s: new Date(e.starts_at).getTime(), e: new Date(e.ends_at).getTime() }))
    .sort((a, b) => a.s - b.s);
  const q = 15 * MIN;
  const earliest = Math.ceil((now.getTime() + 15 * MIN) / q) * q;
  for (let day = 0; day < 2; day++) {
    const base = startOfDay(new Date(now.getTime() + day * DAY));
    let from = Math.max(base.getTime() + 9 * 3_600_000, earliest);
    let to = base.getTime() + 22 * 3_600_000;
    if (until) to = Math.min(to, until.getTime() - 30 * MIN);
    if (to - from < minMinutes * MIN) continue;
    for (const b of busy) {
      if (b.e <= from) continue;
      if (b.s >= to) break;
      if (b.s - from >= minMinutes * MIN) return { start: new Date(from), end: new Date(b.s) };
      from = Math.max(from, b.e);
    }
    if (to - from >= minMinutes * MIN) return { start: new Date(from), end: new Date(to) };
  }
  return null;
}

export interface Focus {
  deadline: Deadline;
  reasons: string[]; // "due tomorrow", "worth 15%", "about 3 h of work"
}

/** The one thing most worth doing today: soon, heavy and big beats far, light and small. */
export function focusPick(deadlines: Deadline[], now: Date): Focus | null {
  const open = deadlines.filter(
    (d) => d.status === 'open' && !d.submitted && !d.parent_id && new Date(d.due_at) > now && new Date(d.due_at).getTime() - now.getTime() < 14 * DAY,
  );
  if (!open.length) return null;
  const isBig = (d: Deadline) => d.kind === 'exam' || d.stakes === 'high';
  const score = (d: Deadline) => {
    const days = Math.max(0.25, (new Date(d.due_at).getTime() - now.getTime()) / DAY);
    const work = d.estimate_hours ? Number(d.estimate_hours) : isBig(d) ? 4 : 2;
    return ((isBig(d) ? 2 : 1) * (1 + (d.weight ? Number(d.weight) : 0) / 20) * work) / days ** 1.5; // closeness counts most
  };
  const best = [...open].sort((a, b) => score(b) - score(a))[0];
  const days = Math.round((startOfDay(new Date(best.due_at)).getTime() - startOfDay(now).getTime()) / DAY);
  const reasons = [days <= 0 ? `due today at ${timeLabel(best.due_at)}` : days === 1 ? 'due tomorrow' : `due in ${days} days`];
  if (best.weight) reasons.push(`worth ${Number(best.weight)}%`);
  if (best.kind === 'exam') reasons.push('an exam');
  if (best.estimate_hours) reasons.push(`about ${Number(best.estimate_hours)} h of work`);
  return { deadline: best, reasons };
}

/** Days in a row with any study logged, counting back from today (or from yesterday if today isn't done yet). */
export function studyStreak(log: StudyLog[], now: Date): { days: number; doneToday: boolean } {
  const days = new Set(log.map((l) => l.studied_on));
  const doneToday = days.has(localDay(now));
  const noon = startOfDay(now).getTime() + 12 * 3_600_000; // noon dodges daylight-saving edges
  let n = 0;
  for (let i = doneToday ? 0 : 1; days.has(localDay(new Date(noon - i * DAY))); i++) n++;
  return { days: n, doneToday };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One line under the greeting: the plan in the morning, what's left in the afternoon, a wrap-up at night. */
export function dailyBrief(events: EventRow[], deadlines: Deadline[], log: StudyLog[], now: Date): string {
  const h = now.getHours();
  if (h >= 18) {
    const mins = log.filter((l) => l.studied_on === localDay(now)).reduce((m, l) => m + l.minutes, 0);
    const tomorrow = timed(events)
      .filter((e) => sameDay(new Date(e.starts_at), new Date(now.getTime() + DAY)))
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
    const time = mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`;
    const studied = mins ? `You studied ${time} today.` : 'No study logged today.';
    return `${studied} ${tomorrow ? `Tomorrow starts at ${timeLabel(tomorrow.starts_at)} with ${tomorrow.title}.` : 'Nothing on tomorrow yet.'}`;
  }
  const today = timed(events).filter((e) => sameDay(new Date(e.starts_at), now));
  const left = h < 12 ? today : today.filter((e) => new Date(e.ends_at) > now);
  const due = deadlines.filter((d) => d.status === 'open' && !d.submitted && !d.parent_id && sameDay(new Date(d.due_at), now) && new Date(d.due_at) > now);
  const of = (kind: string) => left.filter((e) => e.kind === kind).length;
  const parts = [
    of('school') && count(of('school'), 'class', 'classes'),
    of('work') && count(of('work'), 'shift', 'shifts'),
    of('sport') && count(of('sport'), 'practice', 'practices'),
    due.length && count(due.length, 'deadline', 'deadlines'),
  ].filter(Boolean) as string[];
  if (!parts.length) return h < 12 ? 'A clear day: nothing scheduled.' : 'Nothing else scheduled today.';
  return `${h < 12 ? 'Today' : 'Still to go'}: ${parts.join(' · ')}`;
}

/** The next payday on or after today, from Settings (weekly, or every 2 weeks from a known payday). */
export function nextPayday(payday: Routine['payday'], now: Date): Date | null {
  if (!payday) return null;
  const today = startOfDay(now);
  if (payday.every === 2 && payday.anchor) {
    const [y, m, d] = payday.anchor.split('-').map(Number);
    const anchor = new Date(y, m - 1, d);
    const periods = Math.max(0, Math.ceil(Math.round((today.getTime() - anchor.getTime()) / DAY) / 14));
    return new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + periods * 14);
  }
  const ahead = (payday.weekday - today.getDay() + 7) % 7;
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + ahead);
}

/** Hours of shifts that have already ended between `from` and now. */
export function workedSoFar(events: EventRow[], from: Date, now: Date): number {
  return timed(events)
    .filter((e) => e.kind === 'work' && new Date(e.starts_at) >= from && new Date(e.ends_at) <= now)
    .reduce((h, e) => h + (new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime()) / 3_600_000, 0);
}
