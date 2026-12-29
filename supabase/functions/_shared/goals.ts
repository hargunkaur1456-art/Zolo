// Weekly study goal: is the student falling behind? Pure functions, easy to test.

/** Monday of the week containing a local date "YYYY-MM-DD", as "YYYY-MM-DD". */
export function weekStart(localDate: string): string {
  const d = new Date(`${localDate}T12:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** 1 = Monday … 7 = Sunday, for a local date "YYYY-MM-DD". */
export function isoWeekday(localDate: string): number {
  const day = new Date(`${localDate}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * From Thursday on, the student is "behind" if they've done under half their weekly goal.
 * Earlier in the week there's still time, so no nudge.
 */
export function studyBehind(goalHours: number | null | undefined, minutesThisWeek: number, localDate: string): boolean {
  if (!goalHours || goalHours <= 0) return false;
  if (isoWeekday(localDate) < 4) return false;
  return minutesThisWeek < goalHours * 60 * 0.5;
}
