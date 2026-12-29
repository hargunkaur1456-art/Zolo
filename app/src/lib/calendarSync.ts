// Reads the phone's calendars (where ShiftPal and team calendars already live)
// and mirrors the next 30 days into Supabase. Uses the legacy API, which also
// works in Expo Go.
import * as Calendar from 'expo-calendar/legacy';
import { Platform } from 'react-native';
import { DAY } from './format';
import { expandRoutine, ZOLO_CALENDAR_ID } from './routine';
import { supabase } from './supabase';
import type { Kind, Routine } from './types';

export interface DeviceCalendar {
  id: string;
  title: string;
  color: string;
  source: string;
}

export async function askCalendarPermission(): Promise<boolean> {
  const { status } = await Calendar.requestCalendarPermissionsAsync();
  return status === 'granted';
}

export async function listDeviceCalendars(): Promise<DeviceCalendar[]> {
  const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  return cals.map((c) => ({ id: c.id, title: c.title, color: c.color, source: c.source?.name ?? '' }));
}

/** Guesses a calendar's kind from its name, so onboarding starts with sensible picks. */
export function guessKind(title: string): Kind {
  const t = title.toLowerCase();
  if (/shift|work|shiftpal|job|store|foods/.test(t)) return 'work';
  if (/swim|team|practice|meet|sport|athlet|club/.test(t)) return 'sport';
  if (/class|course|school|uni|college|lecture|lab|brightspace/.test(t)) return 'school';
  return 'other';
}

/** Reads the phone's calendars, so a revoked permission or the web doesn't wipe their events. */
async function readDevice(ids: string[], map: Record<string, Kind>, from: Date, to: Date) {
  if (!ids.length || Platform.OS === 'web') return null; // phone calendars only exist on iOS/Android
  const { status } = await Calendar.getCalendarPermissionsAsync();
  if (status !== 'granted') return null;
  const [cals, events] = await Promise.all([
    Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT),
    Calendar.getEventsAsync(ids, from, to),
  ]);
  const names = new Map(cals.map((c) => [c.id, c.title]));
  return events.map((e) => {
    const start = new Date(e.startDate);
    return {
      source_id: `${e.id}:${start.toISOString()}`,
      calendar_id: e.calendarId,
      calendar_name: names.get(e.calendarId) ?? null,
      title: e.title || 'Busy',
      starts_at: start.toISOString(),
      ends_at: new Date(e.endDate).toISOString(),
      all_day: !!e.allDay,
      kind: map[e.calendarId] ?? 'other',
    };
  });
}

/** Mirrors the next 30 days of the phone's calendars and the onboarding routine into Supabase. Returns how many events were read. */
export async function syncCalendars(userId: string, map: Record<string, Kind>, routine?: Routine | null): Promise<number> {
  const from = new Date(Date.now() - DAY);
  const to = new Date(Date.now() + 30 * DAY);
  const device = await readDevice(Object.keys(map), map, from, to);
  const now = new Date().toISOString();
  const rows = [...(device ?? []), ...expandRoutine(routine, from, to)].map((r) => ({ ...r, user_id: userId, updated_at: now }));

  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from('events').upsert(rows.slice(i, i + 200), { onConflict: 'user_id,source_id' });
    if (error) throw new Error(error.message);
  }

  // Remove events that were deleted or moved on the phone, or dropped from the routine.
  // If the phone's calendars couldn't be read, leave their events alone. Shifts from
  // shift-app links ('feed:…') are kept in sync by the backend, so never touch them here.
  const keep = new Set(rows.map((r) => r.source_id));
  const { data: existing } = await supabase
    .from('events')
    .select('id, source_id, calendar_id')
    .gte('starts_at', from.toISOString())
    .lte('starts_at', to.toISOString());
  const stale = (existing ?? [])
    .filter((e) => !keep.has(e.source_id) && !e.calendar_id.startsWith('feed:') && e.calendar_id !== 'plan' && (device !== null || e.calendar_id === ZOLO_CALENDAR_ID))
    .map((e) => e.id);
  if (stale.length) await supabase.from('events').delete().in('id', stale);

  return rows.length;
}
