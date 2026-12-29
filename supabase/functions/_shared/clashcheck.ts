// "Does this plan clash with anything?" Exact time math, no AI.
// Used by `ask` when the student describes an activity in the chat.

export interface Busy {
  title: string;
  kind: string; // school | sport | work | other
  starts_at: string;
  ends_at: string;
  all_day?: boolean;
}

export interface CheckResult {
  clashes: Busy[];
  before: Busy | null; // the last thing that ends before the plan starts (same day)
  after: Busy | null;  // the first thing that starts after the plan ends (same day)
}

/** What overlaps [start, end), plus the nearest things before and after it. All-day items are ignored. */
export function checkPlan(start: Date, end: Date, events: Busy[]): CheckResult {
  const timed = events.filter((e) => !e.all_day).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const s = start.getTime(), e = end.getTime();
  const clashes = timed.filter((x) => Date.parse(x.starts_at) < e && Date.parse(x.ends_at) > s);
  const sameDay = (t: number) => Math.abs(t - s) < 18 * 3_600_000;
  const before = [...timed].reverse().find((x) => Date.parse(x.ends_at) <= s && sameDay(Date.parse(x.ends_at))) ?? null;
  const after = timed.find((x) => Date.parse(x.starts_at) >= e && sameDay(Date.parse(x.starts_at))) ?? null;
  return { clashes, before, after };
}

/** "class", "practice / club", "shift", "study / personal" */
export function kindLabel(kind: string): string {
  return { school: "class", sport: "practice / club", work: "shift", other: "study / personal" }[kind] ?? kind;
}
