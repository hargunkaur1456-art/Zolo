// Onboarding: one question per screen, a progress bar, and Zolo reacting.
// Screens that don't apply (no job, no sport, schedule uploaded instead of typed in) are skipped.
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Mascot } from '@/components/Mascot';
import { ProgressBar, useCelebrate } from '@/components/motion';
import { ShiftLinks } from '@/components/ShiftLinks';
import { Body, Button, Card, Chip, ErrorNote, Field, H1, H3, IconBadge, Row, Screen, Select, Small, TimeStepper, type IconName } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { askCalendarPermission, guessKind, listDeviceCalendars, syncCalendars, type DeviceCalendar } from '@/lib/calendarSync';
import { uploadSchedule } from '@/lib/pdf';
import { registerForPush } from '@/lib/push';
import { hourAfter, newSlot, SLOT_LABEL, slotProblem, timeOptionsWith, WEEKDAYS } from '@/lib/routine';
import { callFn } from '@/lib/supabase';
import { C, F, KIND_LABEL, KIND_TINT } from '@/lib/theme';
import { TONES } from '@/lib/tone';
import type { Kind, Routine, ScheduleSource, Slot, SlotType, Tone } from '@/lib/types';

const LIFE = [
  { key: 'work', label: 'Part-time job', icon: 'briefcase' },
  { key: 'sport', label: 'Sport or club activities', icon: 'water' },
  { key: 'school', label: 'Full course load', icon: 'school' },
  { key: 'placement', label: 'Placement or co-op', icon: 'medkit' },
  { key: 'scholarship', label: 'GPA goal or scholarship', icon: 'ribbon' },
  { key: 'commute', label: 'Long commute', icon: 'bus' },
] as const;

const COURSE_COUNTS = [2, 3, 4, 5, 6];

const SOURCES: { key: ScheduleSource; icon: IconName; title: string; sub: string }[] = [
  { key: 'upload', icon: 'cloud-upload', title: 'Upload your class schedule', sub: 'A screenshot, photo or PDF of your timetable' },
  { key: 'google', icon: 'logo-google', title: 'Google Calendar', sub: 'Connect the calendar you already use' },
  { key: 'apple', icon: 'logo-apple', title: 'Apple Calendar', sub: 'Connect the calendar you already use' },
  { key: 'create', icon: 'create', title: 'Create your calendar', sub: 'Type in your courses and class times' },
];

// Apps students' employers commonly post shifts in. Each gives employees a calendar link Zolo can read.
const SHIFT_APPS = ['7shifts', 'When I Work', 'Deputy', 'Sling', 'Connecteam', 'UKG / Kronos', 'Other'];

const SLOT_TYPES = (Object.keys(SLOT_LABEL) as SlotType[]).map((k) => ({ value: k, label: SLOT_LABEL[k] }));

const STEPS = [
  'welcome', 'name', 'assistant', 'life', 'courseCount', 'source', 'upload', 'courseNames', 'courseTimes',
  'job', 'calendars', 'manager', 'practice', 'study', 'rhythm', 'checkins', 'calls', 'building', 'ready',
] as const;
type Step = (typeof STEPS)[number];

function sleepMinutes(bed: string, wake: string) {
  const [bh, bm] = bed.split(':').map(Number);
  const [wh, wm] = wake.split(':').map(Number);
  return (((wh * 60 + wm) - (bh * 60 + bm)) % 1440 + 1440) % 1440;
}

export default function Onboarding() {
  const { session, profile, updateProfile } = useAuth();
  const saved: Routine = profile?.routine ?? {};
  // Dev only: /onboarding?step=job opens that screen directly (for screenshots). Building is shown without running.
  const { step: stepParam, tour: tourParam } = useLocalSearchParams<{ step?: string; tour?: string }>();
  // Tour mode (/onboarding?tour=1, from Settings): walk through every screen, but save nothing.
  const tour = tourParam === '1';
  const preview = __DEV__ && (STEPS as readonly string[]).includes(stepParam ?? '') ? (stepParam as Step) : null;
  const [step, setStep] = useState<Step>(preview ?? 'welcome');
  const [shownPreview, setShownPreview] = useState(preview);
  if (preview !== shownPreview) {
    setShownPreview(preview);
    if (preview) setStep(preview);
  }
  const [name, setName] = useState(profile?.name ?? '');
  const [life, setLife] = useState<string[]>(profile?.life ?? []);
  const [wake, setWake] = useState(profile?.wake_time?.slice(0, 5) ?? '07:00');
  const [bed, setBed] = useState(profile?.bed_time?.slice(0, 5) ?? '23:00');
  const [nudge, setNudge] = useState<'light' | 'standard' | 'full'>(profile?.nudge_level ?? 'standard');
  const [cap, setCap] = useState(profile?.work_cap_hours ?? 16);
  const [calls, setCalls] = useState(profile?.calls_enabled ?? true);
  const [phone, setPhone] = useState(preview ? '+15065550142' : profile?.phone ?? '+1'); // previews never show a real number
  const [cals, setCals] = useState<DeviceCalendar[] | null>(null);
  const [map, setMap] = useState<Record<string, Kind | 'skip'>>({});
  const [managerName, setManagerName] = useState(profile?.manager_name ?? '');
  const [managerEmail, setManagerEmail] = useState(profile?.manager_email ?? '');

  // The week: courses, job, practices and study time.
  const [courseCount, setCourseCount] = useState<number | null>(saved.course_count ?? null);
  const [source, setSource] = useState<ScheduleSource | null>(saved.schedule_source ?? null);
  const [uploaded, setUploaded] = useState<string | null>(saved.schedule_file ?? null);
  const [courseNames, setCourseNames] = useState<string[]>(saved.courses?.map((c) => c.name) ?? []);
  const [courseSlots, setCourseSlots] = useState<Slot[][]>(saved.courses?.map((c) => c.slots) ?? []);
  const [courseIdx, setCourseIdx] = useState(0);
  const [jobTitle, setJobTitle] = useState(saved.job?.title ?? '');
  const [jobApps, setJobApps] = useState<string[]>(saved.job?.apps ?? []);
  const [sportName, setSportName] = useState(saved.sport?.name ?? '');
  const [sportSlots, setSportSlots] = useState<Slot[]>(saved.sport?.slots ?? [newSlot({ start: '17:00', end: '19:00' })]);
  const [studySlots, setStudySlots] = useState<Slot[]>(saved.study ?? []);
  const [assistantName, setAssistantName] = useState(profile?.assistant_name ?? 'Zolo');
  const [tone, setTone] = useState<Tone>(profile?.tone ?? 'friendly');
  const [gpa, setGpa] = useState(profile?.target_gpa != null ? String(profile.target_gpa) : '');
  const [goalHours, setGoalHours] = useState<number | null>(profile?.study_goal_hours ?? null);
  const [wage, setWage] = useState(profile?.hourly_wage != null ? String(profile.hourly_wage) : '');

  const [status, setStatus] = useState('');
  const [found, setFound] = useState<number | null>(preview === 'ready' ? 36 : null); // sample count in previews
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reduce = useReducedMotion();
  const celebrate = useCelebrate();

  const first = name.trim().split(' ')[0];
  const courses = courseNames.map((n) => n.trim()).filter(Boolean);

  const visible = (s: Step) => {
    switch (s) {
      case 'upload':
        return source === 'upload';
      case 'courseNames':
      case 'courseTimes':
        return source === 'create';
      case 'job':
      case 'manager':
        return life.includes('work');
      case 'calendars':
        return source === 'google' || source === 'apple';
      case 'practice':
        return life.includes('sport');
      case 'study':
        return life.includes('scholarship');
      default:
        return true;
    }
  };
  const shown = STEPS.filter(visible);
  const progress = Math.max(0, shown.indexOf(step)) / (shown.length - 1);

  const go = (dir: 1 | -1) => {
    setError(null);
    if (step === 'courseTimes') {
      const n = courseIdx + dir;
      if (n >= 0 && n < courseNames.length) return setCourseIdx(n);
    }
    let i = STEPS.indexOf(step) + dir;
    while (i > 0 && i < STEPS.length - 1 && !visible(STEPS[i])) i += dir;
    if (i < 0) return;
    if (STEPS[i] === 'courseTimes') setCourseIdx(dir === 1 ? 0 : Math.max(0, courseNames.length - 1));
    setStep(STEPS[i]);
  };
  const next = () => go(1);
  const back = () => go(-1);

  /** The routine as entered so far. */
  const routine = (patch: Partial<Routine> = {}): Routine => ({
    course_count: courseCount ?? undefined,
    schedule_source: source ?? undefined,
    schedule_file: uploaded ?? undefined,
    courses: source === 'create' ? courseNames.map((n, i) => ({ name: n.trim(), slots: courseSlots[i] ?? [] })) : undefined,
    job: life.includes('work') && jobTitle.trim() ? { title: jobTitle.trim(), apps: jobApps } : undefined,
    sport: life.includes('sport') && sportName.trim() ? { name: sportName.trim(), slots: sportSlots } : undefined,
    study: life.includes('scholarship') ? studySlots : undefined,
    ...patch,
  });

  const save = async (patch: Parameters<typeof updateProfile>[0]) => {
    if (tour) return next(); // the tour never changes the account
    setBusy(true);
    try {
      await updateProfile(patch);
      next();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const saveRoutine = (patch: Partial<Routine> = {}) => save({ routine: routine(patch) });

  const pickCount = (n: number) => {
    setCourseCount(n);
    setCourseNames((cur) => Array.from({ length: n }, (_, i) => cur[i] ?? ''));
    setCourseSlots((cur) => Array.from({ length: n }, (_, i) => cur[i] ?? [newSlot({ type: 'lecture' })]));
  };

  const loadCalendars = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!(await askCalendarPermission())) throw new Error('Zolo needs calendar access to spot clashes. You can turn it on in Settings.');
      const list = await listDeviceCalendars();
      setCals(list);
      setMap((m) => Object.fromEntries(list.map((c) => [c.id, m[c.id] ?? guessKind(c.title)])));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const slept = sleepMinutes(bed, wake);

  // Final step: read calendars and the routine, find clashes, then show what Zolo found.
  useEffect(() => {
    if (step !== 'building' || !session || preview) return;
    let live = true;
    if (tour) {
      // Show the "getting to know your week" moment, then finish without syncing or saving.
      const t = setTimeout(() => {
        if (!live) return;
        setFound(null);
        setStep('ready');
      }, 2200);
      return () => {
        live = false;
        clearTimeout(t);
      };
    }
    (async () => {
      try {
        const calendarMap = Object.fromEntries(Object.entries(map).filter(([, k]) => k !== 'skip')) as Record<string, Kind>;
        const r = routine();
        setStatus('Reading your week…');
        const n = await syncCalendars(session.user.id, calendarMap, r);
        setStatus(`Looking through ${n} events for clashes…`);
        await updateProfile({ calendar_map: calendarMap, routine: r, onboarded: true, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        await callFn('scan').catch(() => null);
        if (live) {
          setFound(n);
          setStep('ready');
          celebrate({ x: 200, y: 260 }); // onboarding done: a real milestone
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, attempt]);

  return (
    <Screen pastel>
      {tour && (
        <Row style={{ backgroundColor: C.amber[0], borderRadius: 14, padding: 12, marginBottom: 14, gap: 10 }}>
          <Ionicons name="eye" size={18} color={C.amber[1]} />
          <Small style={{ flex: 1, color: C.ink }}>Tour mode: nothing you enter here is saved.</Small>
          <Pressable accessibilityRole="button" onPress={() => router.replace('/(tabs)/settings')} hitSlop={8}>
            <Small style={{ color: C.teal, fontFamily: F.bold }}>Exit</Small>
          </Pressable>
        </Row>
      )}
      {step !== 'welcome' && step !== 'ready' && step !== 'building' && (
        <Row style={{ marginBottom: 18 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} hitSlop={12}>
            <Ionicons name="chevron-back" size={26} color={C.ink} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <ProgressBar value={progress} height={10} />
          </View>
        </Row>
      )}

      {/* Each step slides in. */}
      <Animated.View key={`${step}-${courseIdx}`} entering={reduce ? undefined : FadeIn.duration(220)}>

      {step === 'welcome' && (
        <View style={{ paddingTop: 40, gap: 18 }}>
          <View style={{ alignItems: 'center' }}>
            <Mascot size={230} say="Hi! I’m Zolo. I’ll help you juggle class, work and everything else." bubble="below" bounceKey="hello" />
          </View>
          <H1 style={{ textAlign: 'center', fontSize: 34, lineHeight: 41 }}>Your AI buddy for a more balanced student life.</H1>
          <Body style={{ textAlign: 'center', color: C.muted }}>
            Zolo watches your shifts, practices and due dates, spots clashes early, and drafts the awkward messages. You approve everything.
          </Body>
          <Button label="Get started" onPress={next} style={{ marginTop: 16 }} />
        </View>
      )}

      {step === 'name' && (
        <Question pose="happy" title="Hi, I'm Zolo! What should I call you?">
          <Field label="Your first name" value={name} onChangeText={setName} autoFocus placeholder="Chloe" autoComplete="given-name" />
          <ErrorNote message={error} />
          <Button label="Continue" disabled={!name.trim()} loading={busy} onPress={() => save({ name: name.trim() })} />
        </Question>
      )}

      {step === 'assistant' && (
        <Question pose="happy" title={`Nice to meet you, ${first}! Want to give me a name?`} subtitle="Keep Zolo, or pick anything you like. You can change it later.">
          <Field label="My name" value={assistantName} onChangeText={setAssistantName} maxLength={20} placeholder="Zolo" autoCapitalize="words" />
          <H3 style={{ marginTop: 6 }}>How should I talk to you?</H3>
          {TONES.map((t) => (
            <Card key={t.key} onPress={() => setTone(t.key)} style={[{ gap: 8 }, tone === t.key ? { borderColor: C.teal, borderWidth: 2 } : undefined]}>
              <Row style={{ justifyContent: 'space-between' }}>
                <H3>{t.label}</H3>
                <Ionicons name={tone === t.key ? 'radio-button-on' : 'radio-button-off'} size={24} color={C.teal} />
              </Row>
              <View style={{ alignSelf: 'flex-start', backgroundColor: '#F3F4F7', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 }}>
                <Small style={{ color: C.ink }}>{t.sample}</Small>
              </View>
            </Card>
          ))}
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={() => save({ assistant_name: assistantName.trim() || 'Zolo', tone })}
          />
        </Question>
      )}

      {step === 'life' && (
        <Question title={`What's on your plate, ${first}?`} subtitle="Pick all that apply. I'll watch for the clashes between them.">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {LIFE.map((l) => (
              <Chip
                key={l.key}
                icon={l.icon}
                label={l.label}
                selected={life.includes(l.key)}
                onPress={() => setLife((cur) => (cur.includes(l.key) ? cur.filter((x) => x !== l.key) : [...cur, l.key]))}
              />
            ))}
          </View>
          <ErrorNote message={error} />
          <Button label="Continue" disabled={!life.length} loading={busy} onPress={() => save({ life })} />
        </Question>
      )}

      {step === 'courseCount' && (
        <Question pose="laptop" title="How many courses are you taking this semester?">
          <Row style={{ justifyContent: 'space-between' }}>
            {COURSE_COUNTS.map((n) => (
              <Pressable
                key={n}
                accessibilityRole="button"
                accessibilityLabel={`${n} courses`}
                accessibilityState={{ selected: courseCount === n }}
                onPress={() => pickCount(n)}
                style={[sx.count, courseCount === n && { backgroundColor: C.teal, borderColor: C.teal }]}
              >
                <H1 style={{ fontSize: 26, color: courseCount === n ? '#fff' : C.ink }}>{n}</H1>
              </Pressable>
            ))}
          </Row>
          <ErrorNote message={error} />
          <Button label="Continue" disabled={!courseCount} loading={busy} onPress={() => saveRoutine()} />
        </Question>
      )}

      {step === 'source' && (
        <Question title="How should I learn your class schedule?" subtitle="Pick one. You can change it later in Settings.">
          {SOURCES.map((o, i) => (
            <View key={o.key} style={{ gap: 8 }}>
              {i === 1 && <Small style={{ fontFamily: F.bold, color: C.ink, marginTop: 4 }}>Connect to your calendar</Small>}
              <Card onPress={() => setSource(o.key)} style={source === o.key ? { borderColor: C.teal, borderWidth: 2 } : undefined}>
                <Row>
                  <IconBadge name={o.icon} tint={C.mint} />
                  <View style={{ flex: 1 }}>
                    <H3>{o.title}</H3>
                    <Small>{o.sub}</Small>
                  </View>
                  <Ionicons name={source === o.key ? 'radio-button-on' : 'radio-button-off'} size={24} color={C.teal} />
                </Row>
              </Card>
            </View>
          ))}
          <ErrorNote message={error} />
          <Button label="Continue" disabled={!source} loading={busy} onPress={() => saveRoutine()} />
        </Question>
      )}

      {step === 'upload' && (
        <Question pose="laptop" title="Upload your class schedule" subtitle="A screenshot or PDF of your timetable works. JPG, PNG, HEIC or PDF, up to 10 MB.">
          {(['photos', 'files'] as const).map((from) => (
            <Button
              key={from}
              kind={from === 'photos' ? 'primary' : 'secondary'}
              icon={from === 'photos' ? 'images' : 'document-attach'}
              label={from === 'photos' ? 'Choose from Photos' : 'Choose a file'}
              loading={busy}
              onPress={async () => {
                if (!session) return;
                if (tour) return setUploaded('sample-timetable.pdf'); // the tour doesn't upload anything
                setBusy(true);
                setError(null);
                try {
                  const file = await uploadSchedule(session.user.id, from);
                  if (file) setUploaded(file);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            />
          ))}
          {uploaded && (
            <Card tint={C.mint[0]}>
              <Row>
                <Ionicons name="checkmark-circle" size={22} color={C.teal} />
                <Body style={{ flex: 1 }} numberOfLines={2}>
                  <Body style={{ fontFamily: F.bold }}>{uploaded}</Body> uploaded.
                </Body>
              </Row>
            </Card>
          )}
          <ErrorNote message={error} />
          <Button label="Continue" disabled={!uploaded} loading={busy} onPress={() => saveRoutine()} />
          <Button
            label="Type in my classes instead"
            kind="ghost"
            onPress={() => {
              setError(null);
              setSource('create');
              setStep('courseNames');
            }}
          />
        </Question>
      )}

      {step === 'courseNames' && (
        <Question title="What are your courses called?" subtitle="The course code or name, the way you'd say it.">
          {courseNames.map((n, i) => (
            <Field
              key={i}
              label={`Course ${i + 1}`}
              value={n}
              onChangeText={(t) => setCourseNames((cur) => cur.map((x, j) => (j === i ? t : x)))}
              placeholder={['COMM 1000', 'BIOL 1103', 'PSYC 2000', 'MATH 1013', 'ENGL 1020', 'HIST 1500'][i]}
              autoCapitalize="characters"
              returnKeyType="next"
            />
          ))}
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={() => {
              if (courseNames.some((n) => !n.trim())) return setError('Add a name for every course.');
              saveRoutine();
            }}
          />
        </Question>
      )}

      {step === 'courseTimes' && courseNames[courseIdx] !== undefined && (
        <Question
          title={`What time do you have class for ${courseNames[courseIdx].trim()}?`}
          subtitle="Add each lecture, tutorial, lab or study block. Not every course has all of them."
        >
          <Small style={{ fontFamily: F.bold, color: C.teal }}>
            Course {courseIdx + 1} of {courseNames.length}
          </Small>
          <SlotList
            slots={courseSlots[courseIdx] ?? []}
            onChange={(slots) => setCourseSlots((cur) => cur.map((x, j) => (j === courseIdx ? slots : x)))}
            withType
            addLabel="Add a class time"
            fresh={() => newSlot({ type: 'lecture' })}
          />
          <ErrorNote message={error} />
          <Button
            label={courseIdx < courseNames.length - 1 ? 'Next course' : 'Continue'}
            loading={busy}
            onPress={() => {
              const problem = slotProblem(courseSlots[courseIdx] ?? []);
              if (problem) return setError(problem);
              saveRoutine();
            }}
          />
        </Question>
      )}

      {step === 'job' && (
        <Question pose="laptop" title="What job do you do?" subtitle="I'll keep your shifts in mind when I look for clashes.">
          <Field label="Your job" value={jobTitle} onChangeText={setJobTitle} placeholder="Barista at a café" autoCapitalize="sentences" />
          <Field
            label="Hourly wage (optional)"
            value={wage}
            onChangeText={setWage}
            keyboardType="decimal-pad"
            placeholder="16.50"
            hint="I’ll estimate each week’s pay from your shifts, before tax."
          />
          <H3 style={{ marginTop: 6 }}>Where does your work post shifts?</H3>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {SHIFT_APPS.map((a) => (
              <Chip
                key={a}
                label={a}
                selected={jobApps.includes(a)}
                onPress={() => setJobApps((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]))}
              />
            ))}
          </View>
          {jobApps.length > 0 && (tour ? <Small>In the tour, connecting a shift app is turned off.</Small> : <ShiftLinks apps={jobApps} />)}
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={() => {
              if (!jobTitle.trim()) return setError('Tell me what job you do, like “Cashier at Sobeys”.');
              const w = wage.trim() ? Number(wage.trim().replace(/^\$/, '')) : null;
              if (w !== null && (!Number.isFinite(w) || w < 0 || w > 500)) return setError('Hourly wage should be a number like 16.50.');
              save({ routine: routine(), hourly_wage: w });
            }}
          />
        </Question>
      )}

      {step === 'calendars' && (
        <Question
          pose="laptop"
          title={source === 'google' ? 'Connect Google Calendar' : source === 'apple' ? 'Connect Apple Calendar' : "Let's connect your calendars"}
          subtitle="Tell me which calendar is which: classes, shifts, practices. I only read them; I never change anything."
        >
          {source === 'google' && (
            <>
              {tour ? <Small>In the tour, connecting a calendar is turned off.</Small> : <ShiftLinks apps={['Google Calendar']} category="personal" />}
              <Card tint={C.blue[0]} style={{ gap: 6 }}>
                <H3>Or add Google to your iPhone</H3>
                <Body>
                  Open <Body style={{ fontFamily: F.bold }}>Settings → Apps → Calendar → Calendar Accounts → Add Account → Google</Body> and sign in. Then come back and tap the button below.
                </Body>
              </Card>
            </>
          )}
          {cals === null ? (
            <Button label="Allow calendar access" icon="calendar" loading={busy} onPress={loadCalendars} />
          ) : (
            <>
              {cals.map((c) => (
                <Card key={c.id} style={{ gap: 10 }}>
                  <Row>
                    <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.color }} />
                    <H3 style={{ flex: 1 }} numberOfLines={1}>{c.title}</H3>
                    {c.source ? <Small numberOfLines={1}>{c.source}</Small> : null}
                  </Row>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {(['work', 'sport', 'school', 'other', 'skip'] as const).map((k) => (
                      <Chip
                        key={k}
                        label={k === 'skip' ? 'Skip' : KIND_LABEL[k]}
                        tint={k === 'skip' ? undefined : KIND_TINT[k]}
                        selected={map[c.id] === k}
                        onPress={() => setMap((m) => ({ ...m, [c.id]: k }))}
                      />
                    ))}
                  </View>
                </Card>
              ))}
              {!cals.length && <Body>No calendars found on this phone yet. Add your account or shift calendar, then check again.</Body>}
              <Button label="Check again" kind="secondary" icon="refresh" loading={busy} onPress={loadCalendars} />
              <Button label="Continue" onPress={next} disabled={!Object.values(map).some((k) => k !== 'skip')} />
            </>
          )}
          <ErrorNote message={error} />
          <Button label="Skip for now" kind="ghost" onPress={next} />
        </Question>
      )}

      {step === 'manager' && (
        <Question title="Who approves your shift swaps?" subtitle="When work clashes with a meet, I'll draft a message to them. It only goes out after you approve it, from your own email.">
          <Field label="Manager's name" value={managerName} onChangeText={setManagerName} placeholder="Dana" />
          <Field label="Manager's email" value={managerEmail} onChangeText={setManagerEmail} keyboardType="email-address" autoCapitalize="none" placeholder="dana@harbourfoods.ca" />
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={() => {
              const em = managerEmail.trim().toLowerCase();
              if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return setError('That email doesn’t look right.');
              save({ manager_name: managerName.trim() || null, manager_email: em || null });
            }}
          />
          <Button label="Skip for now" kind="ghost" onPress={next} />
        </Question>
      )}

      {step === 'practice' && (
        <Question pose="ready" title="Do you have a practice schedule?" subtitle="Add the times your team or club usually meets.">
          <Field label="Which sport or club?" value={sportName} onChangeText={setSportName} placeholder="Swimming" autoCapitalize="words" />
          <SlotList slots={sportSlots} onChange={setSportSlots} addLabel="Add a practice time" fresh={() => newSlot({ start: '17:00', end: '19:00' })} />
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={() => {
              if (!sportName.trim()) return setError('Tell me which sport or club, like “Swimming”.');
              const problem = slotProblem(sportSlots);
              if (problem) return setError(problem);
              saveRoutine();
            }}
          />
          <Button label="No set schedule" kind="ghost" onPress={next} />
        </Question>
      )}

      {step === 'study' && (
        <Question
          pose="laptop"
          title="Let's set some personal study time to secure your target GPA!"
          subtitle="Zolo will help you manage it. Pick a course and when you'll study it."
        >
          <Field label="Target GPA (optional)" value={gpa} onChangeText={setGpa} keyboardType="decimal-pad" placeholder="3.7" />
          <H3 style={{ marginTop: 6 }}>Study goal each week</H3>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            {[4, 6, 8, 10, 12, 15].map((h) => (
              <Chip key={h} label={`${h} h`} selected={goalHours === h} onPress={() => setGoalHours(goalHours === h ? null : h)} />
            ))}
          </Row>
          <SlotList
            slots={studySlots}
            onChange={setStudySlots}
            courses={courses.length ? courses : ['General study']}
            addLabel="Add study time"
            fresh={() => newSlot({ course: courses[0] ?? 'General study', start: '19:00', end: '20:00' })}
          />
          <Small>I’ll track your hours each week and check in from Thursday if you’re under half your goal.</Small>
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={() => {
              const problem = slotProblem(studySlots);
              if (problem) return setError(problem);
              const g = gpa.trim() ? Number(gpa.trim()) : null;
              if (g !== null && (!Number.isFinite(g) || g < 0 || g > 4.3)) return setError('Target GPA should be a number between 0 and 4.3, like 3.7.');
              save({ routine: routine(), target_gpa: g, study_goal_hours: goalHours });
            }}
          />
          <Button label="Skip for now" kind="ghost" onPress={next} />
        </Question>
      )}

      {step === 'rhythm' && (
        <Question pose="sleep" title="When do you usually sleep?" subtitle="I'll stay quiet in this window. No nudges, no calls.">
          <TimeStepper label="Bedtime" value={bed} onChange={setBed} />
          <TimeStepper label="Wake up" value={wake} onChange={setWake} />
          <Card tint={slept < 420 ? C.amber[0] : C.mint[0]}>
            <Body>
              That's <Body style={{ fontFamily: F.bold }}>{Math.floor(slept / 60)}h {slept % 60}m</Body> of sleep.
              {slept < 420 ? ' A bit under 7 hours, so I’ll flag late shifts before early practice.' : ' Nice. I’ll help you protect it.'}
            </Body>
          </Card>
          <ErrorNote message={error} />
          <Button label="Continue" loading={busy} onPress={() => save({ bed_time: bed, wake_time: wake })} />
        </Question>
      )}

      {step === 'checkins' && (
        <Question title="How often should I check in?" subtitle="Urgent things can still get through, but never while you sleep.">
          {([
            ['light', 'Light', '1 nudge a day'],
            ['standard', 'Standard', 'Up to 2 a day'],
            ['full', 'Full', 'Up to 4 a day'],
          ] as const).map(([k, title, sub]) => (
            <Card key={k} onPress={() => setNudge(k)} style={nudge === k ? { borderColor: C.teal, borderWidth: 2 } : undefined}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View>
                  <H3>{title}</H3>
                  <Small>{sub}</Small>
                </View>
                <Ionicons name={nudge === k ? 'radio-button-on' : 'radio-button-off'} size={24} color={C.teal} />
              </Row>
            </Card>
          ))}
          {life.includes('work') && (
            <Card>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <H3>Work hours cap</H3>
                  <Small>I'll warn you before a week goes over.</Small>
                </View>
                <Row>
                  <Pressable accessibilityLabel="Fewer hours" onPress={() => setCap((c) => Math.max(4, c - 1))} hitSlop={8}>
                    <Ionicons name="remove-circle" size={30} color={C.teal} />
                  </Pressable>
                  <H3 style={{ minWidth: 44, textAlign: 'center' }}>{cap} h</H3>
                  <Pressable accessibilityLabel="More hours" onPress={() => setCap((c) => Math.min(40, c + 1))} hitSlop={8}>
                    <Ionicons name="add-circle" size={30} color={C.teal} />
                  </Pressable>
                </Row>
              </Row>
            </Card>
          )}
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={async () => {
              const token = await registerForPush().catch(() => null);
              await save({ nudge_level: nudge, work_cap_hours: cap, ...(token ? { push_token: token } : {}) });
            }}
          />
        </Question>
      )}

      {step === 'calls' && (
        <Question pose="ready" title="Can I call you if something's urgent?" subtitle="A real phone call, at most once a day, never in class, practice or quiet hours. You can say “text me the plan” or “remind me later”.">
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <H3>Urgent calls</H3>
              <Switch value={calls} onValueChange={setCalls} trackColor={{ true: C.tealBtn, false: '#D5D8DF' }} accessibilityLabel="Urgent calls" />
            </Row>
          </Card>
          <Field
            label="Your mobile number"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
            placeholder="+15065550142"
            hint="Include the country code, like +1 for Canada and the US."
          />
          <ErrorNote message={error} />
          <Button
            label="Continue"
            loading={busy}
            onPress={() => {
              const clean = phone.replace(/[\s().-]/g, '');
              const valid = /^\+[1-9]\d{7,14}$/.test(clean);
              if (calls && !valid) return setError('Enter your number with the country code, like +15065550142.');
              save({ calls_enabled: calls, phone: valid ? clean : null });
            }}
          />
          <Button label="Not now" kind="ghost" onPress={() => save({ calls_enabled: false })} />
        </Question>
      )}

      {step === 'building' && (
        <View style={{ alignItems: 'center', paddingTop: 80, gap: 18 }}>
          <Mascot pose="laptop" size={200} bubble="none" />
          <H1 style={{ textAlign: 'center' }}>Getting to know your week…</H1>
          <Body style={{ color: C.muted, textAlign: 'center' }}>{status}</Body>
          <ErrorNote message={error} />
          {error && <Button label="Try again" onPress={() => { setError(null); setAttempt((a) => a + 1); }} />}
        </View>
      )}

      {step === 'ready' && (
        <View style={{ alignItems: 'center', paddingTop: 50, gap: 16 }}>
          <Mascot pose="ready" size={210} bubble="none" bounceKey="done" />
          <H1 style={{ textAlign: 'center' }}>You're all set, {first}!</H1>
          <Body style={{ color: C.muted, textAlign: 'center' }}>
            {tour
              ? "That's the whole setup. In a real account, this is where Zolo reads your week and checks it for clashes."
              : `I read ${found ?? 0} events. Next, add your course outlines in Deadlines so I can track every due date.`}
          </Body>
          <Button label={tour ? 'Back to Zolo' : "Let's go"} style={{ alignSelf: 'stretch', marginTop: 12 }} onPress={() => router.replace('/(tabs)')} />
        </View>
      )}
      </Animated.View>
    </Screen>
  );
}

function Question({ title, subtitle, pose, children }: { title: string; subtitle?: string; pose?: 'happy' | 'sleep' | 'laptop' | 'ready'; children: React.ReactNode }) {
  return (
    <View style={{ gap: 14 }}>
      {pose && (
        <View style={{ alignItems: 'center' }}>
          <Mascot pose={pose} size={pose === 'happy' ? 120 : 110} bubble="none" bounceKey={title} />
        </View>
      )}
      <H1 style={{ fontSize: 28, lineHeight: 34 }}>{title}</H1>
      {subtitle ? <Body style={{ color: C.muted, marginBottom: 6 }}>{subtitle}</Body> : null}
      {children}
    </View>
  );
}

/** A list of weekly time blocks, each with optional type or course dropdown, days and a start/end time, plus an add button. */
function SlotList({
  slots,
  onChange,
  withType,
  courses,
  addLabel,
  fresh,
}: {
  slots: Slot[];
  onChange: (slots: Slot[]) => void;
  withType?: boolean;
  courses?: string[];
  addLabel: string;
  fresh: () => Slot;
}) {
  const update = (i: number, patch: Partial<Slot>) => onChange(slots.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const courseOptions = courses?.map((c) => ({ value: c, label: c }));
  return (
    <>
      {slots.map((slot, i) => (
        <Card key={i} style={{ gap: 12 }}>
          <Row>
            {withType && (
              <Select<SlotType> label="Type" value={slot.type ?? 'lecture'} options={SLOT_TYPES} onChange={(type) => update(i, { type })} style={{ flex: 1 }} />
            )}
            {courseOptions && (
              <Select label="Course" value={slot.course} options={courseOptions} onChange={(course) => update(i, { course })} style={{ flex: 1 }} />
            )}
            {!withType && !courseOptions && <H3 style={{ flex: 1 }}>Time {i + 1}</H3>}
            <Pressable accessibilityRole="button" accessibilityLabel="Remove this time" onPress={() => onChange(slots.filter((_, j) => j !== i))} hitSlop={10}>
              <Ionicons name="trash-outline" size={22} color={C.red} />
            </Pressable>
          </Row>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {WEEKDAYS.map((d) => {
              const on = slot.days.includes(d.day);
              return (
                <Pressable
                  key={d.day}
                  accessibilityRole="button"
                  accessibilityLabel={d.short}
                  accessibilityState={{ selected: on }}
                  onPress={() => update(i, { days: on ? slot.days.filter((x) => x !== d.day) : [...slot.days, d.day] })}
                  style={[sx.day, on && { backgroundColor: C.teal }]}
                >
                  <Small style={{ fontFamily: F.bold, color: on ? '#fff' : C.ink }}>{d.short}</Small>
                </Pressable>
              );
            })}
          </View>
          <Row style={{ gap: 8 }}>
            <Select
              label="Starts"
              value={slot.start}
              options={timeOptionsWith(slot.start)}
              onChange={(start) => update(i, { start, ...(start >= slot.end ? { end: hourAfter(start) } : {}) })}
              style={{ flex: 1 }}
            />
            <Small>to</Small>
            <Select label="Ends" value={slot.end} options={timeOptionsWith(slot.end)} onChange={(end) => update(i, { end })} style={{ flex: 1 }} />
          </Row>
        </Card>
      ))}
      <Button label={addLabel} kind="secondary" icon="add" onPress={() => onChange([...slots, fresh()])} />
    </>
  );
}

const sx = {
  count: { width: 56, height: 56, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  day: { minWidth: 44, paddingHorizontal: 8, height: 36, borderRadius: 10, backgroundColor: '#F3F4F7', alignItems: 'center', justifyContent: 'center' },
} as const;
