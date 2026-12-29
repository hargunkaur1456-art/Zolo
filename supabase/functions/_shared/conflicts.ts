// Clash detection: a sweep over events sorted by start time.

export type Kind = "work" | "sport" | "school" | "other";

export interface CalEvent {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  kind: Kind;
}

export interface Clash {
  a: CalEvent;
  b: CalEvent;
  overlapStart: Date;
  overlapEnd: Date;
}

/**
 * Two events clash when they overlap by at least `minOverlapMin` minutes and
 * the pair matters: anything involving work, or two different commitments
 * (sport vs school). All-day events and other-vs-other pairs are ignored.
 */
export function clashMatters(a: Kind, b: Kind): boolean {
  if (a === "other" && b === "other") return false;
  if (a === "work" || b === "work") return true;
  return a !== b && a !== "other" && b !== "other";
}

export function findClashes(events: CalEvent[], minOverlapMin = 1): Clash[] {
  const timed = events
    .filter((e) => !e.all_day)
    .map((e) => ({ e, s: Date.parse(e.starts_at), t: Date.parse(e.ends_at) }))
    .filter((x) => x.t > x.s)
    .sort((x, y) => x.s - y.s);

  const out: Clash[] = [];
  const active: typeof timed = [];
  for (const cur of timed) {
    // drop events that ended before this one starts
    for (let i = active.length - 1; i >= 0; i--) if (active[i].t <= cur.s) active.splice(i, 1);
    for (const prev of active) {
      const start = Math.max(prev.s, cur.s);
      const end = Math.min(prev.t, cur.t);
      if (end - start >= minOverlapMin * 60_000 && clashMatters(prev.e.kind, cur.e.kind)) {
        const [a, b] = prev.e.id < cur.e.id ? [prev.e, cur.e] : [cur.e, prev.e];
        out.push({ a, b, overlapStart: new Date(start), overlapEnd: new Date(end) });
      }
    }
    active.push(cur);
  }
  return out;
}
