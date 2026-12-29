// This week's numbers for Home: study progress and estimated pay.
import { DAY, startOfDay } from './format';
import type { EventRow, StudyLog } from './types';

/** Monday 00:00 of the week containing `d`, on the phone's clock. */
export function mondayOf(d: Date): Date {
  return startOfDay(new Date(d.getTime() - ((d.getDay() + 6) % 7) * DAY));
}

/** "YYYY-MM-DD" for a date on the phone's clock (not UTC). */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const hours = (e: EventRow) => (new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime()) / 3_600_000;

/** Work hours between `from` (inclusive) and `to` (exclusive). */
export function workHours(events: EventRow[], from: Date, to: Date): number {
  return events
    .filter((e) => e.kind === 'work' && !e.all_day && new Date(e.starts_at) >= from && new Date(e.starts_at) < to)
    .reduce((h, e) => h + hours(e), 0);
}

/** Planned study blocks (from onboarding's study time), as events. */
export function isStudyBlock(e: EventRow): boolean {
  return e.title.startsWith('Study ·');
}

/** A stable key for a planned block, so ticking it off twice doesn't count twice. */
export function blockKey(e: EventRow): string {
  return `${e.title}|${e.starts_at}`;
}

export function minutesLogged(log: StudyLog[], weekStart: Date): number {
  const from = localDay(weekStart);
  return log.filter((l) => l.studied_on >= from).reduce((m, l) => m + l.minutes, 0);
}

/** "$297" for totals; `cents` for rates like "$16.50". */
export function money(n: number, cents = false): string {
  const digits = cents && n % 1 ? 2 : 0;
  return `$${n.toLocaleString('en-CA', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function hoursLabel(h: number): string {
  return `${h.toFixed(h % 1 ? 1 : 0)} h`;
}
