// The Zolo tab: everything waiting for approval, plus a place to ask questions.
// Nothing is sent from here without the student tapping "Approve".
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as MailComposer from 'expo-mail-composer';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Linking, Platform, Pressable, TextInput, View, type ScrollViewInstance } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Mascot } from '@/components/Mascot';
import { TypingDots } from '@/components/motion';
import { Body, Button, Card, Chip, ErrorNote, H1, H3, Row, Screen, SectionTitle, Small, Zolo, s as ui, type IconName } from '@/components/ui';
import { success } from '@/lib/haptics';
import { useAuth } from '@/lib/auth';
import { setReminderStatus, useZoloData } from '@/lib/data';
import { timeLabel, whenLabel } from '@/lib/format';
import { callFn, supabase } from '@/lib/supabase';
import { C, F } from '@/lib/theme';
import { reminderHelp } from '@/lib/askPrompts';
import type { Action, Reminder } from '@/lib/types';

type ChatDraft = { channel: 'email' | 'text'; to: string; subject: string; body: string };
type Suggestion = { label: string; prompt: string; icon?: string };
type StudyPlan = {
  deadline: { id: string; title: string; course: string | null; due_at: string };
  blocks: { start: string; end: string; label: string; free?: string }[];
  added?: boolean;
  addedStarts?: string[]; // times added one at a time
};
type Steps = { deadline: { id: string; title: string; course: string | null }; items: { title: string; due_at: string; label: string }[]; added?: boolean };
type Msg = { from: 'me' | 'zolo'; text: string; draft?: ChatDraft; suggestions?: Suggestion[]; plan?: StudyPlan; plans?: StudyPlan[]; steps?: Steps };

// Quick changes to the latest draft. The draft is in the chat history, so Zolo rewrites that one.
const REFINE = [
  { label: 'Shorter', prompt: 'Make the draft above shorter. Keep every important fact.' },
  { label: 'More formal', prompt: 'Make the draft above more formal.' },
  { label: 'Friendlier', prompt: 'Make the draft above a bit warmer and friendlier.' },
  { label: 'Try again', prompt: 'Rewrite the draft above a different way, keeping the same facts and request.' },
];

/** Zolo's little face next to its messages. */
function ZoloDot() {
  return (
    <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: C.mint[0], alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      <Zolo size={28} />
    </View>
  );
}

export default function ZoloTab() {
  const reduce = useReducedMotion();
  const d = useZoloData();
  const { profile, session } = useAuth();
  const me = profile?.assistant_name || 'Zolo';
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [change, setChange] = useState('');
  const [chat, setChat] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const handled = useRef<string | undefined>(undefined);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await d.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const openMail = async (a: Action, payload: Action['payload']) => {
    if (await MailComposer.isAvailableAsync()) {
      const res = await MailComposer.composeAsync({ recipients: [payload.to], subject: payload.subject, body: payload.body });
      if (res.status === MailComposer.MailComposerStatus.SENT) await callFn('decide', { actionId: a.id, decision: 'sent' });
      return;
    }
    // No Mail app set up (or Android, which can't report back): use a mailto link and ask.
    const url = `mailto:${encodeURIComponent(payload.to)}?subject=${encodeURIComponent(payload.subject)}&body=${encodeURIComponent(payload.body)}`;
    await Linking.openURL(url);
    Alert.alert('Did you send it?', 'Let Zolo know so it can mark the clash as sorted.', [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Yes, sent', onPress: () => callFn('decide', { actionId: a.id, decision: 'sent' }).then(() => d.refresh()) },
    ]);
  };

  const approve = (a: Action) =>
    run(a.id, async () => {
      const { payload } = await callFn<{ payload: Action['payload'] }>('decide', { actionId: a.id, decision: 'approve', payloadHash: a.payload_hash });
      await openMail(a, payload);
    });

  const ask = async (typed?: string) => {
    const question = (typed ?? q).trim();
    if (!question || busy === 'ask') return;
    if (!typed) setQ('');
    setChat((c) => [...c, { from: 'me', text: question }]);
    setBusy('ask');
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    try {
      // Send the last few messages (drafts included) so follow-ups like "is it clashing?" or "make it shorter" work.
      const history = chat.slice(-6).map((m) => ({ from: m.from, text: (m.draft ? `${m.text}\n[Draft]\n${m.draft.subject}\n${m.draft.body}` : m.text).slice(0, 1500) }));
      const res = await callFn<{ answer: string; reminder: Reminder | null; draft: ChatDraft | null; plan: StudyPlan | null; plans?: StudyPlan[]; steps?: Steps; suggestions: Suggestion[] }>('ask', { question, history });
      setChat((c) => [...c, { from: 'zolo', text: res.answer, draft: res.draft ?? undefined, plan: res.plan ?? undefined, plans: res.plans, steps: res.steps, suggestions: res.suggestions ?? [] }]);
      if (res.reminder) await d.refresh();
    } catch (e) {
      setChat((c) => [...c, { from: 'zolo', text: (e as Error).message }]);
    } finally {
      setBusy(null);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  // Opened from Home's "Ask Zolo" on a reminder or deadline: send that request straight away.
  const params = useLocalSearchParams<{ ask?: string; t?: string }>();
  useEffect(() => {
    if (params.ask && params.t && params.t !== handled.current) {
      handled.current = params.t;
      ask(params.ask);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.ask, params.t]);

  /** Saves the proposed study sessions as calendar events ("Study · …"), so they count toward the study goal. */
  const addPlan = (i: number, plan: StudyPlan, only?: StudyPlan['blocks'][number]) =>
    run(only ? `plan${i}:${only.start}` : `plan${i}`, async () => {
      if (!session) return;
      const dl = plan.deadline;
      const rows = (only ? [only] : plan.blocks).map((b) => ({
        user_id: session.user.id,
        source_id: `plan:${dl.id}:${b.start}`,
        calendar_id: 'plan',
        calendar_name: 'Study plan',
        title: `Study · ${dl.course ? `${dl.course} ` : ''}${dl.title}`,
        starts_at: b.start,
        ends_at: b.end,
        all_day: false,
        kind: 'other',
        updated_at: new Date().toISOString(),
      }));
      const { error } = await supabase.from('events').upsert(rows, { onConflict: 'user_id,source_id' });
      if (error) throw new Error(error.message);
      success();
      const mark = (x: StudyPlan) =>
        x.deadline.id !== dl.id ? x : only ? { ...x, addedStarts: [...(x.addedStarts ?? []), only.start] } : { ...x, added: true };
      setChat((c) => c.map((m, j) => (j === i ? { ...m, plan: m.plan && mark(m.plan), plans: m.plans?.map(mark) } : m)));
      await d.refresh();
    });

  /** Saves suggested steps as small deadlines under the big one. */
  const addSteps = (i: number, steps: Steps) =>
    run(`steps${i}`, async () => {
      if (!session) return;
      const rows = steps.items.map((it) => ({
        user_id: session.user.id,
        parent_id: steps.deadline.id,
        title: it.title.slice(0, 200),
        course: steps.deadline.course,
        due_at: it.due_at,
        kind: 'other',
        stakes: 'normal',
      }));
      const { error } = await supabase.from('deadlines').insert(rows);
      if (error) throw new Error(error.message);
      success();
      setChat((c) => c.map((m, j) => (j === i && m.steps ? { ...m, steps: { ...m.steps, added: true } } : m)));
      await d.refresh();
    });

  const editDraft = (i: number, patch: Partial<ChatDraft>) =>
    setChat((c) => c.map((m, j) => (j === i && m.draft ? { ...m, draft: { ...m.draft, ...patch } } : m)));

  const copy = async (key: string, text: string) => {
    await Clipboard.setStringAsync(text);
    success();
    setCopied(key);
    setTimeout(() => setCopied((k) => (k === key ? null : k)), 2000);
  };

  const openDraft = async (draft: ChatDraft) => {
    if (draft.channel === 'email' && (await MailComposer.isAvailableAsync())) {
      await MailComposer.composeAsync({ recipients: draft.to ? [draft.to] : [], subject: draft.subject, body: draft.body });
      return;
    }
    if (draft.channel === 'email') {
      await Linking.openURL(`mailto:${encodeURIComponent(draft.to)}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`);
      return;
    }
    await Linking.openURL(`sms:&body=${encodeURIComponent(draft.body)}`);
  };

  const pending = d.actions.filter((a) => a.status === 'pending');
  const approved = d.actions.filter((a) => a.status === 'approved');
  const undrafted = d.conflicts.filter((c) => !d.actions.some((a) => a.conflict_id === c.id));

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen refreshing={d.refreshing} onRefresh={() => d.refresh(true)} scrollRef={scrollRef}>
        <Row>
          <Mascot pose={busy === 'ask' ? 'laptop' : 'happy'} size={busy === 'ask' ? 46 : 64} bubble="none" bounceKey={chat.length} />
          <View style={{ flex: 1 }}>
            <H1 style={{ fontSize: 28 }}>{me}</H1>
            <Small>I draft, you decide. Nothing goes out until you approve it.</Small>
          </View>
        </Row>
        <ErrorNote message={error ?? d.error} />

        {pending.map((a) => (
          <Card key={a.id} style={{ marginTop: 16, gap: 12 }}>
            <Row>
              <Ionicons name="mail" size={18} color={C.teal} />
              <Small style={{ fontFamily: F.bold, color: C.teal, flex: 1 }}>Draft, waiting for you</Small>
              <Small>{timeLabel(a.created_at)}</Small>
            </Row>
            <Small>To: {a.payload.to}</Small>
            <H3>{a.payload.subject}</H3>
            <View style={{ backgroundColor: C.paper, borderRadius: 14, padding: 14 }}>
              <Body>{a.payload.body}</Body>
            </View>
            {editing === a.id ? (
              <View style={{ gap: 10 }}>
                <TextInput
                  style={ui.input}
                  value={change}
                  onChangeText={setChange}
                  placeholder="e.g. offer to cover Sunday instead"
                  placeholderTextColor={C.dim}
                  accessibilityLabel="What should Zolo change?"
                  autoFocus
                />
                <Row>
                  <Button
                    label="Redraft"
                    style={{ flex: 1 }}
                    loading={busy === a.id}
                    disabled={!change.trim()}
                    onPress={() =>
                      run(a.id, async () => {
                        await callFn('draft', { conflictId: a.conflict_id, instruction: change.trim() });
                        setEditing(null);
                        setChange('');
                      })
                    }
                  />
                  <Button label="Cancel" kind="ghost" onPress={() => setEditing(null)} />
                </Row>
              </View>
            ) : (
              <>
                <Button label="Approve and open in Mail" icon="checkmark" loading={busy === a.id} onPress={() => approve(a)} />
                <Row>
                  <Button label="Change it" kind="secondary" style={{ flex: 1 }} onPress={() => setEditing(a.id)} />
                  <Button
                    label="Dismiss"
                    kind="ghost"
                    style={{ flex: 1 }}
                    onPress={() => run(a.id, () => callFn('decide', { actionId: a.id, decision: 'dismiss' }).then(() => undefined))}
                  />
                </Row>
              </>
            )}
          </Card>
        ))}

        {approved.map((a) => (
          <Card key={a.id} tint={C.mint[0]} style={{ marginTop: 16, gap: 10 }}>
            <H3>Approved: {a.payload.subject}</H3>
            <Small>You approved this but it hasn't been sent from your Mail app yet.</Small>
            <Button label="Open in Mail" kind="secondary" icon="mail-open" onPress={() => run(a.id, () => openMail(a, a.payload))} />
          </Card>
        ))}

        {undrafted.map((c) => (
          <Card key={c.id} tint={C.pink[0]} style={{ marginTop: 16, gap: 10 }}>
            <H3>
              {c.a?.title ?? 'An event'} clashes with {c.b?.title ?? 'another event'}
            </H3>
            <Small>{whenLabel(c.overlap_start)}</Small>
            <Button
              label="Draft a message to my manager"
              kind="secondary"
              icon="create"
              loading={busy === c.id}
              onPress={() => run(c.id, () => callFn('draft', { conflictId: c.id }).then(() => undefined))}
            />
          </Card>
        ))}

        {!pending.length && !approved.length && !undrafted.length && (
          <Card tint={C.mint[0]} style={{ marginTop: 16 }}>
            <Body>All clear. When something clashes, I'll draft a fix here for you to approve.</Body>
          </Card>
        )}

        <SectionTitle>Reminders</SectionTitle>
        {d.reminders.length ? (
          <View style={{ gap: 10 }}>
            {d.reminders.map((r) => {
              const overdue = new Date(r.due_at) < new Date();
              const help = reminderHelp(r.text);
              return (
                <Card key={r.id} tint={overdue ? C.amber[0] : undefined}>
                  <Row style={{ alignItems: 'flex-start' }}>
                    <Ionicons name="alarm" size={20} color={overdue ? C.amber[1] : C.teal} style={{ marginTop: 2 }} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Body>{r.text}</Body>
                      <Small>{overdue ? `Was due ${whenLabel(r.due_at)}` : whenLabel(r.due_at)}</Small>
                    </View>
                  </Row>
                  {help ? (
                    <Button label={help.label} icon={help.icon} style={{ marginTop: 10, minHeight: 44 }} onPress={() => ask(help.prompt)} />
                  ) : (
                    !overdue && <Small style={{ marginTop: 8, marginLeft: 30 }}>I&apos;ll remind you then.</Small>
                  )}
                  <Row style={{ marginTop: 8 }}>
                    <Button
                      label="Done"
                      icon="checkmark"
                      kind="secondary"
                      style={{ flex: 1, minHeight: 44 }}
                      loading={busy === r.id}
                      onPress={() => run(r.id, () => setReminderStatus(r.id, 'done'))}
                    />
                    <Button label="Dismiss" kind="ghost" style={{ flex: 1, minHeight: 44 }} onPress={() => run(r.id, () => setReminderStatus(r.id, 'dismissed'))} />
                  </Row>
                </Card>
              );
            })}
          </View>
        ) : (
          <Small>Ask me “remind me to email my prof Friday at 3” and I’ll nudge you then, and follow up if it slips.</Small>
        )}

        <SectionTitle>Ask me anything about your week</SectionTitle>
        <View style={{ gap: 10 }}>
          {chat.map((m, i) => (
            <Animated.View
              key={i}
              entering={reduce ? undefined : FadeIn.duration(200)}
              style={{ gap: 8, alignItems: m.from === 'me' ? 'flex-end' : 'flex-start' }}
            >
              <Row style={{ alignItems: 'flex-end', gap: 8, maxWidth: '92%' }}>
                {m.from === 'zolo' && <ZoloDot />}
                <View
                  style={{
                    flexShrink: 1,
                    backgroundColor: m.from === 'me' ? C.tealBtn : '#F3F4F7',
                    borderRadius: 20,
                    borderBottomRightRadius: m.from === 'me' ? 6 : 20,
                    borderBottomLeftRadius: m.from === 'zolo' ? 6 : 20,
                    paddingHorizontal: 14,
                    paddingVertical: 11,
                  }}
                >
                  <Body style={{ color: m.from === 'me' ? '#fff' : C.ink }}>{m.text}</Body>
                </View>
              </Row>

              {[...(m.plan ? [m.plan] : []), ...(m.plans ?? [])].map((plan) => (
                <Card key={plan.deadline.id} style={{ alignSelf: 'stretch', gap: 10, borderColor: C.teal }}>
                  <Row>
                    <Ionicons name="book" size={18} color={C.teal} />
                    <Small style={{ fontFamily: F.bold, color: C.teal, flex: 1 }}>
                      Study plan · {plan.deadline.title}
                    </Small>
                  </Row>
                  {plan.blocks.map((b) => {
                    const added = plan.added || plan.addedStarts?.includes(b.start);
                    const mins = Math.round((new Date(b.end).getTime() - new Date(b.start).getTime()) / 60_000);
                    return (
                      <Row key={b.start} style={{ backgroundColor: C.paper, borderRadius: 12, padding: 12 }}>
                        <Ionicons name={added ? 'checkmark-circle' : 'time-outline'} size={20} color={C.teal} />
                        <View style={{ flex: 1 }}>
                          <Body>{b.label}</Body>
                          <Small>{b.free ?? `${mins} min`}</Small>
                        </View>
                        {added ? (
                          <Small style={{ color: C.teal, fontFamily: F.bold }}>Added</Small>
                        ) : (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Add ${b.label}`}
                            onPress={() => addPlan(i, plan, b)}
                            hitSlop={8}
                            style={{ backgroundColor: C.tealSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}
                          >
                            <Small style={{ color: C.teal, fontFamily: F.bold }}>{busy === `plan${i}:${b.start}` ? '…' : 'Add'}</Small>
                          </Pressable>
                        )}
                      </Row>
                    );
                  })}
                  {plan.added ? (
                    <Small style={{ color: C.teal, fontFamily: F.bold }}>Added to your calendar. Tick them off on Home when you’re done.</Small>
                  ) : (
                    <Button label={plan.blocks.length > 1 ? 'Add all to my calendar' : 'Add to my calendar'} icon="calendar" loading={busy === `plan${i}`} onPress={() => addPlan(i, plan)} />
                  )}
                </Card>
              ))}

              {m.steps && (
                <Card style={{ alignSelf: 'stretch', gap: 10, borderColor: C.teal }}>
                  <Row>
                    <Ionicons name="git-branch" size={18} color={C.teal} />
                    <Small style={{ fontFamily: F.bold, color: C.teal, flex: 1 }}>Steps · {m.steps.deadline.title}</Small>
                  </Row>
                  {m.steps.items.map((it, n) => (
                    <Row key={it.due_at + n} style={{ backgroundColor: C.paper, borderRadius: 12, padding: 12 }}>
                      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: C.teal, alignItems: 'center', justifyContent: 'center' }}>
                        <Small style={{ color: '#fff', fontFamily: F.bold, fontSize: 12 }}>{n + 1}</Small>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Body>{it.title}</Body>
                        <Small>by {it.label}</Small>
                      </View>
                    </Row>
                  ))}
                  {m.steps.added ? (
                    <Small style={{ color: C.teal, fontFamily: F.bold }}>Added. You’ll see them under the deadline, each with its own reminder.</Small>
                  ) : (
                    <Button label="Add these steps" icon="add" loading={busy === `steps${i}`} onPress={() => addSteps(i, m.steps!)} />
                  )}
                </Card>
              )}

              {m.draft && (
                <Card style={{ alignSelf: 'stretch', gap: 10, borderColor: C.teal }}>
                  <Row>
                    <Ionicons name={m.draft.channel === 'email' ? 'mail' : 'chatbubbles'} size={18} color={C.teal} />
                    <Small style={{ fontFamily: F.bold, color: C.teal, flex: 1 }}>
                      {m.draft.channel === 'email' ? 'Email draft' : 'Message draft'}
                    </Small>
                  </Row>
                  {m.draft.channel === 'email' && <Small>To: {m.draft.to || 'add the address'}</Small>}
                  {m.draft.channel === 'email' && (
                    <TextInput
                      style={[ui.input, { fontFamily: F.bold }]}
                      value={m.draft.subject}
                      onChangeText={(subject) => editDraft(i, { subject })}
                      accessibilityLabel="Subject"
                      placeholder="Subject"
                      placeholderTextColor={C.dim}
                    />
                  )}
                  <TextInput
                    style={[ui.input, { backgroundColor: C.paper, minHeight: 160, textAlignVertical: 'top', lineHeight: 23 }]}
                    value={m.draft.body}
                    onChangeText={(body) => editDraft(i, { body })}
                    multiline
                    scrollEnabled={false}
                    accessibilityLabel="Message"
                  />
                  <Small>Tap the text to edit it.</Small>
                  <Row>
                    <Button
                      label={copied === `d${i}` ? 'Copied!' : 'Copy'}
                      icon={copied === `d${i}` ? 'checkmark' : 'copy'}
                      kind="secondary"
                      style={{ flex: 1, minHeight: 46 }}
                      onPress={() => copy(`d${i}`, m.draft!.subject ? `Subject: ${m.draft!.subject}\n\n${m.draft!.body}` : m.draft!.body)}
                    />
                    <Button
                      label={m.draft.channel === 'email' ? 'Open in Mail' : 'Open Messages'}
                      icon={m.draft.channel === 'email' ? 'mail-open' : 'chatbubble'}
                      style={{ flex: 1, minHeight: 46 }}
                      onPress={() => openDraft(m.draft!).catch((e) => setError((e as Error).message))}
                    />
                  </Row>
                  {i === chat.length - 1 && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {REFINE.map((r) => (
                        <Chip key={r.label} label={r.label} onPress={() => ask(r.prompt)} />
                      ))}
                    </View>
                  )}
                  <Small>Nothing is sent until you send it yourself.</Small>
                </Card>
              )}

              {m.from === 'zolo' && !!m.suggestions?.length && i === chat.length - 1 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {m.suggestions.map((s) => (
                    <Chip key={s.label} icon={(s.icon as IconName | undefined) ?? 'sparkles'} label={s.label} onPress={() => ask(s.prompt)} />
                  ))}
                </View>
              )}
            </Animated.View>
          ))}
          {busy === 'ask' && (
            <Animated.View entering={reduce ? undefined : FadeIn.duration(200)}>
              <Row style={{ alignItems: 'flex-end', gap: 8 }}>
                <ZoloDot />
                <View style={{ backgroundColor: '#F3F4F7', borderRadius: 20, borderBottomLeftRadius: 6, paddingHorizontal: 12, paddingVertical: 6 }}>
                  <TypingDots />
                </View>
              </Row>
            </Animated.View>
          )}
        </View>
        <Row style={{ marginTop: 12 }}>
          <TextInput
            style={[ui.input, { flex: 1 }]}
            value={q}
            onChangeText={setQ}
            placeholder="When's my next free evening?"
            placeholderTextColor={C.dim}
            onSubmitEditing={() => ask()}
            returnKeyType="send"
            accessibilityLabel="Ask Zolo"
            maxLength={500}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send question"
            onPress={() => ask()}
            style={{ width: 50, height: 50, borderRadius: 16, backgroundColor: C.tealBtn, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="arrow-up" size={22} color="#fff" />
          </Pressable>
        </Row>
      </Screen>
    </KeyboardAvoidingView>
  );
}
