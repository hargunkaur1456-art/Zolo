// Small, safe haptic helpers. Silent on the web and if the device can't do haptics.
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

const ok = Platform.OS === 'ios' || Platform.OS === 'android';
const run = (p: () => Promise<void>) => {
  if (ok) p().catch(() => undefined);
};

/** A light tap: buttons, cards, chips. */
export const tap = () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
/** A soft tick: switching tabs, picking an option. */
export const tick = () => run(() => Haptics.selectionAsync());
/** Real progress: a deadline done, a study block finished. */
export const success = () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
/** Something needs attention: a clash. */
export const warn = () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
