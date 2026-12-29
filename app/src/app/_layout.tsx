import {
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/plus-jakarta-sans';
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { CelebrateProvider } from '@/components/motion';
import { AuthProvider, useAuth } from '@/lib/auth';
import { configError } from '@/lib/supabase';
import '@/lib/push';

SplashScreen.preventAutoHideAsync();

function Root() {
  const { loading } = useAuth();
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });
  const ready = fontsLoaded && !loading;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  // Tapping a Zolo notification opens the screen it's about.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const screen = r.notification.request.content.data?.screen;
      if (screen === 'zolo') router.navigate('/(tabs)/zolo');
      else if (screen === 'deadlines') router.navigate('/(tabs)/deadlines');
      else router.navigate('/(tabs)');
    });
    return () => sub.remove();
  }, []);

  if (!ready) return null;
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FFFFFF' } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="activity" options={{ presentation: 'modal' }} />
      </Stack>
    </>
  );
}

export default function Layout() {
  if (configError) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: '#FFFFFF' }}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: '#15142B', marginBottom: 12 }}>Zolo can&apos;t start</Text>
        <Text style={{ fontSize: 16, lineHeight: 24, color: '#4A5060', textAlign: 'center', maxWidth: 420 }}>{configError}</Text>
      </View>
    );
  }
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: Platform.OS === 'web' ? '#E9F6F1' : undefined }}>
      {/* On the web, keep the app at phone width and centred instead of stretching across a laptop screen. */}
      <View style={Platform.OS === 'web' ? { flex: 1, width: '100%', maxWidth: 460, alignSelf: 'center', backgroundColor: '#FFFFFF', overflow: 'hidden' } : { flex: 1 }}>
        <AuthProvider>
          <CelebrateProvider>
            <Root />
          </CelebrateProvider>
        </AuthProvider>
      </View>
    </GestureHandlerRootView>
  );
}
