import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useAuth } from './auth';
import { syncCalendars } from './calendarSync';
import { DAY } from './format';
import { callFn, supabase } from './supabase';
import type { Action, Activity, Conflict, Deadline, EventRow, Reminder, StudyLog } from './types';
import { localDay, mondayOf } from './week';

export interface ZoloData {
  events: EventRow[];
  conflicts: (Conflict & { a?: EventRow; b?: EventRow })[];
  actions: Action[];
  deadlines: Deadline[];
  activity: Activity[];
  reminders: Reminder[];
  studyLog: StudyLog[];
}

const empty: ZoloData = { events: [], conflicts: [], actions: [], deadlines: [], activity: [], reminders: [], studyLog: [] };

/** Ticks off study time (a planned block, or extra time). The key stops a block counting twice. */
export async function logStudy(userId: string, minutes: number, course: string | null, key: string | null, on = new Date()): Promise<void> {
  const { error } = await supabase
    .from('study_log')
    .insert({ user_id: userId, minutes, course, source_key: key, studied_on: localDay(on) });
  if (error && error.code !== '23505') throw new Error(error.message); // 23505: already ticked off
}

export async function unlogStudy(id: string): Promise<void> {
  const { error } = await supabase.from('study_log').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function setReminderStatus(id: string, status: 'done' | 'dismissed'): Promise<void> {
  const { error } = await supabase.from('reminders').update({ status, done_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message);
}

/** Loads everything the tabs show. `refresh(true)` also re-reads the phone's calendars and re-scans. */
export function useZoloData() {
  const { session, profile } = useAuth();
  const [data, setData] = useState<ZoloData>(empty);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    const from = new Date(Math.min(Date.now() - DAY, mondayOf(new Date()).getTime())).toISOString(); // from Monday, for the week's pay
    const to = new Date(Date.now() + 21 * DAY).toISOString();
    const [ev, cf, ac, dl, act, rem, study] = await Promise.all([
      supabase.from('events').select('*').gte('ends_at', from).lte('starts_at', to).order('starts_at'),
      supabase.from('conflicts').select('*').eq('status', 'open').gte('overlap_end', new Date().toISOString()).order('overlap_start'),
      supabase.from('actions').select('*').in('status', ['pending', 'approved']).order('created_at', { ascending: false }),
      supabase.from('deadlines').select('*').order('due_at'),
      supabase.from('activity').select('*').order('created_at', { ascending: false }).limit(40),
      supabase.from('reminders').select('id, text, due_at, status').eq('status', 'open').order('due_at').limit(50),
      supabase.from('study_log').select('id, course, minutes, studied_on, source_key').gte('studied_on', localDay(new Date(Math.min(mondayOf(new Date()).getTime(), Date.now() - 60 * DAY)))), // 60 days for the streak
    ]);
    // Reminders and the study log are extras: if they fail to load, show the rest anyway.
    const err = ev.error ?? cf.error ?? ac.error ?? dl.error ?? act.error;
    if (err) throw new Error(err.message);
    const events = (ev.data ?? []) as EventRow[];
    const byId = new Map(events.map((e) => [e.id, e]));
    setData({
      events,
      conflicts: ((cf.data ?? []) as Conflict[]).map((c) => ({ ...c, a: byId.get(c.event_a), b: byId.get(c.event_b) })),
      actions: (ac.data ?? []) as Action[],
      deadlines: (dl.data ?? []) as Deadline[],
      activity: (act.data ?? []) as Activity[],
      reminders: (rem.error ? [] : rem.data ?? []) as Reminder[],
      studyLog: (study.error ? [] : study.data ?? []) as StudyLog[],
    });
  }, [session]);

  const refresh = useCallback(
    async (sync = false) => {
      setError(null);
      try {
        if (sync && session && profile) {
          setRefreshing(true);
          await syncCalendars(session.user.id, profile.calendar_map ?? {}, profile.routine);
          await callFn('scan').catch(() => null); // a failed scan shouldn't hide the schedule
        }
        await load();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [load, session, profile],
  );

  useFocusEffect(
    useCallback(() => {
      refresh(false);
    }, [refresh]),
  );

  return { ...data, loading, refreshing, error, refresh };
}
