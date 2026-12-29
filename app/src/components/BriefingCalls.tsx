// Settings section for Briefing Calls: verify a phone number by text code, agree to the calls
// (the exact wording is saved with a timestamp), pick a time, call me now, and the call history.
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { Body, Button, Card, ErrorNote, Field, H3, Row, Select, Small } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dayLabel, timeLabel } from '@/lib/format';
import { TIME_OPTIONS } from '@/lib/routine';
import { callFn, supabase } from '@/lib/supabase';
import { C, F } from '@/lib/theme';

/** Shown next to the checkbox and saved exactly as written when the student agrees. */
export const CONSENT_TEXT =
  "I agree to receive automated daily briefing calls from Zolo's AI assistant at this number, about my deadlines, schedule clashes and reminders. Calls come between 9 am and 9 pm my time, and are recorded and transcribed so I can see a summary in the app. Consent isn't required to use Zolo. I can say \"stop calling\" on any call, or switch this off here, to stop right away.";

const CALL_TIMES = TIME_OPTIONS.filter((t) => t.value >= '09:00' && t.value <= '20:45');

interface CallRow {
  id: string;
  status: string;
  created_at: string;
  duration_s: number | null;
  summary: string | null;
  actions_taken: string | null;
  opt_out: boolean | null;
}

const STATUS: Record<string, { label: string; color: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = {
  answered: { label: 'Answered', color: C.teal, icon: 'checkmark-circle' },
  voicemail: { label: 'Voicemail', color: C.amber[1], icon: 'recording' },
  no_answer: { label: 'No answer', color: C.dim, icon: 'call-outline' },
  busy: { label: 'Busy', color: C.dim, icon: 'call-outline' },
  failed: { label: "Didn't go through", color: C.red, icon: 'alert-circle' },
  queued: { label: 'Calling…', color: C.teal, icon: 'call' },
  ringing: { label: 'Calling…', color: C.teal, icon: 'call' },
};

export function BriefingCalls() {
  const { profile, session, refreshProfile } = useAuth();
  const [phone, setPhone] = useState(profile?.briefing_phone ?? profile?.phone ?? '+1');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [calls, setCalls] = useState<CallRow[]>([]);

  const verified = !!profile?.briefing_phone_verified_at;
  const on = !!profile?.briefing_opt_in;

  const loadCalls = useCallback(async () => {
    if (!session) return;
    const { data } = await supabase.from('voice_calls').select('id, status, created_at, duration_s, summary, actions_taken, opt_out').order('created_at', { ascending: false }).limit(10);
    setCalls((data ?? []) as CallRow[]);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    let live = true;
    supabase
      .from('voice_calls')
      .select('id, status, created_at, duration_s, summary, actions_taken, opt_out')
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data }) => {
        if (live) setCalls((data ?? []) as CallRow[]);
      });
    return () => {
      live = false;
    };
  }, [session]);

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      const msg = await fn();
      if (msg) setNote(msg);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sendCode = () =>
    run('code', async () => {
      await callFn('briefing', { action: 'start_verify', phone: phone.replace(/[\s().-]/g, '') });
      setCodeSent(true);
      return 'Code sent. It expires in 10 minutes.';
    });

  const confirm = () =>
    run('confirm', async () => {
      await callFn('briefing', { action: 'confirm_verify', code });
      setCode('');
      setCodeSent(false);
      await refreshProfile();
      return 'Number verified.';
    });

  const toggle = (next: boolean) =>
    run('toggle', async () => {
      if (next && !agreed) throw new Error('Tick the box to agree to the calls first.');
      await callFn('briefing', next ? { action: 'set', opt_in: true, consent_text: CONSENT_TEXT } : { action: 'set', opt_in: false });
      await refreshProfile();
      return next ? 'Daily briefing calls are on.' : 'Calls are off. No more briefing calls.';
    });

  const setTime = (time: string) =>
    run('time', async () => {
      await callFn('briefing', { action: 'set', time });
      await refreshProfile();
    });

  const callNow = () =>
    run('now', async () => {
      const r = await callFn<{ message: string }>('briefing', { action: 'call_now' });
      setTimeout(loadCalls, 4000);
      return r.message;
    });

  return (
    <View style={{ gap: 12 }}>
      <Small>Zolo&apos;s AI assistant calls you for about a minute: what&apos;s due, what&apos;s clashing, and anything important. It never reads out grades, money or health details.</Small>

      {!verified ? (
        <Card style={{ gap: 10 }}>
          <H3>Verify your number</H3>
          <Field label="Mobile number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="+15065550142" hint="Include the country code. We'll text you a 6-digit code." />
          {codeSent ? (
            <>
              <Field label="Code from the text" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="123456" />
              <Button label="Verify" loading={busy === 'confirm'} disabled={code.length !== 6} onPress={confirm} />
              <Button label="Send a new code" kind="ghost" onPress={sendCode} />
            </>
          ) : (
            <Button label="Text me a code" icon="chatbubble" loading={busy === 'code'} onPress={sendCode} />
          )}
        </Card>
      ) : (
        <Card style={{ gap: 12 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <H3>Daily briefing call</H3>
              <Small>{profile?.briefing_phone} verified</Small>
            </View>
            <Switch value={on} onValueChange={toggle} disabled={busy === 'toggle'} trackColor={{ true: C.tealBtn, false: '#D5D8DF' }} accessibilityLabel="Daily briefing calls" />
          </Row>
          {!on && (
            <Pressable onPress={() => setAgreed(!agreed)} accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
              <Ionicons name={agreed ? 'checkbox' : 'square-outline'} size={24} color={C.teal} />
              <Small style={{ flex: 1, color: C.ink }}>{CONSENT_TEXT}</Small>
            </Pressable>
          )}
          {on && (
            <>
              <Select label="Call me at" value={profile?.briefing_time ?? '09:00'} options={CALL_TIMES} onChange={setTime} />
              <Small>
                Agreed {profile?.briefing_consent_at ? `${dayLabel(profile.briefing_consent_at)}, ${timeLabel(profile.briefing_consent_at)}` : ''}. Nothing to say? You&apos;ll get a &quot;you&apos;re all clear&quot; notification instead of a call.
              </Small>
              <Button label="Call me now" icon="call" kind="secondary" loading={busy === 'now'} onPress={callNow} />
            </>
          )}
        </Card>
      )}
      <ErrorNote message={error} />
      {note ? <Small style={{ color: C.teal, fontFamily: F.bold }}>{note}</Small> : null}

      <H3 style={{ marginTop: 6 }}>Call history</H3>
      {calls.length ? (
        calls.map((c) => {
          const s = STATUS[c.status] ?? STATUS.failed;
          return (
            <Card key={c.id} style={{ gap: 4, paddingVertical: 12 }}>
              <Row style={{ gap: 8 }}>
                <Ionicons name={s.icon} size={18} color={s.color} />
                <Body style={{ flex: 1, fontFamily: F.bold }}>{s.label}</Body>
                <Small>
                  {dayLabel(c.created_at)}, {timeLabel(c.created_at)}
                  {c.duration_s ? ` · ${Math.max(1, Math.round(c.duration_s / 60))} min` : ''}
                </Small>
              </Row>
              {c.summary ? <Small numberOfLines={3}>{c.summary}</Small> : null}
              {c.actions_taken ? <Small style={{ color: C.teal }}>{c.actions_taken}</Small> : null}
              {c.opt_out ? <Small style={{ color: C.red }}>You asked to stop calls on this one.</Small> : null}
            </Card>
          );
        })
      ) : (
        <Small>No briefing calls yet.</Small>
      )}
    </View>
  );
}
