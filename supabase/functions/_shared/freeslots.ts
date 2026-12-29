// Finds blocks of free time in the coming days, so a swap request can offer real alternatives.
// Pure time maths, no AI.

import { zonedTime } from "./ical.ts";

export interface BusyBlock {
  starts_at: string;
  ends_at: string;
  all_day?: boolean;
}

export interface FreeBlock {
  start: Date;
  end: Date;
}

/**
 * Free blocks of at least `minMinutes` on each of the next `days` days (starting tomorrow),
 * between `dayStart` and `dayEnd` local time ("HH:MM"), skipping `skipDate` (YYYY-MM-DD).
 * `today` is the student's local date. Returns at most `limit` blocks, earliest first.
 */
export function freeBlocks(opts: {
  busy: BusyBlock[];
  today: string;
  tz: string;
  days?: number;
  minMinutes?: number;
  dayStart?: string;
  dayEnd?: string;
  skipDate?: string;
  limit?: number;
  /** Also look at today (default: start tomorrow). */
  fromToday?: boolean;
  /** Ignore time before this (e.g. now). */
  notBefore?: Date;
}): FreeBlock[] {
  const { busy, today, tz, days = 7, minMinutes = 180, dayStart = "09:00", dayEnd = "22:00", skipDate, limit = 4, fromToday = false, notBefore } = opts;
  const [sh, sm] = dayStart.split(":").map(Number);
  const [eh, em] = dayEnd.split(":").map(Number);
  const timed = busy.filter((b) => !b.all_day).map((b) => [Date.parse(b.starts_at), Date.parse(b.ends_at)] as const);
  const out: FreeBlock[] = [];
  const base = new Date(`${today}T12:00:00Z`);
  for (let i = fromToday ? 0 : 1; i <= days && out.length < limit; i++) {
    const d = new Date(base.getTime() + i * 86_400_000);
    const ymd = d.toISOString().slice(0, 10);
    if (ymd === skipDate) continue;
    const [y, mo, da] = ymd.split("-").map(Number);
    const winStart = Math.max(zonedTime(y, mo, da, sh, sm, 0, tz).getTime(), notBefore?.getTime() ?? 0);
    const winEnd = zonedTime(y, mo, da, eh, em, 0, tz).getTime();
    // Walk the day, jumping past anything busy.
    const dayBusy = timed.filter(([s, e]) => s < winEnd && e > winStart).sort((a, b) => a[0] - b[0]);
    let cursor = winStart;
    for (const [s, e] of [...dayBusy, [winEnd, winEnd] as const]) {
      if (s - cursor >= minMinutes * 60_000) {
        out.push({ start: new Date(cursor), end: new Date(Math.min(s, winEnd)) });
        break; // one offer per day keeps the email short
      }
      cursor = Math.max(cursor, e);
    }
  }
  return out.slice(0, limit);
}
