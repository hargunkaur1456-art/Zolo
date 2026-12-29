// Turns the weekly routine from onboarding (classes, practices, study time)
// into calendar events, so the clash finder sees them like any other event.
import { clockLabel, startOfDay } from './format';
import type { Kind, Routine, Slot, SlotType } from './types';

export const ZOLO_CALENDAR_ID = 'zolo';

export const SLOT_LABEL: Record<SlotType, string> = {
  lecture: 'Lecture',
  tutorial: 'Tutorial',
  lab: 'Lab',
  study: 'Personal study time',
};

/** Monday first, the way students read a timetable. Values match Date.getDay(). */
export const WEEKDAYS = [
  { day: 1, short: 'Mon' },
  { day: 2, short: 'Tue' },
  { day: 3, short: 'Wed' },
  { day: 4, short: 'Thu' },
  { day: 5, short: 'Fri' },
  { day: 6, short: 'Sat' },
  { day: 0, short: 'Sun' },
];

/** Every 15 minutes from 6:00 AM to 11:45 PM. */
export const TIME_OPTIONS = Array.from({ length: 76 }, (_, i) => { // 5:00 AM to 11:45 PM (early practices)
  const t = 5 * 60 + i * 15;
  const v = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  return { value: v, label: clockLabel(v) };
});

/** The time choices, plus `value` if it's off the quarter hour (classes often start at 8:35 or 10:05). */
export function timeOptionsWith(value: string | undefined) {
  if (!value || !/^\d{2}:\d{2}$/.test(value) || TIME_OPTIONS.some((o) => o.value === value)) return TIME_OPTIONS;
  return [...TIME_OPTIONS, { value, label: clockLabel(value) }].sort((a, b) => a.value.localeCompare(b.value));
}

const minutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

/** One hour after `start`, capped at 11:45 PM. */
export function hourAfter(start: string): string {
  const t = Math.min(minutes(start) + 60, 23 * 60 + 45);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export function newSlot(partial: Partial<Slot> = {}): Slot {
  return { days: [], start: '09:00', end: '10:00', ...partial };
}

/** Returns a message for the first incomplete slot, or null if all are fine. */
export function slotProblem(slots: Slot[]): string | null {
  for (const s of slots) {
    if (!s.days.length) return 'Pick at least one day for each time.';
    if (minutes(s.end) <= minutes(s.start)) return 'Each end time needs to be after its start time.';
  }
  return null;
}

interface Block {
  key: string;
  title: string;
  kind: Kind;
  slot: Slot;
}

function blocks(r: Routine): Block[] {
  const out: Block[] = [];
  (r.courses ?? []).forEach((c, ci) =>
    c.slots.forEach((s, si) =>
      out.push({ key: `course${ci}-${si}`, title: `${c.name} · ${SLOT_LABEL[s.type ?? 'lecture']}`, kind: s.type === 'study' ? 'other' : 'school', slot: s }),
    ),
  );
  (r.sport?.slots ?? []).forEach((s, si) => out.push({ key: `sport-${si}`, title: `${r.sport?.name || 'Practice'} practice`, kind: 'sport', slot: s }));
  (r.study ?? []).forEach((s, si) => out.push({ key: `study-${si}`, title: `Study · ${s.course || 'General'}`, kind: 'other', slot: s }));
  return out;
}

export interface RoutineEvent {
  source_id: string;
  calendar_id: string;
  calendar_name: string;
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  kind: Kind;
}

/** Every occurrence of the routine between `from` and `to`, in the phone's time zone. */
export function expandRoutine(r: Routine | null | undefined, from: Date, to: Date): RoutineEvent[] {
  if (!r) return [];
  const list = blocks(r);
  const out: RoutineEvent[] = [];
  for (const d = startOfDay(from); d <= to; d.setDate(d.getDate() + 1)) {
    for (const b of list) {
      if (!b.slot.days.includes(d.getDay())) continue;
      const start = new Date(d);
      start.setMinutes(minutes(b.slot.start));
      const end = new Date(d);
      end.setMinutes(minutes(b.slot.end));
      if (end <= start) continue;
      out.push({
        source_id: `${ZOLO_CALENDAR_ID}:${b.key}:${start.toISOString()}`,
        calendar_id: ZOLO_CALENDAR_ID,
        calendar_name: 'Zolo schedule',
        title: b.title,
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        all_day: false,
        kind: b.kind,
      });
    }
  }
  return out;
}
