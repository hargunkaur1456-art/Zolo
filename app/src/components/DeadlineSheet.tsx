// Bottom sheets for the Deadlines page: a deadline's details (estimate, weight, submitted, actions)
// and adding a deadline by hand.
import { Ionicons } from '@expo/vector-icons';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Switch, View } from 'react-native';
import { Pressy } from '@/components/motion';
import { Body, Button, Chip, ErrorNote, Field, H2, H3, Row, Select, Small } from '@/components/ui';
import { askInChat } from '@/lib/askPrompts';
import { dayLabel, timeLabel } from '@/lib/format';
import { TIME_OPTIONS } from '@/lib/routine';
import { supabase } from '@/lib/supabase';
import { C, F } from '@/lib/theme';
import type { Deadline } from '@/lib/types';
import { localDay } from '@/lib/week';

function Sheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(21,20,43,0.35)' }} onPress={onClose} accessibilityLabel="Close" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 26, borderTopRightRadius: 26, maxHeight: 640 }}>
          <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.line, marginTop: 10 }} />
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 14 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Action({ icon, label, sub, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; sub: string; onPress: () => void }) {
  return (
    <Pressy onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.paper, borderRadius: 16, padding: 14 }}>
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: C.tealSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={18} color={C.teal} />
      </View>
      <View style={{ flex: 1 }}>
        <H3 style={{ fontSize: 16 }}>{label}</H3>
        <Small>{sub}</Small>
      </View>
      <Ionicons name="chevron-forward" size={18} color={C.dim} />
    </Pressy>
  );
}

const ESTIMATES = [1, 2, 3, 5, 8, 12];

/** Details for one deadline: how long it'll take, what it's worth, submitted, and things Zolo can do. */
export function DeadlineSheet({ deadline, onClose, onSaved }: { deadline: Deadline | null; onClose: () => void; onSaved: () => void }) {
  const [estimate, setEstimate] = useState<number | null>(null);
  const [weight, setWeight] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState<string | null>(null);

  // Load this deadline's values when the sheet opens for it.
  if (deadline && shownFor !== deadline.id) {
    setShownFor(deadline.id);
    setEstimate(deadline.estimate_hours ? Number(deadline.estimate_hours) : null);
    setWeight(deadline.weight != null ? String(Number(deadline.weight)) : '');
    setSubmitted(!!deadline.submitted);
    setError(null);
  }
  if (!deadline) return <Sheet visible={false} onClose={onClose}>{null}</Sheet>;

  const d = deadline;
  const label = `“${d.title}”${d.course ? ` (${d.course})` : ''}`;
  const isExam = d.kind === 'exam' || /exam|midterm|final/i.test(d.title);
  const isGroup = /project|group|team|presentation/i.test(d.title);
  const go = (prompt: string) => {
    onClose();
    askInChat(prompt);
  };

  const save = async () => {
    setError(null);
    const w = weight.trim() ? Number(weight.trim().replace('%', '')) : null;
    if (w !== null && (!Number.isFinite(w) || w < 0 || w > 100)) return setError('Grade weight should be a percent between 0 and 100.');
    setBusy(true);
    const { error: e } = await supabase.from('deadlines').update({ estimate_hours: estimate, weight: w, submitted }).eq('id', d.id);
    setBusy(false);
    if (e) return setError(e.message);
    onSaved();
    onClose();
  };

  const remove = async () => {
    setBusy(true);
    const { error: e } = await supabase.from('deadlines').delete().eq('id', d.id);
    setBusy(false);
    if (e) return setError(e.message);
    onSaved();
    onClose();
  };

  return (
    <Sheet visible onClose={onClose}>
      <View style={{ gap: 4 }}>
        <Small style={{ color: C.teal, fontFamily: F.bold }}>{d.course ?? 'Deadline'}</Small>
        <H2>{d.title}</H2>
        <Small>
          Due {dayLabel(d.due_at)} at {timeLabel(d.due_at)}
        </Small>
      </View>

      <H3 style={{ marginTop: 6 }}>How long will it take?</H3>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {ESTIMATES.map((h) => (
          <Chip key={h} label={`${h} h${h === 12 ? '+' : ''}`} selected={estimate === h} onPress={() => setEstimate(estimate === h ? null : h)} />
        ))}
      </View>
      <Small>I&apos;ll plan enough 90-minute sessions to cover it.</Small>

      <Field label="Grade weight (%)" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" placeholder="15" hint="From your course outline. Heavier items rank higher." />

      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <H3>Submitted</H3>
          <Small>Mark it once it&apos;s handed in. I&apos;ll stop nudging about it.</Small>
        </View>
        <Switch value={submitted} onValueChange={setSubmitted} trackColor={{ true: C.tealBtn, false: '#D5D8DF' }} accessibilityLabel="Submitted" />
      </Row>

      <Button label="Save" loading={busy} onPress={save} />
      <ErrorNote message={error} />

      <H3 style={{ marginTop: 6 }}>Let Zolo help</H3>
      <Action icon="book" label="Plan study time" sub={estimate ? `${Math.min(6, Math.ceil(estimate / 1.5))} sessions before it's due` : 'Free 90-minute sessions before it’s due'} onPress={() => go(`Block study time for ${label}`)} />
      {isExam && <Action icon="school" label="Exam review plan" sub="Spaced sessions 5, 3, 2 and 1 days before" onPress={() => go(`Plan exam review for ${label}`)} />}
      <Action icon="git-branch" label="Break into steps" sub="Smaller pieces, each with its own mini-deadline" onPress={() => go(`Break ${label} into steps`)} />
      {isGroup && (
        <Action
          icon="people"
          label="Group check-in message"
          sub="A quick note to your group about who's doing what"
          onPress={() => go(`Draft a short message for my group chat about ${label}, due ${dayLabel(d.due_at)} at ${timeLabel(d.due_at)}: check who's doing which part and suggest a time to meet before it's due.`)}
        />
      )}
      <Action icon="mail" label="Email prof for an extension" sub="A ready-to-send draft" onPress={() => go(`Draft an email to my professor asking for an extension on ${label}, due ${dayLabel(d.due_at)} at ${timeLabel(d.due_at)}.`)} />
      <Action icon="alarm" label="Set a reminder" sub="6 PM the day before it's due" onPress={() => go(`Set a reminder for ${label}`)} />

      {!d.source_key && <Button label="Delete this deadline" kind="danger" icon="trash" onPress={remove} style={{ marginTop: 8 }} />}
    </Sheet>
  );
}

const KINDS = [
  { key: 'assignment', label: 'Assignment' },
  { key: 'quiz', label: 'Quiz' },
  { key: 'exam', label: 'Exam' },
  { key: 'other', label: 'Other' },
] as const;

/** Add a deadline that isn't in Brightspace or a course outline. */
export function AddDeadlineSheet({ visible, courses, userId, onClose, onSaved }: { visible: boolean; courses: string[]; userId: string | undefined; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState('');
  const [course, setCourse] = useState('');
  const [day, setDay] = useState(() => localDay(new Date(Date.now() + 86_400_000)));
  const [time, setTime] = useState('23:45');
  const [kind, setKind] = useState<(typeof KINDS)[number]['key']>('assignment');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The next 60 days, worked out once when the sheet is created.
  const [days] = useState(() =>
    Array.from({ length: 60 }, (_, i) => {
      const d = new Date(Date.now() + i * 86_400_000);
      return { value: localDay(d), label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : dayLabel(d.toISOString()) };
    }),
  );
  const times = [...TIME_OPTIONS, { value: '23:59', label: '11:59 PM' }];

  const save = async () => {
    setError(null);
    if (!title.trim()) return setError('Give it a name, like “Lab report”.');
    if (!userId) return;
    const [y, m, dd] = day.split('-').map(Number);
    const [hh, mm] = time.split(':').map(Number);
    const due = new Date(y, m - 1, dd, hh, mm);
    setBusy(true);
    const { error: e } = await supabase.from('deadlines').insert({
      user_id: userId,
      title: title.trim().slice(0, 200),
      course: course.trim() || null,
      due_at: due.toISOString(),
      kind,
      stakes: kind === 'exam' ? 'high' : 'normal',
    });
    setBusy(false);
    if (e) return setError(e.message);
    setTitle('');
    setCourse('');
    onSaved();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={onClose}>
      <H2>Add a deadline</H2>
      <Field label="What's due?" value={title} onChangeText={setTitle} placeholder="Lab report 5" autoFocus />
      {courses.length ? (
        <View style={{ gap: 6 }}>
          <Small style={{ fontFamily: F.bold, color: C.ink }}>Course</Small>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {courses.map((c) => (
              <Chip key={c} label={c} selected={course === c} onPress={() => setCourse(course === c ? '' : c)} />
            ))}
          </View>
        </View>
      ) : (
        <Field label="Course (optional)" value={course} onChangeText={setCourse} placeholder="CSCI 2110" autoCapitalize="characters" />
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {KINDS.map((k) => (
          <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
        ))}
      </View>
      <Row style={{ gap: 8 }}>
        <Select label="Due day" value={day} options={days} onChange={setDay} style={{ flex: 1.3 }} />
        <Select label="Due time" value={time} options={times} onChange={setTime} style={{ flex: 1 }} />
      </Row>
      <Body style={{ color: C.muted }}>I&apos;ll remind you as it gets close, and you can ask me to plan study time for it.</Body>
      <ErrorNote message={error} />
      <Button label="Add deadline" icon="add" loading={busy} onPress={save} />
    </Sheet>
  );
}
