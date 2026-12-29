// Home: Zolo front and centre (its pose and words follow what's going on), then today,
// this week, study progress, to-dos and deadlines. Real progress gets a celebration.
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { ClashAlert, FocusCard, MoneyCard, QuickAdd, UpNextCard, WaitingOnYou, WeatherLine, WeekStrip } from '@/components/HomeCards';
import { Mascot } from '@/components/Mascot';
import { Appear, ProgressBar, ProgressRing, Pressy, useCelebrate } from '@/components/motion';
import { Body, Card, ErrorNote, H1, H3, IconBadge, Row, Screen, SectionTitle, Small } from '@/components/ui';
import { ACT_ICON } from '@/lib/activityIcons';
import { askInChat, deadlinePrompt, reminderHelp } from '@/lib/askPrompts';
import { useAuth } from '@/lib/auth';
import { logStudy, useZoloData } from '@/lib/data';
import { clockLabel, DAY, daysLeft, dayLabel, greeting, sameDay, timeLabel } from '@/lib/format';
import { dailyBrief, focusPick, nextFreeSlot, nextPayday, studyStreak, upNext, workedSoFar } from '@/lib/home';
import { moodFor } from '@/lib/mood';
import { C, F, KIND_LABEL, KIND_TINT } from '@/lib/theme';
import { blockKey, hoursLabel, isStudyBlock, localDay, minutesLogged, mondayOf, money, workHours as workHoursIn } from '@/lib/week';
import { crunch, dayLoads } from '@/lib/workload';

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** A small "Ask Zolo" pill under a to-do or deadline. */
function AskButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      scaleTo={0.94}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 12, backgroundColor: C.tealSoft, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 }}
    >
      <Ionicons name="sparkles" size={16} color={C.teal} />
      <Small style={{ color: C.teal, fontFamily: F.bold }}>{label}</Small>
    </Pressy>
  );
}

/** A small status dot, for things that need you. */
function Pulse({ color }: { color: string }) {
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />;
}

function Pill({ icon, label, tint }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; tint: readonly [string, string] }) {
  return (
    <Row style={{ gap: 6, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 }}>
      <Ionicons name={icon} size={14} color={tint[1]} />
      <Small style={{ color: C.ink, fontFamily: F.semi, fontSize: 13 }}>{label}</Small>
    </Row>
  );
}

export default function Home() {
  const { profile, session } = useAuth();
  const d = useZoloData();
  const { refresh } = d;
  const celebrate = useCelebrate();
  const [studyError, setStudyError] = useState<string | null>(null);
  const [hop, setHop] = useState(0);
  const me = profile?.assistant_name || 'Zolo';
  useEffect(() => {
    refresh(true); // sync the phone's calendars on open
  }, [refresh]);
  // A clock that ticks every minute, so "now", countdowns and leave-by stay current.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const first = (profile?.name ?? '').split(' ')[0];
  const today = d.events.filter((e) => !e.all_day && sameDay(new Date(e.starts_at), now) && new Date(e.ends_at) > now);
  const pending = d.actions.filter((a) => a.status === 'pending');
  const undrafted = d.conflicts.filter((c) => !d.actions.some((a) => a.conflict_id === c.id));
  const routine = profile?.routine ?? {};
  const openDeadlines = d.deadlines.filter((x) => x.status === 'open' && new Date(x.due_at) > now);
  const dueSoon = openDeadlines.filter((x) => new Date(x.due_at).getTime() - now.getTime() < 48 * 3_600_000);

  // This week's work hours (Mon-Sun) against the cap, and the pay they add up to.
  const monday = mondayOf(now);
  const nextMonday = new Date(monday.getTime() + 7 * DAY);
  const workHours = workHoursIn(d.events, monday, nextMonday);
  const nextWeekHours = workHoursIn(d.events, nextMonday, new Date(nextMonday.getTime() + 7 * DAY));
  const cap = profile?.work_cap_hours ?? 16;
  const wage = profile?.hourly_wage ? Number(profile.hourly_wage) : null;
  const budget = profile?.weekly_budget ? Number(profile.weekly_budget) : null;
  const payNow = wage ? workHours * wage : null;
  const payNext = wage ? nextWeekHours * wage : null;

  // Study goal: what's been ticked off this week, which days, and today's planned blocks.
  const goal = profile?.study_goal_hours ?? null;
  const studied = minutesLogged(d.studyLog, monday) / 60;
  const studyDays = new Set(d.studyLog.map((l) => l.studied_on));
  const todaysBlocks = d.events.filter((e) => isStudyBlock(e) && sameDay(new Date(e.starts_at), now));
  const loggedKeys = new Set(d.studyLog.map((l) => l.source_key));
  const streak = studyStreak(d.studyLog, now);

  // The new cards: up next, focus + free slot, the week strip, money.
  const next = upNext(d.events, now, routine.commute_min);
  const focus = focusPick(d.deadlines, now);
  const slot = focus ? nextFreeSlot(d.events, now, new Date(focus.deadline.due_at)) : null;
  const loads = dayLoads(d.deadlines, d.events, 7, now);
  const heavy = crunch(loads);
  const payday = nextPayday(routine.payday, now);
  const earned = wage && budget !== null ? workedSoFar(d.events, monday, now) * wage : null;

  const mood = useMemo(
    () =>
      moodFor({
        now,
        first,
        bed: profile?.bed_time?.slice(0, 5) ?? '23:00',
        wake: profile?.wake_time?.slice(0, 5) ?? '07:00',
        clashes: undrafted.length,
        drafts: pending.length,
        dueSoon: dueSoon.map((x) => ({ title: x.title, hoursLeft: (new Date(x.due_at).getTime() - now.getTime()) / 3_600_000 })),
        studiedHours: studied,
        goalHours: goal,
        tone: profile?.tone ?? 'friendly',
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [first, undrafted.length, pending.length, dueSoon.length, studied, goal, profile?.tone, profile?.bed_time, profile?.wake_time],
  );

  const logIt = async (minutes: number, course: string | null, key: string | null) => {
    if (!session) return;
    setStudyError(null);
    try {
      await logStudy(session.user.id, minutes, course, key);
      setHop((h) => h + 1);
      celebrate({ x: 200, y: 280 });
      await refresh();
    } catch (e) {
      setStudyError((e as Error).message);
    }
  };

  let i = 0; // stagger order for sections

  return (
    <Screen refreshing={d.refreshing} onRefresh={() => d.refresh(true)}>
      {/* Hero: Zolo, in a mood that matches the moment */}
      <Appear index={i++}>
        <View style={{ backgroundColor: C.mint[0], borderRadius: 28, padding: 18, marginTop: 6, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', width: 180, height: 180, borderRadius: 90, backgroundColor: '#C9EFE3', top: -60, right: -40 }} />
          <View style={{ position: 'absolute', width: 90, height: 90, borderRadius: 45, backgroundColor: '#EAF9F3', bottom: -30, left: 30 }} />
          <Small style={{ color: C.teal, fontFamily: F.bold }}>{dayLabel(now.toISOString())}</Small>
          <H1 style={{ fontSize: 24, lineHeight: 30, marginTop: 2 }}>
            {greeting()}, {first || 'there'}!
          </H1>
          <Small style={{ color: C.ink, marginTop: 4 }}>{dailyBrief(d.events, d.deadlines, d.studyLog, now)}</Small>
          {routine.weather ? <WeatherLine /> : null}
          <Mascot pose={mood.pose} size={mood.pose === 'happy' ? 92 : 64} say={mood.line} bounceKey={hop} style={{ marginTop: 12 }} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
            {[
              undrafted.length > 0 && <Pill key="c" icon="git-compare" label={`${undrafted.length} clash${undrafted.length > 1 ? 'es' : ''}`} tint={C.pink} />,
              dueSoon.length > 0 && <Pill key="d" icon="time" label={`${dueSoon.length} due soon`} tint={C.amber} />,
              <Pill key="s" icon="book" label={`${hoursLabel(studied)} studied`} tint={C.mint} />,
              wage ? <Pill key="p" icon="cash" label={`≈ ${money(payNow ?? 0)}`} tint={C.mint} /> : null,
            ]
              .filter(Boolean)
              .slice(0, 3)}
          </View>
        </View>
      </Appear>
      <ErrorNote message={d.error} />

      <QuickAdd userId={session?.user.id} onAdded={() => refresh()} />
      <ClashAlert conflicts={d.conflicts} now={now} />
      <WaitingOnYou actions={d.actions} me={me} />
      <UpNextCard info={next} now={now} />

      {focus && (
        <>
          <SectionTitle>Focus</SectionTitle>
          <FocusCard focus={focus} slot={slot} userId={session?.user.id} onAdded={() => refresh()} now={now} />
        </>
      )}

      {/* Today, as a timeline */}
      <SectionTitle action={{ label: 'Calendar', onPress: () => router.navigate('/(tabs)/calendar') }}>Today</SectionTitle>
      {today.length ? (
        <View>
          {today.slice(0, 6).map((e, n) => {
            const clash = d.conflicts.some((c) => c.event_a === e.id || c.event_b === e.id);
            const live = new Date(e.starts_at) <= now;
            const tint = KIND_TINT[e.kind];
            return (
              <View key={e.id}>
                <Row style={{ alignItems: 'stretch', gap: 12 }}>
                  <View style={{ width: 64, paddingTop: 14 }}>
                    <Small numberOfLines={1} style={{ fontFamily: F.bold, color: live ? C.teal : C.ink }}>{live ? 'Now' : timeLabel(e.starts_at)}</Small>
                  </View>
                  <View style={{ alignItems: 'center', width: 14 }}>
                    <View style={{ width: 2, flex: 1, backgroundColor: n === 0 ? 'transparent' : C.line }} />
                    <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: tint[1], borderWidth: 3, borderColor: tint[0] }} />
                    <View style={{ width: 2, flex: 1, backgroundColor: n === Math.min(today.length, 6) - 1 ? 'transparent' : C.line }} />
                  </View>
                  <Card tint={tint[0]} style={{ flex: 1, paddingVertical: 12, marginVertical: 5, borderColor: clash ? C.red : tint[0], borderWidth: clash ? 1.5 : 1 }}>
                    <H3 numberOfLines={1}>{e.title}</H3>
                    <Small>
                      {timeLabel(e.starts_at)} – {timeLabel(e.ends_at)} · {KIND_LABEL[e.kind]}
                      {clash ? <Small style={{ color: C.red, fontFamily: F.bold }}>{'  ·  Clash'}</Small> : null}
                    </Small>
                  </Card>
                </Row>
              </View>
            );
          })}
        </View>
      ) : (
        <Card>
          <Row>
            <Ionicons name="sunny" size={20} color={C.amber[1]} />
            <Body style={{ color: C.muted, flex: 1 }}>Nothing else on today. Enjoy the breathing room.</Body>
          </Row>
        </Card>
      )}

      {/* At a glance */}
      <SectionTitle>This week</SectionTitle>
      <WeekStrip loads={loads} crunch={heavy} />
      <View>
        <Row style={{ alignItems: 'stretch' }}>
          <Card style={{ flex: 1, gap: 8 }}>
            <IconBadge name="briefcase" tint={C.peach} size={34} />
            <Small>Work hours</Small>
            <H3>
              {workHours.toFixed(workHours % 1 ? 1 : 0)} / {cap} h
            </H3>
            <ProgressBar value={workHours / cap} color={workHours > cap ? C.red : C.tealBtn} />
          </Card>
          {wage ? (
            <Card style={{ flex: 1, gap: 8 }}>
              <IconBadge name="cash" tint={C.mint} size={34} />
              <Small>Pay this week</Small>
              <H3>≈ {money(payNow ?? 0)}</H3>
              <Small>
                {hoursLabel(workHours)} × {money(wage, true)}/h · next week ≈ {money(payNext ?? 0)}
              </Small>
            </Card>
          ) : (
            <Card style={{ flex: 1, gap: 8 }}>
              <IconBadge name="moon" tint={C.lav} size={34} />
              <Small>Quiet hours</Small>
              <H3>
                {clockLabel(profile?.bed_time ?? '23:00')} – {clockLabel(profile?.wake_time ?? '07:00')}
              </H3>
              <Small>No nudges or calls</Small>
            </Card>
          )}
        </Row>
      </View>
      {budget !== null && payNow !== null && workHours > 0 && payNow < budget && (
        <Card tint={C.amber[0]} style={{ marginTop: 10 }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="wallet" size={20} color={C.amber[1]} />
            <Body style={{ flex: 1 }}>
              This week’s shifts come to about {money(payNow)} before tax, {money(budget - payNow)} short of your {money(budget)} weekly budget.
            </Body>
          </Row>
        </Card>
      )}
      <MoneyCard payday={payday} payEstimate={payday && routine.payday?.every !== 2 ? payNow : null} earned={earned} budget={budget} now={now} />
      {!wage && (
        <Pressy haptic={false} onPress={() => router.navigate('/(tabs)/settings')} style={{ marginTop: 10, alignSelf: 'flex-start' }}>
          <Small style={{ color: C.teal, fontFamily: F.bold }}>Add your hourly wage in Settings to see your pay →</Small>
        </Pressy>
      )}

      {/* Study goal: a ring, the week's days, and today's blocks to tick off */}
      {(goal || todaysBlocks.length > 0 || studied > 0 || streak.days > 0) && (
        <>
          <SectionTitle>Study goal</SectionTitle>
          <View>
            <Card style={{ gap: 14 }}>
              <Row style={{ gap: 16 }}>
                <ProgressRing value={goal ? studied / goal : studied > 0 ? 1 : 0}>
                  <H3 style={{ fontSize: 17 }}>{hoursLabel(studied)}</H3>
                  {goal ? <Small style={{ fontSize: 12 }}>of {goal} h</Small> : null}
                </ProgressRing>
                <View style={{ flex: 1, gap: 8 }}>
                  <H3>{goal && studied >= goal ? 'Goal reached! 🎉' : 'This week'}</H3>
                  {profile?.target_gpa ? <Small>Working toward a {Number(profile.target_gpa).toFixed(2)} GPA</Small> : null}
                  <Row style={{ gap: 6 }}>
                    {WEEK.map((w, n) => {
                      const day = new Date(monday.getTime() + n * DAY);
                      const did = studyDays.has(localDay(day));
                      const isToday = sameDay(day, now);
                      return (
                        <View key={n} style={{ alignItems: 'center', gap: 3 }}>
                          <View
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: 11,
                              backgroundColor: did ? C.tealBtn : '#F1F2F5',
                              borderWidth: isToday ? 2 : 0,
                              borderColor: C.teal,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {did && <Ionicons name="checkmark" size={13} color="#fff" />}
                          </View>
                          <Small style={{ fontSize: 11, color: isToday ? C.teal : C.dim }}>{w}</Small>
                        </View>
                      );
                    })}
                  </Row>
                  {streak.days > 0 && (
                    <Row style={{ gap: 6 }}>
                      <Ionicons name="flame" size={16} color={streak.doneToday ? C.peach[1] : C.dim} />
                      <Small style={{ color: C.ink, fontFamily: F.semi }}>
                        {streak.doneToday ? `${streak.days}-day streak` : `Study today to keep your ${streak.days}-day streak`}
                      </Small>
                    </Row>
                  )}
                </View>
              </Row>
              {todaysBlocks.map((e) => {
                const done = loggedKeys.has(blockKey(e));
                const course = e.title.replace('Study · ', '');
                const minutes = Math.round((new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime()) / 60_000);
                return (
                  <Pressy
                    key={e.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: done }}
                    accessibilityLabel={`Studied ${course}`}
                    disabled={done}
                    haptic={false}
                    onPress={() => logIt(minutes, course, blockKey(e))}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: done ? C.mint[0] : C.paper, borderRadius: 16, padding: 12 }}
                  >
                    <Ionicons name={done ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={C.teal} />
                    <View style={{ flex: 1 }}>
                      <Body style={done ? { color: C.muted, textDecorationLine: 'line-through' } : undefined}>{course}</Body>
                      <Small>
                        {timeLabel(e.starts_at)} – {timeLabel(e.ends_at)}
                      </Small>
                    </View>
                    {!done && <Small style={{ color: C.teal, fontFamily: F.bold }}>Done?</Small>}
                  </Pressy>
                );
              })}
              <Pressy
                onPress={() => logIt(30, null, null)}
                haptic={false}
                accessibilityRole="button"
                accessibilityLabel="Log 30 minutes of study"
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 14, borderWidth: 1.5, borderColor: C.tealSoft, borderStyle: 'dashed', paddingVertical: 10 }}
              >
                <Ionicons name="add" size={18} color={C.teal} />
                <Small style={{ color: C.teal, fontFamily: F.bold }}>I studied 30 min</Small>
              </Pressy>
              <ErrorNote message={studyError} />
            </Card>
          </View>
        </>
      )}

      {/* To do: reminders, each one a tap away from Zolo doing it */}
      {d.reminders.length > 0 && (
        <>
          <SectionTitle action={{ label: 'All', onPress: () => router.navigate('/(tabs)/zolo') }}>To do</SectionTitle>
          <View style={{ gap: 10 }}>
            {d.reminders.slice(0, 3).map((r) => {
              const overdue = new Date(r.due_at) < now;
              return (
                <View key={r.id}>
                  <Card tint={overdue ? C.amber[0] : undefined}>
                    <Row>
                      <IconBadge name="alarm" tint={overdue ? C.amber : C.lav} />
                      <View style={{ flex: 1 }}>
                        <H3 numberOfLines={2}>{r.text}</H3>
                        <Small>
                          {overdue ? 'Was due ' : ''}
                          {dayLabel(r.due_at)}, {timeLabel(r.due_at)}
                        </Small>
                      </View>
                    </Row>
                    {(() => {
                      const help = reminderHelp(r.text);
                      return help ? <AskButton label={help.label} onPress={() => askInChat(help.prompt)} /> : null;
                    })()}
                  </Card>
                </View>
              );
            })}
          </View>
        </>
      )}

      {/* Deadlines */}
      <SectionTitle action={{ label: 'All', onPress: () => router.navigate('/(tabs)/deadlines') }}>Coming up</SectionTitle>
      {openDeadlines.length ? (
        <View style={{ gap: 10 }}>
          {openDeadlines.slice(0, 3).map((x) => {
            const hrs = (new Date(x.due_at).getTime() - now.getTime()) / 3_600_000;
            const urgent = hrs < 48;
            return (
              <View key={x.id}>
                <Card style={urgent ? { borderColor: C.amber[1], borderWidth: 1.5 } : undefined}>
                  <Row>
                    <IconBadge name={x.kind === 'exam' ? 'school' : x.kind === 'quiz' ? 'help-circle' : x.kind === 'admin' ? 'clipboard' : 'document-text'} tint={x.stakes === 'high' ? C.pink : C.blue} />
                    <View style={{ flex: 1 }}>
                      <H3 numberOfLines={1}>{x.title}</H3>
                      <Small numberOfLines={1}>
                        {x.course ? `${x.course} · ` : ''}
                        {dayLabel(x.due_at)}
                      </Small>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <Small style={{ fontFamily: F.bold, color: x.stakes === 'high' || urgent ? C.red : C.teal }}>{daysLeft(x.due_at)}</Small>
                      {urgent && <Pulse color={C.amber[1]} />}
                    </View>
                  </Row>
                  <AskButton label={`Ask ${me}`} onPress={() => askInChat(deadlinePrompt(x))} />
                </Card>
              </View>
            );
          })}
        </View>
      ) : (
        <Card onPress={() => router.navigate('/(tabs)/deadlines')}>
          <Row>
            <IconBadge name="school" tint={C.mint} />
            <Body style={{ flex: 1 }}>Connect Brightspace or upload a course outline, and I'll track every due date.</Body>
          </Row>
        </Card>
      )}

      {/* Ask */}
      <SectionTitle>Ask {me}</SectionTitle>
      <Pressy onPress={() => router.navigate('/(tabs)/zolo')} accessibilityRole="button" accessibilityLabel={`Ask ${me}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 14, backgroundColor: '#fff' }}>
        <Ionicons name="sparkles" size={20} color={C.teal} />
        <Body style={{ color: C.dim, flex: 1 }}>“Am I free Thursday after practice?”</Body>
        <Ionicons name="arrow-forward-circle" size={24} color={C.teal} />
      </Pressy>

      {/* Recent */}
      <SectionTitle action={{ label: 'See all', onPress: () => router.push('/activity') }}>What {me} did</SectionTitle>
      <Card style={{ gap: 14 }}>
        {d.activity.length ? (
          d.activity.slice(0, 3).map((a) => (
            <View key={a.id}>
              <Row>
                <IconBadge name={ACT_ICON[a.kind] ?? 'ellipse'} tint={C.mint} size={32} />
                <View style={{ flex: 1 }}>
                  <Body numberOfLines={1}>{a.title}</Body>
                  <Small>
                    {timeLabel(a.created_at)} · {dayLabel(a.created_at)}
                  </Small>
                </View>
              </Row>
            </View>
          ))
        ) : (
          <Small>Nothing yet. I'll log everything I do here.</Small>
        )}
      </Card>
    </Screen>
  );
}
