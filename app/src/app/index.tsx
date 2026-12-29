import { Redirect } from 'expo-router';
import { useAuth } from '@/lib/auth';

export default function Index() {
  const { session, profile } = useAuth();
  if (!session) return <Redirect href="/sign-in" />;
  if (!profile) return null; // profile is loading
  return <Redirect href={profile.onboarded ? '/(tabs)' : '/onboarding'} />;
}
