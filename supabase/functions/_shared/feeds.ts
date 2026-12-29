// Fetches calendar links (shift apps, school systems, team apps) and mirrors them into events and deadlines.
// Used by the `feeds` function (when a student adds a link) and by `scan` (every 15 minutes).

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { mapFeedEvent, type Category } from "./feedmap.ts";
import { normalizeFeedUrl, parseIcs } from "./ical.ts";
import { DAY } from "./time.ts";

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export interface ShiftFeed {
  id: string;
  user_id: string;
  app: string;
  url: string;
  category?: Category;
}

/** Downloads a calendar link. Redirects are followed by hand so every hop is checked again. */
export async function fetchFeed(raw: string): Promise<string> {
  let url = normalizeFeedUrl(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { Accept: "text/calendar, */*" } });
    } catch {
      throw new Error("Couldn't reach that link. Check it's right and try again.");
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel();
      if (!next) break;
      url = normalizeFeedUrl(new URL(next, url).toString());
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      await res.body?.cancel();
      throw new Error("That link has expired or was turned off. Copy a fresh one from your shift app.");
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Your shift app didn't answer (error ${res.status}). Try again later.`);
    }
    return await readCapped(res);
  }
  throw new Error("That link keeps redirecting. Copy the calendar link again from your shift app.");
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("That calendar is too big to read. Check it's your personal shift link.");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * Reads one link and mirrors it: shifts and practices into events (next 30 days); for school
 * calendars, due items into deadlines (next 120 days) and class sessions into events.
 * Returns how many items it found.
 */
export async function syncFeed(db: SupabaseClient, feed: ShiftFeed, timezone: string, text?: string): Promise<number> {
  const calendarId = `feed:${feed.id}`;
  const category: Category = feed.category ?? "shift";
  const from = new Date(Date.now() - DAY);
  const eventsTo = new Date(Date.now() + 30 * DAY);
  const deadlinesTo = new Date(Date.now() + 120 * DAY);
  try {
    const items = parseIcs(text ?? (await fetchFeed(feed.url)), { from, to: deadlinesTo, timezone });
    const now = new Date().toISOString();
    const eventRows: Record<string, unknown>[] = [];
    const deadlineRows: Record<string, unknown>[] = [];
    for (const it of items) {
      for (const m of mapFeedEvent(it, category)) {
      if (m.type === "deadline") {
        if (m.due < new Date()) continue; // already past
        deadlineRows.push({
          user_id: feed.user_id,
          source_key: `${calendarId}:${it.uid}`,
          title: m.title.slice(0, 200),
          course: m.course,
          due_at: m.due.toISOString(),
          kind: m.kind,
          stakes: m.stakes,
        });
      } else if (it.start < eventsTo) {
        eventRows.push({
          user_id: feed.user_id,
          source_id: `${calendarId}:${it.uid}:${it.start.toISOString()}`,
          calendar_id: calendarId,
          calendar_name: feed.app,
          title: m.title,
          starts_at: it.start.toISOString(),
          ends_at: it.end.toISOString(),
          all_day: it.allDay,
          kind: m.kind,
          updated_at: now,
        });
      }
      }
    }

    for (let i = 0; i < eventRows.length; i += 200) {
      const { error } = await db.from("events").upsert(eventRows.slice(i, i + 200), { onConflict: "user_id,source_id" });
      if (error) throw error;
    }
    // Deadlines: update title and date if the prof changed them, but never reopen one the student ticked off.
    for (let i = 0; i < deadlineRows.length; i += 200) {
      const { error } = await db.from("deadlines").upsert(deadlineRows.slice(i, i + 200), { onConflict: "user_id,source_key" });
      if (error) throw error;
    }

    // Drop anything removed or moved in the source calendar.
    const keepEvents = new Set(eventRows.map((r) => r.source_id as string));
    const { data: existing } = await db.from("events").select("id, source_id").eq("user_id", feed.user_id)
      .eq("calendar_id", calendarId).gte("starts_at", from.toISOString()).lte("starts_at", eventsTo.toISOString());
    const staleEvents = (existing ?? []).filter((e) => !keepEvents.has(e.source_id)).map((e) => e.id);
    if (staleEvents.length) await db.from("events").delete().in("id", staleEvents);

    const keepDeadlines = new Set(deadlineRows.map((r) => r.source_key as string));
    const { data: oldDeadlines } = await db.from("deadlines").select("id, source_key").eq("user_id", feed.user_id)
      .like("source_key", `${calendarId}:%`).gte("due_at", new Date().toISOString());
    const staleDeadlines = (oldDeadlines ?? []).filter((d) => !keepDeadlines.has(d.source_key)).map((d) => d.id);
    if (staleDeadlines.length) await db.from("deadlines").delete().in("id", staleDeadlines);

    const count = eventRows.length + deadlineRows.length;
    await db.from("shift_feeds").update({ event_count: count, last_synced_at: now, last_error: null }).eq("id", feed.id);
    return count;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Couldn't read that link.";
    await db.from("shift_feeds").update({ last_error: message }).eq("id", feed.id);
    throw e;
  }
}

/** Refreshes every link a student has connected. One broken link doesn't stop the others. */
export async function syncUserFeeds(db: SupabaseClient, userId: string, timezone: string): Promise<void> {
  const { data: feeds } = await db.from("shift_feeds").select("id, user_id, app, url, category").eq("user_id", userId);
  for (const f of (feeds ?? []) as ShiftFeed[]) {
    await syncFeed(db, f, timezone).catch((e) => console.error("feed sync failed", f.id, e instanceof Error ? e.message : e));
  }
}
