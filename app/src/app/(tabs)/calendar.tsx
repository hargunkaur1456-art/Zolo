import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Body, Button, Card, Chip, Empty, ErrorNote, H1, H3, Row, Screen, Small } from '@/components/ui';
import { useZoloData } from '@/lib/data';
import { DAY, sameDay, startOfDay, timeLabel } from '@/lib/format';
import { C, F, KIND_LABEL, KIND_TINT } from '@/lib/theme';

export default function CalendarScreen() {
  const d = useZoloData();
  const today = startOfDay(new Date());
  const [day, setDay] = useState(today);
  const days = Array.from({ length: 14 }, (_, i) => new Date(today.getTime() + i * DAY));

  const clashIds = new Set(d.conflicts.flatMap((c) => [c.event_a, c.event_b]));
  const list = d.events.filter((e) => sameDay(new Date(e.starts_at), day));
  const allDay = list.filter((e) => e.all_day);
  const timed = list.filter((e) => !e.all_day);
  const dayClashes = d.conflicts.filter((c) => sameDay(new Date(c.overlap_start), day));

  return (
    <Screen refreshing={d.refreshing} onRefresh={() => d.refresh(true)}>
      <H1>Calendar</H1>
      <Small style={{ marginTop: 4 }}>From your phone's calendars. Pull down to sync.</Small>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 16, marginHorizontal: -20 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}>
        {days.map((x) => {
          const on = sameDay(x, day);
          const hasClash = d.conflicts.some((c) => sameDay(new Date(c.overlap_start), x));
          return (
            <Pressable
              key={x.toISOString()}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={x.toDateString() + (hasClash ? ', has a clash' : '')}
              onPress={() => setDay(x)}
              style={{ width: 50, alignItems: 'center', paddingVertical: 8, borderRadius: 16, backgroundColor: on ? C.teal : '#F6F7F9' }}
            >
              <Text style={{ fontFamily: F.semi, fontSize: 12, color: on ? '#fff' : C.muted }}>{x.toLocaleDateString('en-CA', { weekday: 'narrow' })}</Text>
              <Text style={{ fontFamily: F.heavy, fontSize: 17, color: on ? '#fff' : C.ink }}>{x.getDate()}</Text>
              <View style={{ width: 6, height: 6, borderRadius: 3, marginTop: 2, backgroundColor: hasClash ? C.red : 'transparent' }} />
            </Pressable>
          );
        })}
      </ScrollView>

      <Row style={{ flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        {(['work', 'sport', 'school', 'other'] as const).map((k) => (
          <Chip key={k} label={KIND_LABEL[k]} tint={KIND_TINT[k]} />
        ))}
      </Row>
      <ErrorNote message={d.error} />

      {dayClashes.map((c) => (
        <Card key={c.id} tint={C.pink[0]} style={{ marginTop: 16, gap: 10 }}>
          <H3>
            {c.a?.title ?? 'An event'} overlaps {c.b?.title ?? 'another event'}
          </H3>
          <Small>
            {timeLabel(c.overlap_start)} – {timeLabel(c.overlap_end)}
          </Small>
          <Button label="Sort it out with Zolo" kind="secondary" icon="chatbubble-ellipses" onPress={() => router.navigate('/(tabs)/zolo')} />
        </Card>
      ))}

      <View style={{ marginTop: 18, gap: 10 }}>
        {allDay.map((e) => (
          <Card key={e.id} tint={KIND_TINT[e.kind][0]} style={{ paddingVertical: 10 }}>
            <Small style={{ fontFamily: F.bold, color: KIND_TINT[e.kind][1] }}>All day</Small>
            <H3 numberOfLines={1}>{e.title}</H3>
          </Card>
        ))}
        {timed.map((e) => (
          <Row key={e.id} style={{ alignItems: 'stretch' }}>
            <View style={{ width: 66, paddingTop: 12 }}>
              <Small style={{ fontFamily: F.bold, color: C.ink }}>{timeLabel(e.starts_at)}</Small>
              <Small>{timeLabel(e.ends_at)}</Small>
            </View>
            <Card
              tint={KIND_TINT[e.kind][0]}
              style={[{ flex: 1, borderLeftWidth: 4, borderLeftColor: KIND_TINT[e.kind][1] }, clashIds.has(e.id) && { borderColor: C.red, borderWidth: 2, borderLeftWidth: 4 }]}
            >
              <H3 numberOfLines={2}>{e.title}</H3>
              <Small>
                {KIND_LABEL[e.kind]}
                {e.calendar_name ? ` · ${e.calendar_name}` : ''}
              </Small>
              {clashIds.has(e.id) && <Small style={{ color: C.red, fontFamily: F.bold, marginTop: 4 }}>Clashes with another event</Small>}
            </Card>
          </Row>
        ))}
        {!list.length && !d.loading && <Empty pose="sleep" title="A free day" body="Nothing on your calendars. Rest counts as training too." />}
      </View>
      {!d.events.length && !d.loading && (
        <Card style={{ marginTop: 10 }}>
          <Body>No events synced yet. Check your calendar choices in Settings, then pull down to sync.</Body>
        </Card>
      )}
    </Screen>
  );
}
