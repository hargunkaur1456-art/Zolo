import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import type { ComponentProps, ReactNode, Ref } from 'react';
import { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Mascot } from '@/components/Mascot';
import { ZOLO, type ZoloPose } from '@/components/zoloArt';
import { Pressy } from '@/components/motion';
import { tick } from '@/lib/haptics';
import { C, F } from '@/lib/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export { ZOLO, type ZoloPose } from '@/components/zoloArt';

// Poses other than "happy" are illustrated scenes, so they show as rounded cards.
const SCENE_ASPECT: Partial<Record<keyof typeof ZOLO, number>> = { sleep: 600 / 321, laptop: 573 / 408, ready: 660 / 426 };


export function Zolo({ pose = 'happy', size = 120, style }: { pose?: ZoloPose; size?: number; style?: StyleProp<ViewStyle> }) {
  const aspect = SCENE_ASPECT[pose];
  const w = aspect ? size * 1.5 : size;
  const h = aspect ? w / aspect : size * 1.1;
  return (
    <View style={style} accessible accessibilityLabel="Zolo, a plush pup in goggles and a green scarf">
      <Image source={ZOLO[pose]} style={{ width: w, height: h, borderRadius: aspect ? 24 : 0 }} contentFit={aspect ? 'cover' : 'contain'} />
    </View>
  );
}

type TProps = { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number };
export const H1 = ({ children, style }: TProps) => <Text style={[s.h1, style]}>{children}</Text>;
export const H2 = ({ children, style }: TProps) => <Text style={[s.h2, style]}>{children}</Text>;
export const H3 = ({ children, style, numberOfLines }: TProps) => <Text numberOfLines={numberOfLines} style={[s.h3, style]}>{children}</Text>;
export const Body = ({ children, style, numberOfLines }: TProps) => <Text numberOfLines={numberOfLines} style={[s.body, style]}>{children}</Text>;
export const Small = ({ children, style, numberOfLines }: TProps) => <Text numberOfLines={numberOfLines} style={[s.small, style]}>{children}</Text>;

export function Screen({
  children,
  scroll = true,
  refreshing,
  onRefresh,
  pastel = false,
  padded = true,
  scrollRef,
}: {
  children: ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  pastel?: boolean;
  padded?: boolean;
  /** Lets a screen scroll itself, e.g. the chat jumping to the newest message. */
  scrollRef?: Ref<ScrollViewInstance>;
}) {
  const inner = padded ? s.pad : undefined;
  return (
    <SafeAreaView style={[s.screen, pastel && { backgroundColor: C.paper }]} edges={['top', 'left', 'right']}>
      {pastel && <Blobs />}
      {scroll ? (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[inner, { paddingBottom: 40 }]}
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.teal} /> : undefined}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, inner]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

/** Soft pastel shapes, only for welcome and onboarding. */
function Blobs() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[s.blob, { backgroundColor: '#DDF6EE', width: 260, height: 260, top: -80, right: -90 }]} />
      <View style={[s.blob, { backgroundColor: '#FDE6E8', width: 200, height: 200, top: 260, left: -110 }]} />
      <View style={[s.blob, { backgroundColor: '#EFE7FB', width: 220, height: 220, bottom: -70, right: -60 }]} />
    </View>
  );
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  loading,
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const bg = kind === 'primary' ? C.tealBtn : kind === 'secondary' ? C.tealSoft : kind === 'danger' ? '#FDE6E8' : 'transparent';
  const fg = kind === 'primary' ? '#fff' : kind === 'danger' ? C.red : C.teal;
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading }}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled || loading}
      haptic={!disabled && !loading}
      style={[s.btn, { backgroundColor: bg, opacity: disabled ? 0.45 : 1 }, kind === 'primary' && !disabled ? s.btnShadow : null, style]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={20} color={fg} />}
          <Text style={[s.btnText, { color: fg }]}>{label}</Text>
        </>
      )}
    </Pressy>
  );
}

export function Card({ children, tint, style, onPress }: { children: ReactNode; tint?: string; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const body = <View style={[s.card, tint ? { backgroundColor: tint, borderColor: tint } : null, style]}>{children}</View>;
  return onPress ? (
    <Pressy accessibilityRole="button" onPress={onPress} scaleTo={0.98}>
      {body}
    </Pressy>
  ) : (
    body
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon,
  tint,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: IconName;
  tint?: readonly [string, string];
}) {
  const [bg, fg] = selected ? [C.teal, '#fff'] : tint ?? ['#F3F4F7', C.ink];
  return (
    <Pressy
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityState={{ selected: !!selected }}
      onPress={() => {
        tick();
        onPress?.();
      }}
      haptic={false}
      disabled={!onPress}
      scaleTo={0.93}
      style={[s.chip, { backgroundColor: bg }]}
    >
      {icon && <Ionicons name={icon} size={16} color={fg} />}
      <Text style={[s.chipText, { color: fg }]}>{label}</Text>
    </Pressy>
  );
}

export function IconBadge({ name, tint, size = 40 }: { name: IconName; tint: readonly [string, string]; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 3, backgroundColor: tint[0], alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={name} size={size * 0.5} color={tint[1]} />
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor={C.dim} style={s.input} accessibilityLabel={label} {...props} />
      {hint ? <Small>{hint}</Small> : null}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 12 }, style]}>{children}</View>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: { label: string; onPress: () => void } }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: 26, marginBottom: 12 }}>
      <H3>{children}</H3>
      {action && (
        <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={10}>
          <Text style={[s.small, { color: C.teal, fontFamily: F.bold }]}>{action.label}</Text>
        </Pressable>
      )}
    </Row>
  );
}

export function Empty({ title, body, pose = 'happy' }: { title: string; body: string; pose?: ZoloPose }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 28, gap: 8 }}>
      <Mascot pose={pose} size={110} bubble="none" />
      <H3 style={{ textAlign: 'center' }}>{title}</H3>
      <Body style={{ textAlign: 'center', color: C.muted, maxWidth: 280 }}>{body}</Body>
    </View>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Row style={s.err} >
      <Ionicons name="alert-circle" size={18} color={C.red} />
      <Small style={{ color: C.red, flex: 1 }}>{message}</Small>
    </Row>
  );
}

/** A dropdown: shows the chosen option, and opens a list to pick from. */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  placeholder = 'Choose',
  style,
}: {
  value: T | undefined;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current?.label ?? placeholder}`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [s.select, { opacity: pressed ? 0.8 : 1 }, style]}
      >
        <Text style={[s.selectText, !current && { color: C.dim }]} numberOfLines={1}>
          {current?.label ?? placeholder}
        </Text>
        <Ionicons name="chevron-down" size={16} color={C.muted} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={s.scrim} onPress={() => setOpen(false)} accessibilityLabel="Close">
          <Pressable style={s.sheet} onPress={() => null}>
            <Text style={[s.h3, { marginBottom: 8 }]}>{label}</Text>
            <FlatList
              data={options}
              keyExtractor={(o) => o.value}
              initialScrollIndex={index > 3 ? index - 2 : 0}
              getItemLayout={(_, i) => ({ length: 50, offset: 50 * i, index: i })}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: item.value === value }}
                  onPress={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                  style={[s.option, item.value === value && { backgroundColor: C.tealSoft }]}
                >
                  <Text style={[s.body, item.value === value && { color: C.teal, fontFamily: F.bold }]}>{item.label}</Text>
                  {item.value === value && <Ionicons name="checkmark" size={20} color={C.teal} />}
                </Pressable>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/** Small +/- control for times like "04:50", in 10-minute steps. */
export function TimeStepper({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [h, m] = value.split(':').map(Number);
  const shift = (delta: number) => {
    const t = (((h * 60 + m + delta) % 1440) + 1440) % 1440;
    onChange(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  };
  const d = new Date();
  d.setHours(h, m, 0, 0);
  const shown = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <View>
        <Small>{label}</Small>
        <Text style={[s.h2, { fontSize: 26 }]}>{shown}</Text>
      </View>
      <Row>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} earlier`} onPress={() => shift(-10)} style={s.step}>
          <Ionicons name="remove" size={22} color={C.teal} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} later`} onPress={() => shift(10)} style={s.step}>
          <Ionicons name="add" size={22} color={C.teal} />
        </Pressable>
      </Row>
    </Card>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  pad: { paddingHorizontal: 20, paddingTop: 8 },
  blob: { position: 'absolute', borderRadius: 999, opacity: 0.9 },
  h1: { fontFamily: F.heavy, fontSize: 32, lineHeight: 38, color: C.ink, letterSpacing: -0.5 },
  h2: { fontFamily: F.heavy, fontSize: 24, lineHeight: 30, color: C.ink, letterSpacing: -0.3 },
  h3: { fontFamily: F.bold, fontSize: 18, lineHeight: 24, color: C.ink },
  body: { fontFamily: F.medium, fontSize: 16, lineHeight: 23, color: C.ink },
  small: { fontFamily: F.medium, fontSize: 14, lineHeight: 19, color: C.muted },
  label: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  btn: { minHeight: 54, borderRadius: 18, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnText: { fontFamily: F.bold, fontSize: 17 },
  btnShadow: { shadowColor: '#0F9C92', shadowOpacity: 0.28, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  card: { backgroundColor: C.bg, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: C.line },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, minHeight: 40 },
  chipText: { fontFamily: F.semi, fontSize: 15 },
  input: { fontFamily: F.medium, fontSize: 16, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 14, backgroundColor: C.bg },
  err: { backgroundColor: '#FDECEC', padding: 12, borderRadius: 12, marginTop: 12, alignItems: 'flex-start' },
  step: { width: 44, height: 44, borderRadius: 14, backgroundColor: C.tealSoft, alignItems: 'center', justifyContent: 'center' },
  select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, minHeight: 46, paddingHorizontal: 12, borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.bg },
  selectText: { fontFamily: F.semi, fontSize: 15, color: C.ink, flexShrink: 1 },
  scrim: { flex: 1, backgroundColor: 'rgba(21,20,43,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 36, maxHeight: '60%' },
  option: { height: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, borderRadius: 12 },
});
