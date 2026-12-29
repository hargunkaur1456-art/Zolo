import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { Body, Button, Card, Chip, ErrorNote, Field, H1, H3, Row, Screen, SectionTitle, Small, TimeStepper } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { askCalendarPermission, listDeviceCalendars, type DeviceCalendar } from '@/lib/calendarSync';
import { BriefingCalls } from '@/components/BriefingCalls';
import { ConnectSection, ShiftLinks } from '@/components/ShiftLinks';
import { registerForPush } from '@/lib/push';
import { callFn, supabase } from '@/lib/supabase';
import { C, KIND_LABEL, KIND_TINT } from '@/lib/theme';
import { TONES } from '@/lib/tone';
import { dayLabel } from '@/lib/format';
import type { Contact, Kind, Profile, Routine } from '@/lib/types';
import { localDay } from '@/lib/week';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COMMUTES = [0, 5, 10, 15, 20, 30, 45, 60];

/** The next two dates that fall on `weekday`, so a every-2-weeks payday can be pinned to the right one. */
function nextTwo(weekday: number): string[] {
  const t = new Date();
  const first = new Date(t.getFullYear(), t.getMonth(), t.getDate() + ((weekday - t.getDay() + 7) % 7));
  return [first, new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7)].map(localDay);
}

/** "" -> null (cleared), a number -> that number, anything else -> undefined (invalid). */
function parseNum(s: string): number | null | undefined {
  const t = s.trim().replace(/^\$/, '');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export default function Settings() {
  const { profile, updateProfile } = useAuth();
  const [p, setP] = useState<Profile | null>(profile);
  const [cals, setCals] = useState<DeviceCalendar[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // Number fields stay as text while typing ("16." is fine); they're checked on save.
  const [nums, setNums] = useState({
    gpa: profile?.target_gpa != null ? String(profile.target_gpa) : '',
    goal: profile?.study_goal_hours != null ? String(profile.study_goal_hours) : '',
    wage: profile?.hourly_wage != null ? String(profile.hourly_wage) : '',
    budget: profile?.weekly_budget != null ? String(profile.weekly_budget) : '',
  });
  const setNum = (patch: Partial<typeof nums>) => {
    setSaved(false);
    setNums((n) => ({ ...n, ...patch }));
  };

  useEffect(() => setP(profile), [profile]);
  useEffect(() => {
    askCalendarPermission()
      .then((ok) => (ok ? listDeviceCalendars() : []))
      .then(setCals)
      .catch(() => setCals([]));
  }, []);

  if (!p) return null;
  const set = (patch: Partial<Profile>) => {
    setSaved(false);
    setP({ ...p, ...patch });
  };

  const setRoutine = (patch: Partial<Routine>) => set({ routine: { ...(p?.routine ?? {}), ...patch } });
  const payday = p?.routine?.payday;
  const setPayday = (patch: Partial<NonNullable<Routine['payday']>>) => {
    const next = { weekday: 5, every: 1 as 1 | 2, ...payday, ...patch };
    if (next.every === 2 && (!next.anchor || patch.weekday !== undefined || patch.every)) next.anchor = nextTwo(next.weekday)[0];
    if (next.every === 1) delete next.anchor;
    setRoutine({ payday: next });
  };

  const setContact = (i: number, patch: Partial<Contact>) =>
    set({ contacts: (p.contacts ?? []).map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  const save = async () => {
    setError(null);
    const phone = (p.phone ?? '').replace(/[\s().-]/g, '');
    if (p.calls_enabled && !/^\+[1-9]\d{7,14}$/.test(phone)) return setError('Add your number with the country code, like +15065550142, or turn calls off.');
    const email = (p.manager_email ?? '').trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("The manager's email doesn't look right.");
    const gpa = parseNum(nums.gpa), goal = parseNum(nums.goal), wage = parseNum(nums.wage), budget = parseNum(nums.budget);
    if (gpa === undefined || (gpa !== null && (gpa < 0 || gpa > 4.3))) return setError('Target GPA should be a number between 0 and 4.3.');
    if (goal === undefined || (goal !== null && (goal < 1 || goal > 60 || !Number.isInteger(goal)))) return setError('Study goal should be whole hours between 1 and 60.');
    if (wage === undefined || (wage !== null && (wage < 0 || wage > 500))) return setError('Hourly wage should be a number like 16.50.');
    if (budget === undefined || (budget !== null && (budget < 0 || budget > 100000))) return setError('Weekly budget should be a number like 250.');
    const assistantName = (p.assistant_name ?? '').trim() || 'Zolo';
    const contacts = (p.contacts ?? [])
      .map((c) => ({ course: c.course.trim(), name: c.name.trim(), email: c.email.trim().toLowerCase() }))
      .filter((c) => c.course || c.name || c.email);
    const badContact = contacts.find((c) => !c.course || (c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)));
    if (badContact) return setError(badContact.course ? `The email for ${badContact.course} doesn't look right.` : 'Each professor needs a course.');
    setBusy('save');
    try {
      const token = await registerForPush().catch(() => null);
      await updateProfile({
        name: p.name,
        wake_time: p.wake_time.slice(0, 5),
        bed_time: p.bed_time.slice(0, 5),
        nudge_level: p.nudge_level,
        work_cap_hours: p.work_cap_hours,
        calls_enabled: p.calls_enabled,
        phone: phone || null,
        manager_name: p.manager_name,
        manager_email: email || null,
        calendar_map: p.calendar_map,
        assistant_name: assistantName,
        tone: p.tone ?? 'friendly',
        target_gpa: gpa,
        study_goal_hours: goal,
        hourly_wage: wage,
        weekly_budget: budget,
        routine: p.routine ?? {},
        full_name: (p.full_name ?? '').trim() || null,
        student_id: (p.student_id ?? '').trim() || null,
        contacts,
        ...(token ? { push_token: token } : {}),
      });
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const testCall = async () => {
    setBusy('call');
    setError(null);
    try {
      await callFn('test-call');
      Alert.alert('Calling you now', 'Pick up to hear what an urgent reminder from Zolo sounds like.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <H1>Settings</H1>
      <ErrorNote message={error} />

      <Button label="Take the onboarding tour" icon="map" kind="secondary" onPress={() => router.push('/onboarding?tour=1')} style={{ marginTop: 16 }} />
      <Small style={{ marginTop: 6 }}>See every setup screen. Nothing you enter in the tour is saved.</Small>

      <SectionTitle>You</SectionTitle>
      <View style={{ gap: 12 }}>
        <Field label="What should Zolo call you?" value={p.name ?? ''} onChangeText={(name) => set({ name })} />
        <Field label="Full name (for emails)" value={p.full_name ?? ''} onChangeText={(full_name) => set({ full_name })} placeholder="Chloe Martin" autoComplete="name" />
        <Field label="Student ID" value={p.student_id ?? ''} onChangeText={(student_id) => set({ student_id })} placeholder="B00123456" autoCapitalize="characters" hint="Added under your name in emails to professors." />
      </View>

      <SectionTitle>Professors</SectionTitle>
      <View style={{ gap: 10 }}>
        <Small>So emails greet your prof by name and go to the right address.</Small>
        {(p.contacts ?? []).map((c, i) => (
          <Card key={i} style={{ gap: 10 }}>
            <Row>
              <View style={{ flex: 1 }}>
                <Field label="Course" value={c.course} onChangeText={(course) => setContact(i, { course })} placeholder="CSCI 2110" autoCapitalize="characters" />
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${c.course || 'this professor'}`} onPress={() => set({ contacts: (p.contacts ?? []).filter((_, j) => j !== i) })} hitSlop={10} style={{ marginTop: 22 }}>
                <Ionicons name="trash-outline" size={22} color={C.red} />
              </Pressable>
            </Row>
            <Field label="Professor" value={c.name} onChangeText={(name) => setContact(i, { name })} placeholder="Dr. Patel" autoCapitalize="words" />
            <Field label="Email" value={c.email} onChangeText={(email) => setContact(i, { email })} placeholder="patel@dal.ca" keyboardType="email-address" autoCapitalize="none" />
          </Card>
        ))}
        <Button
          label="Add a professor"
          kind="secondary"
          icon="add"
          onPress={() => {
            const known = new Set((p.contacts ?? []).map((c) => c.course));
            const next = (p.routine?.courses ?? []).map((c) => c.name).find((n) => n && !known.has(n)) ?? '';
            set({ contacts: [...(p.contacts ?? []), { course: next, name: '', email: '' }] });
          }}
        />
      </View>

      <SectionTitle>Your assistant</SectionTitle>
      <View style={{ gap: 12 }}>
        <Field label="Name" value={p.assistant_name ?? ''} onChangeText={(assistant_name) => set({ assistant_name })} maxLength={20} placeholder="Zolo" />
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          {TONES.map((t) => (
            <Chip key={t.key} label={t.label} selected={(p.tone ?? 'friendly') === t.key} onPress={() => set({ tone: t.key })} />
          ))}
        </Row>
      </View>

      <SectionTitle>Goals</SectionTitle>
      <View style={{ gap: 12 }}>
        <Field label="Target GPA" value={nums.gpa} onChangeText={(gpa) => setNum({ gpa })} keyboardType="decimal-pad" placeholder="3.7" hint="Optional. On a 4.0 or 4.3 scale." />
        <Field label="Study goal (hours a week)" value={nums.goal} onChangeText={(goal) => setNum({ goal })} keyboardType="number-pad" placeholder="8" hint="From Thursday, I’ll check in if you’re under half." />
      </View>

      <SectionTitle>Money</SectionTitle>
      <View style={{ gap: 12 }}>
        <Field label="Hourly wage ($)" value={nums.wage} onChangeText={(wage) => setNum({ wage })} keyboardType="decimal-pad" placeholder="16.50" hint="I’ll estimate each week’s pay from your shifts, before tax." />
        <Field label="Weekly budget ($)" value={nums.budget} onChangeText={(budget) => setNum({ budget })} keyboardType="decimal-pad" placeholder="250" hint="Optional. I’ll warn you if a week’s shifts won’t cover it." />
        <View style={{ gap: 8 }}>
          <H3>Payday</H3>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip label="Not set" selected={!payday} onPress={() => setRoutine({ payday: undefined })} />
            {WEEKDAYS.map((w, n) => (
              <Chip key={w} label={w} selected={payday?.weekday === n} onPress={() => setPayday({ weekday: n })} />
            ))}
          </View>
          {payday && (
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Chip label="Every week" selected={payday.every === 1} onPress={() => setPayday({ every: 1 })} />
                <Chip label="Every 2 weeks" selected={payday.every === 2} onPress={() => setPayday({ every: 2 })} />
              </View>
              {payday.every === 2 && (
                <>
                  <Small>Which one is your next payday?</Small>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {nextTwo(payday.weekday).map((day) => (
                      <Chip key={day} label={dayLabel(`${day}T12:00:00`)} selected={payday.anchor === day} onPress={() => setRoutine({ payday: { ...payday, anchor: day } })} />
                    ))}
                  </View>
                </>
              )}
            </>
          )}
        </View>
      </View>

      <SectionTitle>Getting around</SectionTitle>
      <View style={{ gap: 8 }}>
        <H3>Travel time to class or work</H3>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {COMMUTES.map((m) => (
            <Chip key={m} label={m ? `${m} min` : 'Off'} selected={(p?.routine?.commute_min ?? 0) === m} onPress={() => setRoutine({ commute_min: m || undefined })} />
          ))}
        </View>
        <Small>Home shows when to leave for your next class, shift or practice.</Small>
        <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
          <View style={{ flex: 1 }}>
            <H3>Weather on Home</H3>
            <Small>Uses your location (rounded to about 1 km) to fetch the forecast from Open-Meteo.</Small>
          </View>
          <Switch value={!!p?.routine?.weather} onValueChange={(weather) => setRoutine({ weather })} trackColor={{ true: C.tealBtn, false: '#D5D8DF' }} accessibilityLabel="Weather on Home" />
        </Row>
      </View>

      <SectionTitle>Quiet hours</SectionTitle>
      <View style={{ gap: 10 }}>
        <TimeStepper label="Bedtime" value={p.bed_time.slice(0, 5)} onChange={(bed_time) => set({ bed_time })} />
        <TimeStepper label="Wake up" value={p.wake_time.slice(0, 5)} onChange={(wake_time) => set({ wake_time })} />
      </View>

      <SectionTitle>Check-ins</SectionTitle>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {(['light', 'standard', 'full'] as const).map((k) => (
          <Chip key={k} label={`${k[0].toUpperCase() + k.slice(1)} · ${{ light: 1, standard: 2, full: 4 }[k]}/day`} selected={p.nudge_level === k} onPress={() => set({ nudge_level: k })} />
        ))}
      </Row>

      <SectionTitle>Urgent calls</SectionTitle>
      <Card style={{ gap: 12 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <H3>Let Zolo call me</H3>
            <Small>At most once a day, only for high-stakes things due within 48 hours.</Small>
          </View>
          <Switch value={p.calls_enabled} onValueChange={(calls_enabled) => set({ calls_enabled })} trackColor={{ true: C.tealBtn, false: '#D5D8DF' }} accessibilityLabel="Let Zolo call me" />
        </Row>
        <Field label="Mobile number" value={p.phone ?? ''} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" placeholder="+15065550142" />
        <Button label="Try a test call" kind="secondary" icon="call" loading={busy === 'call'} disabled={!p.calls_enabled || !profile?.phone} onPress={testCall} />
        {!profile?.phone && <Small>Save your number first.</Small>}
      </Card>

      <SectionTitle>Daily briefing call</SectionTitle>
      <BriefingCalls />

      <SectionTitle>Work</SectionTitle>
      <View style={{ gap: 12 }}>
        <Field label="Manager's name" value={p.manager_name ?? ''} onChangeText={(manager_name) => set({ manager_name })} />
        <Field label="Manager's email" value={p.manager_email ?? ''} onChangeText={(manager_email) => set({ manager_email })} keyboardType="email-address" autoCapitalize="none" hint="Zolo only drafts emails to this address." />
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <H3>Weekly hours cap</H3>
            <Row>
              <Button label="−" kind="secondary" style={{ minHeight: 40, paddingHorizontal: 14 }} onPress={() => set({ work_cap_hours: Math.max(4, p.work_cap_hours - 1) })} />
              <H3 style={{ minWidth: 48, textAlign: 'center' }}>{p.work_cap_hours} h</H3>
              <Button label="+" kind="secondary" style={{ minHeight: 40, paddingHorizontal: 14 }} onPress={() => set({ work_cap_hours: Math.min(40, p.work_cap_hours + 1) })} />
            </Row>
          </Row>
        </Card>
      </View>

      <SectionTitle>Connected apps</SectionTitle>
      <View style={{ gap: 18 }}>
        <View style={{ gap: 8 }}>
          <H3>Personal calendars</H3>
          <ConnectSection category="personal" intro="Google Calendar, Outlook or iCloud. I'll sort events into shifts, practices, classes and personal plans by their titles." />
        </View>
        <View style={{ gap: 8 }}>
          <H3>School</H3>
          <ConnectSection category="school" intro="Brightspace, Canvas, Moodle or Blackboard. Due dates go to Deadlines and classes go on your calendar." />
        </View>
        <View style={{ gap: 8 }}>
          <H3>Sports & clubs</H3>
          <ConnectSection category="team" intro="Practices and games, so I can spot clashes with shifts and classes." />
        </View>
        <View style={{ gap: 8 }}>
          <H3>Work shifts</H3>
          <ShiftLinks apps={profile?.routine?.job?.apps?.length ? profile.routine.job.apps : ['Other']} />
        </View>
      </View>

      <SectionTitle>Calendars</SectionTitle>
      <View style={{ gap: 10 }}>
        {cals.map((c) => {
          const kind = p.calendar_map?.[c.id];
          return (
            <Card key={c.id} style={{ gap: 8 }}>
              <Row>
                <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.color }} />
                <H3 style={{ flex: 1 }} numberOfLines={1}>{c.title}</H3>
              </Row>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                {(['work', 'sport', 'school', 'other'] as Kind[]).map((k) => (
                  <Chip key={k} label={KIND_LABEL[k]} tint={KIND_TINT[k]} selected={kind === k} onPress={() => set({ calendar_map: { ...p.calendar_map, [c.id]: k } })} />
                ))}
                <Chip
                  label="Skip"
                  selected={!kind}
                  onPress={() => {
                    const { [c.id]: _drop, ...rest } = p.calendar_map ?? {};
                    set({ calendar_map: rest });
                  }}
                />
              </Row>
            </Card>
          );
        })}
        {!cals.length && <Body style={{ color: C.muted }}>Allow calendar access in your phone's Settings to choose calendars.</Body>}
      </View>

      <Button label={saved ? 'Saved' : 'Save changes'} icon={saved ? 'checkmark' : undefined} loading={busy === 'save'} onPress={save} style={{ marginTop: 24 }} />

      <SectionTitle>Privacy</SectionTitle>
      <View style={{ gap: 10 }}>
        <Button label="What Zolo did (activity log)" kind="secondary" icon="list" onPress={() => router.push('/activity')} />
        <Button label="Sign out" kind="danger" onPress={() => supabase.auth.signOut().then(() => router.replace('/sign-in'))} />
      </View>
    </Screen>
  );
}
