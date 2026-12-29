// Deadlines: a 14-day workload strip, a one-tap plan for the week, course filters, sections by
// urgency, swipe to finish or ask Zolo, and a detail sheet with estimate, weight, submitted and help.
import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { AddDeadlineSheet, DeadlineSheet } from '@/components/DeadlineSheet';
import { ProgressBar, Pressy, useCelebrate } from '@/components/motion';
import { Body, Button, Card, Chip, Empty, ErrorNote, H1, H3, IconBadge, Row, Screen, SectionTitle, Small } from '@/components/ui';
import { askInChat, deadlinePrompt } from '@/lib/askPrompts';
import { useAuth } from '@/lib/auth';
import { useZoloData } from '@/lib/data';
import { dayLabel, sameDay, startOfDay, timeLabel, whenLabel } from '@/lib/format';
import { uploadCourseOutline } from '@/lib/pdf';
import { supabase } from '@/lib/supabase';
import { C, F } from '@/lib/theme';
import type { Deadline, EventRow, StudyLog } from '@/lib/types';
import { blockKey, mondayOf } from '@/lib/week';
import { countdown, crunch, dayLoads, loadColor } from '@/lib/workload';

const TONE = { red: [C.pink[0], C.red], amber: [C.amber[0], C.amber[1]], grey: ['#F1F2F5', C.muted] } as const;

/** Planned study sessions for a deadline (from "Block study time"), and how many are ticked off. */
function sessionsFor(d: Deadline, events: EventRow[], log: StudyLog[]) {
  const mine = events.filter((e) => e.calendar_id === 'plan' && e.source_id?.startsWith(`plan:${d.id}:`));
  const keys = new Set(log.map((l) => l.source_key));
  return { total: mine.length, done: mine.filter((e) => keys.has(blockKey(e))).length };
}

export default function Deadlines() {
  const { session, profile } = useAuth();
  const d = useZoloData();
  const celebrate = useCelebrate();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [course, setCourse] = useState<string | null>(null);
  const [selected, setSelected] = useState<Deadline | null>(null);
  const [adding, setAdding] = useState(false);
  const now = new Date();

  const upload = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const n = await uploadCourseOutline(session.user.id);
      if (n !== null) {
        setNote(n ? `Found ${n} due date${n > 1 ? 's' : ''}. Check they look right.` : "I couldn't find any dated items in that file.");
        await d.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (x: Deadline) => {
    const finishing = x.status === 'open';
    const { error: e } = await supabase.from('deadlines').update({ status: finishing ? 'done' : 'open' }).eq('id', x.id);
    if (e) return setError(e.message);
    if (finishing) celebrate({ x: 60, y: 300 }); // real progress: confetti + success haptic
    await d.refresh();
  };

  const top = d.deadlines.filter((x) => !x.parent_id);
  const stepsOf = (id: string) => d.deadlines.filter((x) => x.parent_id === id).sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
  const courses = useMemo(() => [...new Set(top.filter((x) => x.status === 'open' && x.course).map((x) => x.course as string))].sort(), [top]);
  const visible = top.filter((x) => !course || x.course === course);
  const open = visible.filter((x) => x.status === 'open').sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at) || Number(b.weight ?? 0) - Number(a.weight ?? 0));
  const done = visible.filter((x) => x.status === 'done');

  const endOfToday = new Date(startOfDay(now).getTime() + 86_400_000);
  const endOfWeek = new Date(startOfDay(now).getTime() + 7 * 86_400_000);
  const sections: { title: string; items: Deadline[] }[] = [
    { title: 'Overdue', items: open.filter((x) => new Date(x.due_at) < now) },
    { title: 'Today', items: open.filter((x) => new Date(x.due_at) >= now && new Date(x.due_at) < endOfToday) },
    { title: 'This week', items: open.filter((x) => new Date(x.due_at) >= endOfToday && new Date(x.due_at) < endOfWeek) },
    { title: 'Later', items: open.filter((x) => new Date(x.due_at) >= endOfWeek) },
  ];

  // This week's progress: due Mon-Sun, how many are ticked off.
  const monday = mondayOf(now);
  const sunday = new Date(monday.getTime() + 7 * 86_400_000);
  const thisWeek = top.filter((x) => new Date(x.due_at) >= monday && new Date(x.due_at) < sunday);
  const thisWeekDone = thisWeek.filter((x) => x.status === 'done').length;

  // Workload for the next 14 days, and the heaviest stretch.
  const loads = dayLoads(top, d.events);
  const heavy = crunch(loads);
  const courseNames = [...new Set([...courses, ...(profile?.routine?.courses ?? []).map((c) => c.name)])];

  return (
    <Screen refreshing={d.refreshing} onRefresh={() => d.refresh()}>
      <Row style={{ justifyContent: 'space-between' }}>
        <H1>Deadlines</H1>
        <Pressy onPress={() => setAdding(true)} accessibilityRole="button" accessibilityLabel="Add a deadline" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.tealSoft, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 }}>
          <Ionicons name="add" size={18} color={C.teal} />
          <Small style={{ color: C.teal, fontFamily: F.bold }}>Add</Small>
        </Pressy>
      </Row>
      <Small style={{ marginTop: 4 }}>Upload your course outlines and I&apos;ll track every due date. To connect Brightspace or Canvas, go to Settings → Connected apps.</Small>

      {/* Next 14 days at a glance */}
      <Card style={{ marginTop: 16, gap: 12 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <H3>Next 2 weeks</H3>
          <Small>darker = busier</Small>
        </Row>
        <Row style={{ gap: 4 }}>
          {loads.map((l, i) => (
            <View key={i} style={{ flex: 1, alignItems: 'center', gap: 4 }} accessibilityLabel={`${dayLabel(l.date.toISOString())}: ${l.due.length} due, ${Math.round(l.busyHours)} hours of shifts and practice`}>
              <Small style={{ fontSize: 10, color: sameDay(l.date, now) ? C.teal : C.dim }}>{'SMTWTFS'[l.date.getDay()]}</Small>
              <View style={{ width: '100%', height: 30, borderRadius: 7, backgroundColor: loadColor(l.score), borderWidth: sameDay(l.date, now) ? 2 : 0, borderColor: C.teal, alignItems: 'center', justifyContent: 'center' }}>
                {l.due.length > 0 && <Small style={{ fontSize: 11, fontFamily: F.bold, color: C.ink }}>{l.due.length}</Small>}
              </View>
              <Small style={{ fontSize: 10 }}>{l.date.getDate()}</Small>
            </View>
          ))}
        </Row>
        {heavy ? (
          <Body>
            <Body style={{ fontFamily: F.bold }}>
              {dayLabel(heavy.from.toISOString())} – {dayLabel(heavy.to.toISOString())} looks heavy:
            </Body>{' '}
            {heavy.deadlines} deadline{heavy.deadlines === 1 ? '' : 's'}
            {heavy.busyHours ? ` and ${heavy.busyHours} h of shifts and practice` : ''}. Want me to spread out study time?
          </Body>
        ) : (
          <Small>No crunch coming up. Nice.</Small>
        )}
        <Button label="Plan my week" icon="sparkles" kind={heavy ? 'primary' : 'secondary'} onPress={() => askInChat('Plan my week')} />
      </Card>

      {thisWeek.length > 0 && (
        <Card style={{ marginTop: 12, gap: 10 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <H3>This week</H3>
            <Small style={{ fontFamily: F.bold, color: C.teal }}>
              {thisWeekDone} of {thisWeek.length} done
            </Small>
          </Row>
          <ProgressBar value={thisWeekDone / thisWeek.length} />
        </Card>
      )}

      {/* Course filter */}
      {courses.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          <Chip label="All" selected={!course} onPress={() => setCourse(null)} />
          {courses.map((c) => (
            <Chip key={c} label={c} selected={course === c} onPress={() => setCourse(course === c ? null : c)} />
          ))}
        </View>
      )}
      <ErrorNote message={error ?? d.error} />

      {/* Sections by urgency */}
      {open.length ? (
        sections
          .filter((s) => s.items.length)
          .map((s) => (
            <View key={s.title}>
              <SectionTitle>
                {s.title} ({s.items.length})
              </SectionTitle>
              <View style={{ gap: 10 }}>
                {s.items.map((x) => (
                  <SwipeRow key={x.id} x={x} onDone={() => toggle(x)}>
                    <Item x={x} steps={stepsOf(x.id)} progress={sessionsFor(x, d.events, d.studyLog)} onToggle={toggle} onOpen={() => setSelected(x)} />
                  </SwipeRow>
                ))}
              </View>
            </View>
          ))
      ) : (
        !d.loading && <Empty pose="laptop" title={course ? `Nothing open for ${course}` : 'No due dates yet'} body="Upload a syllabus, connect Brightspace in Settings, or tap Add." />
      )}
      {open.length > 0 && <Small style={{ marginTop: 10, textAlign: 'center' }}>Swipe right to finish · swipe left to ask Zolo · tap for details</Small>}

      {/* Course outline upload */}
      <Card tint={C.mint[0]} style={{ marginTop: 18, gap: 12 }}>
        <Row>
          <IconBadge name="cloud-upload" tint={['#fff', C.teal]} />
          <View style={{ flex: 1 }}>
            <H3>Add a course outline</H3>
            <Small>PDF, up to 15 MB. Takes about 20 seconds.</Small>
          </View>
        </Row>
        <Button label={busy ? 'Reading your PDF…' : 'Upload PDF'} icon="document-attach" loading={busy} onPress={upload} kind="secondary" />
        {note && <Body style={{ color: C.teal, fontFamily: F.semi }}>{note}</Body>}
      </Card>

      {done.length > 0 && (
        <>
          <SectionTitle action={{ label: showDone ? 'Hide' : 'Show', onPress: () => setShowDone((v) => !v) }}>Done ({done.length})</SectionTitle>
          {showDone && (
            <View style={{ gap: 10 }}>
              {done.map((x) => (
                <Item key={x.id} x={x} steps={[]} progress={{ total: 0, done: 0 }} onToggle={toggle} onOpen={() => setSelected(x)} />
              ))}
            </View>
          )}
        </>
      )}

      <DeadlineSheet deadline={selected} onClose={() => setSelected(null)} onSaved={() => d.refresh()} />
      <AddDeadlineSheet visible={adding} courses={courseNames} userId={session?.user.id} onClose={() => setAdding(false)} onSaved={() => d.refresh()} />
    </Screen>
  );
}

/** Swipe right to mark done, swipe left to ask Zolo about it. */
function SwipeRow({ x, onDone, children }: { x: Deadline; onDone: () => void; children: React.ReactNode }) {
  const panel = (bg: string, icon: React.ComponentProps<typeof Ionicons>['name'], label: string, align: 'flex-start' | 'flex-end') => (
    <View style={{ flex: 1, backgroundColor: bg, borderRadius: 20, justifyContent: 'center', alignItems: align, paddingHorizontal: 22 }}>
      <Row style={{ gap: 6 }}>
        <Ionicons name={icon} size={22} color="#fff" />
        <Small style={{ color: '#fff', fontFamily: F.bold }}>{label}</Small>
      </Row>
    </View>
  );
  return (
    <Swipeable
      friction={2}
      leftThreshold={80}
      rightThreshold={80}
      renderLeftActions={() => panel(C.tealBtn, 'checkmark-circle', 'Done', 'flex-start')}
      renderRightActions={() => panel('#7A55D6', 'sparkles', 'Ask Zolo', 'flex-end')}
      onSwipeableOpen={(direction) => {
        if (String(direction) === 'left') onDone();
        else askInChat(deadlinePrompt(x));
      }}
    >
      {children}
    </Swipeable>
  );
}

function Item({
  x,
  steps,
  progress,
  onToggle,
  onOpen,
}: {
  x: Deadline;
  steps: Deadline[];
  progress: { total: number; done: number };
  onToggle: (x: Deadline) => void;
  onOpen: () => void;
}) {
  const isDone = x.status === 'done';
  const cd = countdown(x.due_at);
  const [bg, fg] = TONE[cd.tone];
  return (
    <Card style={{ opacity: isDone ? 0.6 : 1, gap: 10 }} onPress={onOpen}>
      <Row style={{ alignItems: 'flex-start' }}>
        <Pressy accessibilityRole="checkbox" accessibilityState={{ checked: isDone }} accessibilityLabel={`Mark ${x.title} ${isDone ? 'not done' : 'done'}`} onPress={() => onToggle(x)} hitSlop={10} scaleTo={0.8} haptic={isDone}>
          <Ionicons name={isDone ? 'checkmark-circle' : 'ellipse-outline'} size={28} color={C.teal} />
        </Pressy>
        <View style={{ flex: 1, gap: 4 }}>
          <H3 numberOfLines={2} style={isDone ? { textDecorationLine: 'line-through' } : undefined}>
            {x.title}
          </H3>
          <Small numberOfLines={1}>
            {x.course ? `${x.course} · ` : ''}
            {whenLabel(x.due_at)}
          </Small>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            {!isDone && <Tag bg={bg} fg={fg} text={cd.text} />}
            {x.weight != null && <Tag bg={C.blue[0]} fg={C.blue[1]} text={`${Number(x.weight)}% of grade`} />}
            {(x.stakes === 'high' || x.kind === 'exam') && !isDone && <Tag bg={C.pink[0]} fg={C.pink[1]} text="High stakes" />}
            {x.submitted && <Tag bg={C.mint[0]} fg={C.teal} text="✓ Submitted" />}
            {x.estimate_hours ? <Tag bg="#F1F2F5" fg={C.muted} text={`~${Number(x.estimate_hours)} h`} /> : null}
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={C.dim} style={{ marginTop: 4 }} />
      </Row>

      {progress.total > 0 && (
        <View style={{ gap: 6, paddingLeft: 40 }}>
          <Small>
            {progress.done} of {progress.total} study sessions done
          </Small>
          <ProgressBar value={progress.done / progress.total} height={6} />
        </View>
      )}

      {steps.length > 0 && (
        <View style={{ gap: 6, paddingLeft: 40 }}>
          {steps.map((st) => (
            <Pressable key={st.id} onPress={() => onToggle(st)} accessibilityRole="checkbox" accessibilityState={{ checked: st.status === 'done' }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name={st.status === 'done' ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={C.teal} />
              <Small style={{ flex: 1, color: C.ink, textDecorationLine: st.status === 'done' ? 'line-through' : 'none' }}>{st.title}</Small>
              <Small style={{ fontSize: 12 }}>
                {dayLabel(st.due_at)} {timeLabel(st.due_at)}
              </Small>
            </Pressable>
          ))}
        </View>
      )}
    </Card>
  );
}

function Tag({ bg, fg, text }: { bg: string; fg: string; text: string }) {
  return (
    <View style={{ backgroundColor: bg, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 }}>
      <Small style={{ fontSize: 12, fontFamily: F.bold, color: fg }}>{text}</Small>
    </View>
  );
}
