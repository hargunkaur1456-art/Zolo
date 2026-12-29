// How heavy each of the next 14 days is: deadlines (weighted by stakes and grade weight)
// plus hours of shifts and practices. Used by the workload strip on the Deadlines page.
import { DAY, sameDay, startOfDay } from './format';
import type { Deadline, EventRow } from './types';

export interface DayLoad {
  date: Date;
  score: number; // 0 = free … ~6+ = very heavy
  due: Deadline[];
  busyHours: number; // shifts + practices
}

export function dayLoads(deadlines: Deadline[], events: EventRow[], days = 14, now = new Date()): DayLoad[] {
  const start = startOfDay(now);
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(start.getTime() + i * DAY);
    const due = deadlines.filter((d) => d.status === 'open' && !d.parent_id && sameDay(new Date(d.due_at), date));
    const busyHours = events
      .filter((e) => !e.all_day && (e.kind === 'work' || e.kind === 'sport') && sameDay(new Date(e.starts_at), date))
      .reduce((h, e) => h + (new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime()) / 3_600_000, 0);
    const deadlineScore = due.reduce((n, d) => n + (d.stakes === 'high' || d.kind === 'exam' ? 2.5 : 1) + (d.weight ? Math.min(2, Number(d.weight) / 10) : 0), 0);
    return { date, due, busyHours, score: deadlineScore + busyHours / 3 };
  });
}

export function loadColor(score: number): string {
  if (score <= 0.01) return '#EEF0F4';
  if (score < 1.5) return '#CDEFE5';
  if (score < 3) return '#FFE08A';
  if (score < 5) return '#FFB36B';
  return '#FF7A7A';
}

/** The heaviest 3-day stretch, if it's actually heavy. */
export function crunch(loads: DayLoad[]): { from: Date; to: Date; deadlines: number; busyHours: number } | null {
  let best = -1, at = 0;
  for (let i = 0; i + 2 < loads.length; i++) {
    const s = loads[i].score + loads[i + 1].score + loads[i + 2].score;
    if (s > best) {
      best = s;
      at = i;
    }
  }
  if (best < 4) return null;
  const win = loads.slice(at, at + 3);
  return {
    from: win[0].date,
    to: win[2].date,
    deadlines: win.reduce((n, d) => n + d.due.length, 0),
    busyHours: Math.round(win.reduce((h, d) => h + d.busyHours, 0)),
  };
}

/** "in 3 h", "today", "tomorrow", "in 5 days", "2 days late", with a colour for how urgent it is. */
export function countdown(iso: string, now = new Date()): { text: string; tone: 'red' | 'amber' | 'grey' } {
  const ms = new Date(iso).getTime() - now.getTime();
  const h = ms / 3_600_000;
  if (ms < 0) {
    const daysAgo = Math.floor(-h / 24);
    return { text: daysAgo >= 1 ? `${daysAgo} day${daysAgo > 1 ? 's' : ''} late` : 'overdue', tone: 'red' };
  }
  if (h < 1) return { text: `in ${Math.max(1, Math.round(h * 60))} min`, tone: 'red' };
  if (h < 12) return { text: `in ${Math.round(h)} h`, tone: 'red' };
  const days = Math.round((startOfDay(new Date(iso)).getTime() - startOfDay(now).getTime()) / DAY);
  if (days <= 0) return { text: 'today', tone: 'red' };
  if (days === 1) return { text: 'tomorrow', tone: 'amber' };
  if (days <= 3) return { text: `in ${days} days`, tone: 'amber' };
  return { text: `in ${days} days`, tone: 'grey' };
}
