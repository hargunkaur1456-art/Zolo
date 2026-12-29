import { Ionicons } from '@expo/vector-icons';
import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import type { ColorValue } from 'react-native';
import { useAuth } from '@/lib/auth';
import { tick } from '@/lib/haptics';
import { C, F } from '@/lib/theme';

const icon =
  (name: keyof typeof Ionicons.glyphMap) =>
  ({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) => (
    <Ionicons name={(focused ? name : `${name}-outline`) as keyof typeof Ionicons.glyphMap} size={size} color={color as string} />
  );

export default function TabsLayout() {
  const { session, profile } = useAuth();
  if (!session) return <Redirect href="/sign-in" />;
  if (profile && !profile.onboarded) return <Redirect href="/onboarding" />;

  return (
    <Tabs
      screenListeners={{ tabPress: () => tick() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.teal,
        tabBarInactiveTintColor: '#8A8F9C',
        tabBarLabelStyle: { fontFamily: F.semi, fontSize: 12 },
        tabBarStyle: { borderTopColor: C.line, backgroundColor: '#fff', height: 86, paddingTop: 6 },
        sceneStyle: { backgroundColor: '#fff' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar', tabBarIcon: icon('calendar') }} />
      <Tabs.Screen name="zolo" options={{ title: 'Zolo', tabBarIcon: icon('chatbubble-ellipses') }} />
      <Tabs.Screen name="deadlines" options={{ title: 'Deadlines', tabBarIcon: icon('document-text') }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: icon('settings') }} />
    </Tabs>
  );
}
