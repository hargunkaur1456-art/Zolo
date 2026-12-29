import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Body, Card, Empty, H1, IconBadge, Row, Screen, Small } from '@/components/ui';
import { useZoloData } from '@/lib/data';
import { whenLabel } from '@/lib/format';
import { C } from '@/lib/theme';
import { ACT_ICON } from '@/lib/activityIcons';

export default function ActivityScreen() {
  const d = useZoloData();
  return (
    <Screen refreshing={d.refreshing} onRefresh={() => d.refresh()}>
      <Row style={{ justifyContent: 'space-between' }}>
        <H1>What Zolo did</H1>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.back()} hitSlop={12}>
          <Ionicons name="close" size={28} color={C.ink} />
        </Pressable>
      </Row>
      <Small style={{ marginTop: 4, marginBottom: 16 }}>Every clash found, draft written, call placed and approval, in order. This log can't be edited.</Small>
      <View style={{ gap: 10 }}>
        {d.activity.map((a) => (
          <Card key={a.id}>
            <Row style={{ alignItems: 'flex-start' }}>
              <IconBadge name={ACT_ICON[a.kind] ?? 'ellipse'} tint={a.kind === 'blocked' ? C.amber : C.mint} size={36} />
              <View style={{ flex: 1, gap: 2 }}>
                <Body>{a.title}</Body>
                {a.detail ? <Small numberOfLines={2}>{a.detail}</Small> : null}
                <Small>{whenLabel(a.created_at)}</Small>
              </View>
            </Row>
          </Card>
        ))}
        {!d.activity.length && !d.loading && <Empty title="Nothing yet" body="When Zolo does something for you, it shows up here." />}
      </View>
    </Screen>
  );
}
