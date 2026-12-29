// Connect shift apps by pasting their calendar link. Used in onboarding and Settings.
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Body, Button, Card, Chip, ErrorNote, Field, H3, Row, Small } from '@/components/ui';
import { addShiftFeed, APPS, linkSteps, listShiftFeeds, removeShiftFeed, type FeedCategory, type ShiftFeed } from '@/lib/feeds';
import { supabaseUrl } from '@/lib/supabase';
import { whenLabel } from '@/lib/format';
import { C, F } from '@/lib/theme';

const WHAT: Record<FeedCategory, { one: string; many: string }> = {
  shift: { one: 'upcoming shift', many: 'upcoming shifts' },
  school: { one: 'due date or class', many: 'due dates and classes' },
  team: { one: 'practice or game', many: 'practices and games' },
  personal: { one: 'upcoming event', many: 'upcoming events' },
};

/** Paste-a-calendar-link cards for the given apps. Works for shift, school and team apps. */
export function ShiftLinks({ apps, category = 'shift' }: { apps: string[]; category?: FeedCategory }) {
  const [feeds, setFeeds] = useState<ShiftFeed[] | null>(null);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = () =>
    listShiftFeeds()
      .then((f) => {
        setFeeds(f);
        setLoadError(null);
      })
      .catch((e: Error) => {
        setFeeds([]);
        setLoadError(e.message);
      });

  useEffect(() => {
    load();
  }, []);

  // Apps the student picked, plus any app they've already connected.
  const mine = (feeds ?? []).filter((f) => (f.category ?? 'shift') === category);
  const shown = [...new Set([...apps.map((a) => (a === 'Other' ? 'Other shift app' : a)), ...mine.map((f) => f.app)])];

  const connect = async (app: string) => {
    setBusy(app);
    setErrors((e) => ({ ...e, [app]: null }));
    try {
      await addShiftFeed(app, links[app] ?? '', category);
      setLinks((l) => ({ ...l, [app]: '' }));
      await load();
    } catch (e) {
      setErrors((x) => ({ ...x, [app]: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (feed: ShiftFeed) => {
    setBusy(feed.id);
    try {
      await removeShiftFeed(feed.id);
      await load();
    } catch (e) {
      setErrors((x) => ({ ...x, [feed.app]: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      {shown.map((app) => {
        const connected = mine.filter((f) => f.app === app);
        return (
          <Card key={app} tint={connected.length ? C.mint[0] : C.peach[0]} style={{ gap: 10 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <H3>{connected.length ? app : `Connect ${app}`}</H3>
              {connected.length > 0 && (
                <Row style={{ gap: 4 }}>
                  <Ionicons name="checkmark-circle" size={18} color={C.teal} />
                  <Small style={{ color: C.teal, fontFamily: F.bold }}>Connected</Small>
                </Row>
              )}
            </Row>

            {connected.map((f) => (
              <Row key={f.id} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  {f.last_error ? (
                    <Small style={{ color: C.red }}>{f.last_error}</Small>
                  ) : (
                    <Body>
                      {f.event_count} {f.event_count === 1 ? WHAT[category].one : WHAT[category].many}
                    </Body>
                  )}
                  {f.last_synced_at && <Small>Updated {whenLabel(f.last_synced_at)}. I check every 15 minutes.</Small>}
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Disconnect ${app}`} onPress={() => remove(f)} disabled={busy === f.id} hitSlop={10}>
                  <Small style={{ color: C.red, fontFamily: F.bold }}>{busy === f.id ? 'Removing…' : 'Disconnect'}</Small>
                </Pressable>
              </Row>
            ))}

            {!connected.length && (
              <>
                <View style={{ gap: 6 }}>
                  {linkSteps(app).steps.map((step, i) => (
                    <Row key={i} style={{ gap: 10, alignItems: 'flex-start' }}>
                      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: C.teal, alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
                        <Small style={{ color: '#fff', fontFamily: F.bold, fontSize: 12, lineHeight: 16 }}>{i + 1}</Small>
                      </View>
                      <Body style={{ flex: 1 }}>{step}</Body>
                    </Row>
                  ))}
                </View>
                {linkSteps(app).note && (
                  <Row style={{ gap: 6, alignItems: 'flex-start' }}>
                    <Ionicons name="information-circle" size={18} color={C.peach[1]} />
                    <Small style={{ flex: 1, color: C.peach[1] }}>{linkSteps(app).note}</Small>
                  </Row>
                )}
                <Field
                  label="Calendar link"
                  value={links[app] ?? ''}
                  onChangeText={(t) => setLinks((l) => ({ ...l, [app]: t }))}
                  placeholder="webcal://…"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  textContentType="URL"
                />
                {__DEV__ && (
                  <Button
                    label="Use the demo calendar (testing)"
                    kind="ghost"
                    onPress={() => setLinks((l) => ({ ...l, [app]: `${supabaseUrl}/functions/v1/demo-calendar?type=${category}` }))}
                  />
                )}
                <Button
                  label={`Connect ${app}`}
                  icon="link"
                  loading={busy === app}
                  disabled={!(links[app] ?? '').trim()}
                  onPress={() => connect(app)}
                />
              </>
            )}
            <ErrorNote message={errors[app] ?? null} />
          </Card>
        );
      })}
      <ErrorNote message={loadError} />
      <Small>Your link stays private. I only read your {WHAT[category].many} from it, and you can disconnect any time.</Small>
    </View>
  );
}

/** Pick which app you use (e.g. Brightspace or Canvas), then connect it. Shows already-connected apps too. */
export function ConnectSection({ category, intro }: { category: FeedCategory; intro?: string }) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (a: string) => setPicked((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]));
  return (
    <View style={{ gap: 12 }}>
      {intro ? <Small>{intro}</Small> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {APPS[category].map((a) => (
          <Chip key={a} label={a} selected={picked.includes(a)} onPress={() => toggle(a)} />
        ))}
      </View>
      <ShiftLinks apps={picked} category={category} />
    </View>
  );
}
