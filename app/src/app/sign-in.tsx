import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { Mascot } from '@/components/Mascot';
import { Body, Button, ErrorNote, Field, H1, Screen, Small } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { C } from '@/lib/theme';

export default function SignIn() {
  // Dev only: /sign-in?preview=code shows the code screen without sending an email (for screenshots).
  const { preview } = useLocalSearchParams<{ preview?: string }>();
  const showCode = __DEV__ && preview === 'code';
  const [email, setEmail] = useState(showCode ? 'chloe.nguyen@example.ca' : '');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(showCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendCode = async () => {
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address.');
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim().toLowerCase() });
    setBusy(false);
    if (error) return setError(error.message);
    setSent(true);
  };

  // Development only: sign in to a demo account with a password, so testing doesn't need an email.
  const demoEmail = process.env.EXPO_PUBLIC_DEMO_EMAIL;
  const demoPassword = process.env.EXPO_PUBLIC_DEMO_PASSWORD;
  // Dev builds, plus the internal "preview" build for demos (EXPO_PUBLIC_SHOW_DEMO=1 in eas.json). Never in production.
  const showDemo = (__DEV__ || process.env.EXPO_PUBLIC_SHOW_DEMO === '1') && !!demoEmail && !!demoPassword && !preview; // hidden in screenshot previews
  const signInDemo = async () => {
    if (!demoEmail || !demoPassword) return;
    setError(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: demoEmail, password: demoPassword });
    setBusy(false);
    if (error) return setError(`Demo sign-in failed: ${error.message}`);
    router.replace('/');
  };

  // A fresh guest account (Supabase anonymous sign-in): no email needed, and it goes through onboarding
  // like any new student. Needs "Allow anonymous sign-ins" switched on in the Supabase dashboard.
  const tryAsGuest = async () => {
    setError(null);
    setBusy(true);
    const { error } = await supabase.auth.signInAnonymously();
    setBusy(false);
    if (error) {
      return setError(/anonymous/i.test(error.message) ? "Guest sign-in isn't switched on yet. Use your email instead." : `Couldn't start a guest account: ${error.message}`);
    }
    router.replace('/');
  };

  const verify = async () => {
    setError(null);
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (error) return setError("That code didn't work. Check it, or send a new one.");
    router.replace('/');
  };

  return (
    <Screen pastel>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ alignItems: 'center', marginTop: 24 }}>
          <Mascot
            pose={sent ? 'laptop' : 'happy'}
            size={sent ? 120 : 160}
            bubble="below"
            bounceKey={sent ? 'sent' : 'hi'}
            say={sent ? 'Check your email! The code is on its way.' : 'Hi! Ready to get your week sorted?'}
          />
        </View>
        <H1 style={{ textAlign: 'center', marginTop: 12 }}>{sent ? 'Check your email' : 'Sign in to Zolo'}</H1>
        <Body style={{ textAlign: 'center', color: C.muted, marginTop: 8, marginBottom: 28 }}>
          {sent ? `We sent a 6-digit code to ${email.trim()}.` : "No password needed. We'll email you a code."}
        </Body>
        <View style={{ gap: 16 }}>
          {!sent ? (
            <>
              <Field label="School or personal email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="you@umoncton.ca" />
              <Button label="Send code" onPress={sendCode} loading={busy} />
              <Button label="Try Zolo as a new student" kind="secondary" icon="sparkles" onPress={tryAsGuest} loading={busy} />
              {showDemo && <Button label="Use demo account" kind="secondary" icon="flask" onPress={signInDemo} loading={busy} />}
            </>
          ) : (
            <>
              <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} placeholder="123456" />
              <Button label="Sign in" onPress={verify} loading={busy} disabled={code.trim().length < 6} />
              <Button label="Use a different email" kind="ghost" onPress={() => { setSent(false); setCode(''); }} />
            </>
          )}
          <ErrorNote message={error} />
          <Small style={{ textAlign: 'center' }}>Zolo always asks before it sends anything for you.</Small>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}
