// Time helpers that respect the student's own time zone.

export type LocalParts = { date: string; minutes: number };

/** Local calendar date (YYYY-MM-DD) and minutes after midnight in `tz`. */
export function localParts(at: Date, tz: string): LocalParts {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** "21:20" or "21:20:00" -> 1280 */
export function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** Is `m` inside [start, end)? Handles windows that wrap past midnight (e.g. 23:00 to 07:00). */
export function inWindow(m: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

/** Human time like "Fri Oct 23, 4:00 PM" in the student's zone. */
export function formatLocal(at: Date | string, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(at));
}

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
