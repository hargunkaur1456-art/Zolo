// The smaller cards on Home: up next, clash alert, today's focus + a free slot, the week strip,
// quick add, money, things waiting on you, and the weather line.
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, TextInput, View } from 'react-native';
import { ProgressBar, Pressy } from '@/components/motion';
import { Body, Card, ErrorNote, H3, IconBadge, Row, Small } from '@/components/ui';
import { askInChat, deadlinePrompt } from '@/lib/askPrompts';
import { dayLabel, sameDay, startOfDay, timeLabel } from '@/lib/format';
import { success } from '@/lib/haptics';
import { inLabel, type Focus, type UpNext } from '@/lib/home';
import { parseQuickAdd } from '@/lib/quickadd';
import { supabase } from '@/lib/supabase';
import { C, F, KIND_LABEL, KIND_TINT } from '@/lib/theme';
import type { Action, Conflict, EventRow } from '@/lib/types';
import { money } from '@/lib/week';
import { loadColor, type DayLoad } from '@/lib/workload';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

function Pill({ label, onPress, solid, icon, busy }: { label: string; onPress: () => void; solid?: boolean; icon?: Icon; busy?: boolean }) {
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={busy}
      scaleTo={0.95}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: solid ? C.tealBtn : C.tealSoft, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 }}
    >
      {busy ? <ActivityIndicator size="small" color={solid ? '#fff' : C.teal} /> : icon ? <Ionicons name={icon} size={15} color={solid ? '#fff' : C.teal} /> : null}
      <Small style={{ color: solid ? '#fff' : C.teal, fontFamily: F.bold }}>{label}</Small>
    </Pressy>
  );
}

const span = (a: string | Date, b: string | Date) => `${timeLabel(new Date(a).toISOString())} – ${timeLabel(new Date(b).toISOString())}`;
const minsUntil = (iso: string | Date, now: Date) => Math.round((new Date(iso).getTime() - now.getTime()) / 60_000);

/** 1 + 11. What's on right now and what's next, with a leave-by time when a travel time is set. */
export function UpNextCard({ info, now }: { info: UpNext; now: Date }) {
  const { current, next, freeFor, leaveBy } = info;
  const lead = current ?? next;
  if (!lead) return null;
  const leaveIn = leaveBy ? minsUntil(leaveBy, now) : null;
  return (
    <Card style={{ marginTop: 14, gap: 10 }} onPress={() => router.navigate('/(tabs)/calendar')}>
      <Row style={{ alignItems: 'flex-start' }}>
        <IconBadge name={current ? 'radio-button-on' : 'arrow-forward-circle'} tint={KIND_TINT[lead.kind]} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          {current ? (
            <>
              <Small style={{ color: C.teal, fontFamily: F.bold }}>Now · until {timeLabel(current.ends_at)}</Small>
              <H3 numberOfLines={1}>{current.title}</H3>
              {next && (
                <Small numberOfLines={1}>
                  Next: {next.title} at {timeLabel(next.starts_at)}
                </Small>
              )}
            </>
          ) : (
            <>
              <Small style={{ color: C.teal, fontFamily: F.bold }}>{freeFor !== null ? `Free for ${inLabel(freeFor).replace('in ', '')}` : 'Up next'}</Small>
              <H3 numberOfLines={1}>Then {next!.title}</H3>
              <Small>
                {KIND_LABEL[next!.kind]} · {span(next!.starts_at, next!.ends_at)}
              </Small>
            </>
          )}
        </View>
      </Row>
      {leaveBy && next && leaveIn !== null && (
        <Row style={{ backgroundColor: leaveIn <= 10 ? C.amber[0] : C.paper, borderRadius: 12, padding: 10, gap: 8 }}>
          <Ionicons name="walk" size={18} color={leaveIn <= 10 ? C.amber[1] : C.teal} />
          <Small style={{ flex: 1, color: C.ink, fontFamily: F.semi }}>
            {leaveIn <= 0 ? `Time to head out for ${next.title}` : `Leave by ${timeLabel(leaveBy.toISOString())} for ${next.title} (${inLabel(leaveIn)})`}
          </Small>
        </Row>
      )}
    </Card>
  );
}

/** 2. A clash in the next 7 days, one tap from sorting it out. */
export function ClashAlert({ conflicts, now }: { conflicts: (Conflict & { a?: EventRow; b?: EventRow })[]; now: Date }) {
  const soon = conflicts.filter((c) => c.a && c.b && minsUntil(c.overlap_start, now) < 7 * 24 * 60);
  if (!soon.length) return null;
  const c = soon[0];
  const a = c.a!, b = c.b!;
  const prompt = `My ${a.title} (${dayLabel(a.starts_at)}, ${span(a.starts_at, a.ends_at)}) clashes with ${b.title} (${span(b.starts_at, b.ends_at)}). Help me sort it out, and draft a shift swap message for my team if one of them is a shift.`;
  return (
    <Card tint={C.pink[0]} style={{ marginTop: 14, gap: 10 }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <IconBadge name="git-compare" tint={['#fff', C.pink[1]]} size={36} />
        <View style={{ flex: 1 }}>
          <H3 numberOfLines={2}>
            {a.title} overlaps {b.title}
          </H3>
          <Small>
            {dayLabel(c.overlap_start)}, {span(c.overlap_start, c.overlap_end)}
            {soon.length > 1 ? ` · ${soon.length - 1} more this week` : ''}
          </Small>
        </View>
      </Row>
      <Row style={{ gap: 8 }}>
        <Pill label="Sort it out" icon="sparkles" solid onPress={() => askInChat(prompt)} />
        {soon.length > 1 && <Pill label="See all" onPress={() => router.navigate('/(tabs)/calendar')} />}
      </Row>
    </Card>
  );
}

/** 3 + 4. Today's focus pick with the why, and the next free slot to start it. */
export function FocusCard({ focus, slot, userId, onAdded, now }: { focus: Focus | null; slot: { start: Date; end: Date } | null; userId?: string; onAdded: () => void; now: Date }) {
  const [hidden, setHidden] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!focus) return null;
  const dl = focus.deadline;
  const slotKey = slot ? `${dl.id}:${slot.start.toISOString()}` : null;
  const end = slot ? new Date(Math.min(slot.end.getTime(), slot.start.getTime() + 90 * 60_000)) : null;

  const block = async () => {
    if (!slot || !end || !userId) return;
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.from('events').upsert(
      {
        user_id: userId,
        source_id: `plan:${dl.id}:${slot.start.toISOString()}`,
        calendar_id: 'plan',
        calendar_name: 'Study plan',
        title: `Study · ${dl.course ? `${dl.course} ` : ''}${dl.title}`,
        starts_at: slot.start.toISOString(),
        ends_at: end.toISOString(),
        all_day: false,
        kind: 'other',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,source_id' },
    );
    setBusy(false);
    if (e) return setError(e.message);
    success();
    onAdded();
  };

  return (
    <Card style={{ gap: 12 }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <IconBadge name="flag" tint={C.lav} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <Small style={{ color: C.lav[1], fontFamily: F.bold }}>Today&apos;s focus</Small>
          <H3 numberOfLines={2}>{dl.title}</H3>
          <Small>
            {dl.course ? `${dl.course} · ` : ''}
            {focus.reasons.join(', ')}
          </Small>
        </View>
      </Row>
      {slot && end && hidden !== slotKey ? (
        <View style={{ backgroundColor: C.paper, borderRadius: 14, padding: 12, gap: 10 }}>
          <Row style={{ gap: 8, alignItems: 'flex-start' }}>
            <Ionicons name="time-outline" size={18} color={C.teal} style={{ marginTop: 2 }} />
            <Body style={{ flex: 1 }}>
              You&apos;re free {sameDay(slot.start, now) ? '' : 'tomorrow '}
              {span(slot.start, slot.end)}. Start it then?
            </Body>
          </Row>
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            <Pill label={`Block ${span(slot.start, end)}`} icon="calendar" solid busy={busy} onPress={block} />
            <Pill label="Not now" onPress={() => setHidden(slotKey)} />
          </Row>
        </View>
      ) : (
        <Row style={{ gap: 8 }}>
          <Pill label="Plan it with Zolo" icon="sparkles" onPress={() => askInChat(deadlinePrompt(dl))} />
        </Row>
      )}
      <ErrorNote message={error} />
    </Card>
  );
}

const LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const shortDay = (d: Date) => dayLabel(d.toISOString()).split(',')[0];

/** 5. The next 7 days, coloured by how heavy each one is, with a crunch warning. */
export function WeekStrip({ loads, crunch }: { loads: DayLoad[]; crunch: { from: Date; to: Date; deadlines: number; busyHours: number } | null }) {
  return (
    <Card style={{ gap: 12, marginBottom: 10 }} onPress={() => router.navigate('/(tabs)/deadlines')}>
      <Row style={{ justifyContent: 'space-between' }}>
        {loads.map((l, n) => (
          <View key={n} style={{ alignItems: 'center', gap: 4 }}>
            <Small style={{ fontSize: 11, color: n === 0 ? C.teal : C.dim, fontFamily: n === 0 ? F.bold : F.medium }}>{LETTER[l.date.getDay()]}</Small>
            <View
              style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: loadColor(l.score), alignItems: 'center', justifyContent: 'center', borderWidth: n === 0 ? 2 : 0, borderColor: C.teal }}
            >
              {l.due.length ? <Small style={{ fontFamily: F.bold, color: C.ink, fontSize: 13 }}>{l.due.length}</Small> : null}
            </View>
          </View>
        ))}
      </Row>
      {crunch ? (
        <Row style={{ gap: 8, alignItems: 'flex-start' }}>
          <Ionicons name="warning" size={16} color={C.amber[1]} style={{ marginTop: 2 }} />
          <Small style={{ flex: 1, color: C.ink }}>
            {shortDay(crunch.from)}–{shortDay(crunch.to)} is heavy: {crunch.deadlines} due
            {crunch.busyHours ? ` and ${crunch.busyHours} h of shifts or practice` : ''}. Get ahead before then.
          </Small>
        </Row>
      ) : (
        <Small>Numbers are deadlines due. Warmer colours mean a busier day.</Small>
      )}
    </Card>
  );
}

/** 8. Type a line, get a deadline or a reminder. */
export function QuickAdd({ userId, onAdded }: { userId?: string; onAdded: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ table: 'deadlines' | 'reminders'; id: string; label: string } | null>(null);

  const add = async () => {
    setError(null);
    setDone(null);
    const r = parseQuickAdd(text);
    if ('error' in r) return setError(r.error);
    if (!userId) return;
    setBusy(true);
    const iso = r.due.toISOString();
    const exam = /exam|midterm|final/i.test(r.title);
    const res =
      r.kind === 'reminder'
        ? await supabase.from('reminders').insert({ user_id: userId, text: r.title, due_at: iso }).select('id').single()
        : await supabase
            .from('deadlines')
            .insert({ user_id: userId, title: r.title, course: r.course, due_at: iso, kind: exam ? 'exam' : /quiz/i.test(r.title) ? 'quiz' : 'assignment', stakes: exam ? 'high' : 'normal' })
            .select('id')
            .single();
    setBusy(false);
    if (res.error) return setError(res.error.message);
    success();
    setText('');
    setDone({
      table: r.kind === 'reminder' ? 'reminders' : 'deadlines',
      id: res.data.id,
      label: `${r.kind === 'reminder' ? 'reminder' : 'deadline'} “${r.title}”${r.course ? ` (${r.course})` : ''} · ${dayLabel(iso)}, ${timeLabel(iso)}`,
    });
    onAdded();
  };

  const undo = async () => {
    if (!done) return;
    const { error: e } = await supabase.from(done.table).delete().eq('id', done.id);
    if (e) return setError(e.message);
    setDone(null);
    onAdded();
  };

  return (
    <View style={{ marginTop: 14, gap: 8 }}>
      <Row style={{ borderWidth: 1, borderColor: C.line, borderRadius: 18, paddingLeft: 14, paddingRight: 6, paddingVertical: 4, backgroundColor: '#fff', gap: 8 }}>
        <Ionicons name="add-circle" size={20} color={C.teal} />
        <TextInput
          value={text}
          onChangeText={(t) => {
            setText(t);
            setError(null);
          }}
          placeholder="Lab report Fri 5pm, or remind me to…"
          placeholderTextColor={C.dim}
          returnKeyType="done"
          onSubmitEditing={add}
          accessibilityLabel="Quick add a deadline or reminder"
          style={{ flex: 1, fontFamily: F.medium, fontSize: 15, color: C.ink, paddingVertical: 10 }}
        />
        {text.trim() ? <Pill label="Add" solid busy={busy} onPress={add} /> : null}
      </Row>
      <ErrorNote message={error} />
      {done && (
        <Row style={{ backgroundColor: C.mint[0], borderRadius: 12, padding: 10, gap: 8 }}>
          <Ionicons name="checkmark-circle" size={18} color={C.teal} />
          <Small style={{ flex: 1, color: C.ink }} numberOfLines={2}>
            Added {done.label}
          </Small>
          <Pressy onPress={undo} haptic={false} accessibilityRole="button" accessibilityLabel="Undo" hitSlop={8}>
            <Small style={{ color: C.teal, fontFamily: F.bold }}>Undo</Small>
          </Pressy>
        </Row>
      )}
    </View>
  );
}

/** 9. Next payday, and this week's earnings so far against the budget. */
export function MoneyCard({ payday, payEstimate, earned, budget, now }: { payday: Date | null; payEstimate: number | null; earned: number | null; budget: number | null; now: Date }) {
  if (!payday && (budget === null || earned === null)) return null;
  const days = payday ? Math.round((payday.getTime() - startOfDay(now).getTime()) / 86_400_000) : null;
  return (
    <Card style={{ marginTop: 10, gap: 12 }}>
      {payday && (
        <Row>
          <IconBadge name="calendar" tint={C.mint} size={34} />
          <View style={{ flex: 1 }}>
            <Small>Next payday</Small>
            <H3>
              {days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : dayLabel(payday.toISOString())}
              {payEstimate ? ` · ≈ ${money(payEstimate)}` : ''}
            </H3>
          </View>
          {days !== null && days > 1 && <Small style={{ fontFamily: F.bold, color: C.teal }}>in {days} days</Small>}
        </Row>
      )}
      {budget !== null && earned !== null && (
        <View style={{ gap: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Small>Earned so far this week</Small>
            <Small style={{ fontFamily: F.bold, color: C.ink }}>
              {money(earned)} of {money(budget)}
            </Small>
          </Row>
          <ProgressBar value={budget ? earned / budget : 0} color={earned >= budget ? C.tealBtn : C.amber[1]} />
        </View>
      )}
    </Card>
  );
}

/** 10. Drafts and swap messages waiting on you. */
export function WaitingOnYou({ actions, me }: { actions: Action[]; me: string }) {
  if (!actions.length) return null;
  return (
    <Card tint={C.amber[0]} style={{ marginTop: 14, gap: 10 }} onPress={() => router.navigate('/(tabs)/zolo')}>
      <Row>
        <IconBadge name="mail-unread" tint={['#fff', C.amber[1]]} size={36} />
        <View style={{ flex: 1 }}>
          <H3>Waiting on you</H3>
          <Small>{me} drafts, you send. Tap to review.</Small>
        </View>
        <Ionicons name="chevron-forward" size={20} color={C.ink} />
      </Row>
      {actions.slice(0, 3).map((a) => (
        <Row key={a.id} style={{ backgroundColor: '#fff', borderRadius: 12, padding: 10, gap: 8 }}>
          <Body numberOfLines={1} style={{ flex: 1 }}>
            {a.payload.subject || `To ${a.payload.to}`}
          </Body>
          <Small style={{ fontFamily: F.bold, color: a.status === 'approved' ? C.teal : C.amber[1] }}>{a.status === 'approved' ? 'Not sent yet' : 'Draft ready'}</Small>
        </Row>
      ))}
    </Card>
  );
}

// Open-Meteo (WMO) weather codes, grouped.
function describeWeather(code: number): { label: string; icon: Icon } {
  if (code === 0) return { label: 'Clear', icon: 'sunny' };
  if (code <= 3) return { label: code === 3 ? 'Cloudy' : 'Partly cloudy', icon: 'partly-sunny' };
  if (code <= 48) return { label: 'Foggy', icon: 'cloud' };
  if (code <= 57) return { label: 'Drizzle', icon: 'rainy' };
  if (code <= 67 || (code >= 80 && code <= 82)) return { label: 'Rain', icon: 'rainy' };
  if (code <= 77 || code === 85 || code === 86) return { label: 'Snow', icon: 'snow' };
  return { label: 'Thunderstorms', icon: 'thunderstorm' };
}

/** 12. A one-line forecast, opt-in from Settings. */
export function WeatherLine() {
  const [w, setW] = useState<{ temp: number; rain: number; label: string; icon: Icon } | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [asks, setAsks] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const perm = asks ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
      if (cancelled) return;
      setNeedsPermission(!perm.granted);
      if (!perm.granted) return;
      const pos = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }));
      const lat = pos.coords.latitude.toFixed(2), lon = pos.coords.longitude.toFixed(2); // about 1 km
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&hourly=precipitation_probability&forecast_hours=12&timezone=auto`,
      );
      if (!res.ok) return;
      const j = await res.json();
      const rain = Math.max(0, ...((j.hourly?.precipitation_probability ?? []) as number[]));
      if (!cancelled) setW({ temp: Math.round(j.current.temperature_2m), rain, ...describeWeather(j.current.weather_code) });
    })().catch(() => null); // weather is a nice-to-have; stay quiet if it fails
    return () => {
      cancelled = true;
    };
  }, [asks]);

  if (needsPermission)
    return (
      <Pressy haptic={false} onPress={() => setAsks((t) => t + 1)} accessibilityRole="button" style={{ marginTop: 10, alignSelf: 'flex-start' }}>
        <Small style={{ color: C.teal, fontFamily: F.bold }}>Allow location to see the weather →</Small>
      </Pressy>
    );
  if (!w) return null;
  const tip = w.rain >= 50 ? ` · ${w.rain}% chance of rain, take an umbrella` : w.temp <= -5 ? ' · Bundle up' : '';
  return (
    <Row style={{ gap: 6, marginTop: 10 }}>
      <Ionicons name={w.icon} size={16} color={C.teal} />
      <Small style={{ color: C.ink, fontFamily: F.semi, flex: 1 }}>
        {w.temp}° · {w.label}
        {tip}
      </Small>
    </Row>
  );
}
