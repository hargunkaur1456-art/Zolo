// Zolo, alive: floats and breathes while idle, hops when something good happens,
// wiggles when tapped, changes pose with its mood, and talks in a speech bubble.
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { ZOLO, type ZoloPose } from '@/components/zoloArt';
import { tap } from '@/lib/haptics';
import { TAP_LINES } from '@/lib/mood';
import { C, F } from '@/lib/theme';

const SCENE: Partial<Record<ZoloPose, number>> = { sleep: 600 / 321, laptop: 573 / 408, ready: 660 / 426 };

export function Mascot({
  pose = 'happy',
  size = 120,
  say,
  bounceKey,
  bubble = 'right',
  tappable = true,
  style,
}: {
  pose?: ZoloPose;
  size?: number;
  /** What Zolo says (shown in a speech bubble). */
  say?: string | null;
  /** Change this to make Zolo hop (e.g. after a deadline is ticked off). */
  bounceKey?: string | number;
  /** Where the bubble goes relative to Zolo. */
  bubble?: 'right' | 'below' | 'none';
  tappable?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const float = useSharedValue(0);
  const hop = useSharedValue(0);
  const tilt = useSharedValue(0);
  const [tapLine, setTapLine] = useState<string | null>(null);
  const [taps, setTaps] = useState(0);

  // Idle: a slow float and a gentle breath.
  useEffect(() => {
    if (reduce) return;
    float.value = withRepeat(withSequence(withTiming(-2, { duration: 2600, easing: Easing.inOut(Easing.sin) }), withTiming(0, { duration: 2600, easing: Easing.inOut(Easing.sin) })), -1);
  }, [reduce, float]);

  // A small, quick hop when something good happens (not when the screen first loads).
  const [firstKey] = useState(bounceKey);
  useEffect(() => {
    if (bounceKey === undefined || bounceKey === firstKey || reduce) return;
    hop.value = withSequence(withTiming(-8, { duration: 140, easing: Easing.out(Easing.quad) }), withTiming(0, { duration: 200, easing: Easing.in(Easing.quad) }));
  }, [bounceKey, firstKey, reduce, hop]);

  const a = useAnimatedStyle(() => ({
    transform: [{ translateY: float.value + hop.value }, { rotate: `${tilt.value}deg` }],
  }));

  const onTap = () => {
    if (!tappable) return;
    tap();
    if (!reduce) tilt.set(withSequence(withTiming(-4, { duration: 90 }), withTiming(4, { duration: 120 }), withTiming(0, { duration: 110 })));
    setTaps((t) => t + 1);
    setTapLine(TAP_LINES[taps % TAP_LINES.length]);
  };

  // A tap line shows for a few seconds, then the mood line comes back.
  useEffect(() => {
    if (!tapLine) return;
    const id = setTimeout(() => setTapLine(null), 3500);
    return () => clearTimeout(id);
  }, [tapLine]);

  const aspect = SCENE[pose];
  const w = aspect ? size * 1.5 : size;
  const h = aspect ? w / aspect : size * 1.1;
  const line = tapLine ?? say;

  const body = (
    <Pressable onPress={onTap} accessibilityRole={tappable ? 'button' : 'image'} accessibilityLabel="Zolo, a plush pup in goggles and a green scarf" disabled={!tappable}>
      <Animated.View style={a}>
        <Animated.View key={pose} entering={reduce ? undefined : FadeIn.duration(300)}>
          <Image source={ZOLO[pose]} style={{ width: w, height: h, borderRadius: aspect ? 24 : 0 }} contentFit={aspect ? 'cover' : 'contain'} />
        </Animated.View>
      </Animated.View>
    </Pressable>
  );

  if (bubble === 'none' || !line) return <View style={style}>{body}</View>;

  const speech = (
    <Animated.View
      key={line}
      entering={reduce ? undefined : FadeIn.duration(220)}
      style={{
        backgroundColor: '#fff',
        borderRadius: 18,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderWidth: 1,
        borderColor: C.line,
        shadowColor: '#15142B',
        shadowOpacity: 0.08,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        maxWidth: bubble === 'below' ? 300 : undefined,
        flexShrink: 1,
      }}
      accessibilityLiveRegion="polite"
    >
      {/* the bubble's tail */}
      <View
        style={
          bubble === 'below'
            ? { position: 'absolute', top: -7, alignSelf: 'center', left: '50%', marginLeft: -7, width: 14, height: 14, backgroundColor: '#fff', borderLeftWidth: 1, borderTopWidth: 1, borderColor: C.line, transform: [{ rotate: '45deg' }] }
            : { position: 'absolute', left: -7, top: 18, width: 14, height: 14, backgroundColor: '#fff', borderLeftWidth: 1, borderBottomWidth: 1, borderColor: C.line, transform: [{ rotate: '45deg' }] }
        }
      />
      <Text style={{ fontFamily: F.semi, fontSize: 15, lineHeight: 21, color: C.ink }}>{line}</Text>
    </Animated.View>
  );

  return bubble === 'below' ? (
    <View style={[{ alignItems: 'center', gap: 14 }, style]}>
      {body}
      {speech}
    </View>
  ) : (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 14 }, style]}>
      {body}
      {speech}
    </View>
  );
}
