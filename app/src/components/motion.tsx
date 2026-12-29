// Motion building blocks: springy presses, staggered entrances, confetti for real progress,
// typing dots and a progress ring. Everything calms down when "Reduce Motion" is on.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { success, tap } from '@/lib/haptics';
import { C } from '@/lib/theme';

// ---------------------------------------------------------------- Pressy

/** A Pressable that springs down a little when pressed (and gives a light haptic tap). */
export function Pressy({
  children,
  style,
  scaleTo = 0.97,
  haptic = true,
  onPress,
  disabled,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; scaleTo?: number; haptic?: boolean; children: ReactNode }) {
  const s = useSharedValue(1);
  const reduce = useReducedMotion();
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Pressable
      {...rest}
      disabled={disabled}
      onPressIn={(e) => {
        if (!reduce) s.set(withTiming(scaleTo, { duration: 90 }));
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        s.set(withTiming(1, { duration: 140 }));
        rest.onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic) tap();
        onPress?.(e);
      }}
    >
      <Animated.View style={[style, a]}>{children}</Animated.View>
    </Pressable>
  );
}

// ---------------------------------------------------------------- Appear

/** Fades content in softly (a touch later for later items). No bounce. */
export function Appear({ index = 0, children, style }: { index?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduce = useReducedMotion();
  return (
    <Animated.View style={style} entering={reduce ? undefined : FadeIn.delay(Math.min(index, 4) * 40).duration(220)}>
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------- Progress

/** A bar that fills smoothly to `value` (0..1). */
export function ProgressBar({ value, color = C.tealBtn, height = 8 }: { value: number; color?: string; height?: number }) {
  const w = useSharedValue(0);
  useEffect(() => {
    w.value = withTiming(Math.max(0, Math.min(1, value)), { duration: 700, easing: Easing.out(Easing.cubic) });
  }, [value, w]);
  const a = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }));
  return (
    <View style={{ height, backgroundColor: '#F1F2F5', borderRadius: 99, overflow: 'hidden' }}>
      <Animated.View style={[{ height, borderRadius: 99, backgroundColor: color }, a]} />
    </View>
  );
}

const ACircle = Animated.createAnimatedComponent(Circle);

/** A ring that fills smoothly to `value` (0..1), with anything you like in the middle. */
export function ProgressRing({ value, size = 92, stroke = 10, color = C.tealBtn, children }: { value: number; size?: number; stroke?: number; color?: string; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withTiming(Math.max(0, Math.min(1, value)), { duration: 900, easing: Easing.out(Easing.cubic) });
  }, [value, p]);
  const props = useAnimatedProps(() => ({ strokeDashoffset: len * (1 - p.value) }));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="#EEF0F4" strokeWidth={stroke} fill="none" />
        <ACircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${len} ${len}`}
          animatedProps={props}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------- Typing dots

function Dot({ delay }: { delay: number }) {
  const y = useSharedValue(0);
  useEffect(() => {
    y.value = withDelay(delay, withRepeat(withSequence(withTiming(-5, { duration: 260 }), withTiming(0, { duration: 260 })), -1));
  }, [delay, y]);
  const a = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.muted }, a]} />;
}

/** "Zolo is typing" dots. */
export function TypingDots() {
  return (
    <View style={{ flexDirection: 'row', gap: 5, paddingVertical: 6, paddingHorizontal: 4 }} accessibilityLabel="Typing">
      <Dot delay={0} />
      <Dot delay={130} />
      <Dot delay={260} />
    </View>
  );
}

// ---------------------------------------------------------------- Confetti

const COLORS = [C.tealBtn, '#FFC845', '#FF8FA3', '#7A9CFF', '#B08CFF', '#5ED3B8'];

type Piece = { id: number; x: number; dx: number; dy: number; rot: number; color: string; w: number; h: number; delay: number };

function ConfettiPiece({ p, onDone }: { p: Piece; onDone?: () => void }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(p.delay, withTiming(1, { duration: 1500, easing: Easing.out(Easing.quad) }));
    const id = setTimeout(() => onDone?.(), 1700 + p.delay);
    return () => clearTimeout(id);
  }, [p.delay, t, onDone]);
  const a = useAnimatedStyle(() => {
    const k = t.value;
    // Shoot up, then fall with gravity.
    const y = p.dy * k + 900 * k * k;
    return {
      opacity: k < 0.85 ? 1 : (1 - k) / 0.15,
      transform: [{ translateX: p.dx * k }, { translateY: y }, { rotate: `${p.rot * k}deg` }],
    };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: p.x, top: 0, width: p.w, height: p.h, borderRadius: 2, backgroundColor: p.color }, a]} />;
}

const Celebrate = createContext<(origin?: { x: number; y: number }) => void>(() => undefined);

/** Wrap the app once. Then `useCelebrate()()` bursts confetti and gives a success haptic. */
export function CelebrateProvider({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  const [burst, setBurst] = useState<{ key: number; y: number; pieces: Piece[] } | null>(null);
  const celebrate = useCallback(
    (origin?: { x: number; y: number }) => {
      success();
      if (reduce) return;
      const cx = origin?.x ?? 200;
      const pieces: Piece[] = Array.from({ length: 34 }, (_, i) => ({
        id: i,
        x: cx + (Math.random() - 0.5) * 40,
        dx: (Math.random() - 0.5) * 520,
        dy: -380 - Math.random() * 320,
        rot: (Math.random() - 0.5) * 900,
        color: COLORS[i % COLORS.length],
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 8,
        delay: Math.random() * 120,
      }));
      setBurst({ key: Date.now(), y: origin?.y ?? 360, pieces });
    },
    [reduce],
  );
  const clear = useCallback(() => setBurst(null), []);
  return (
    <Celebrate.Provider value={celebrate}>
      {children}
      {burst && (
        <View key={burst.key} pointerEvents="none" style={[StyleSheet.absoluteFill, { top: burst.y }]}>
          {burst.pieces.map((p, i) => (
            <ConfettiPiece key={p.id} p={p} onDone={i === 0 ? clear : undefined} />
          ))}
        </View>
      )}
    </Celebrate.Provider>
  );
}

export function useCelebrate() {
  return useContext(Celebrate);
}
