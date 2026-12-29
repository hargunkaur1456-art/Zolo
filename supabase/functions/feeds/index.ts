// Shift calendar links. The app calls this to connect a link (checked by actually
// reading it first), to remove one, or to refresh them all. `scan` also refreshes
// them every 15 minutes.
//   { action: "add", app: "Sling", url: "webcal://..." } -> { id, count }
//   { action: "remove", id }                              -> { ok: true }
//   { action: "sync" }                                    -> { ok: true }

import { admin, logActivity, requireUser } from "../_shared/db.ts";
import { fetchFeed, syncFeed, syncUserFeeds } from "../_shared/feeds.ts";
import { normalizeFeedUrl, parseIcs } from "../_shared/ical.ts";
import { HttpError, json, serve } from "../_shared/http.ts";

const MAX_FEEDS = 10; // e.g. a shift app, a team app and one Brightspace link per course

serve(async (req) => {
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  const db = admin();
  const { data: profile } = await db.from("profiles").select("timezone").eq("id", user.id).single();
  const timezone = profile?.timezone ?? "UTC";

  if (body.action === "add") {
    const app = typeof body.app === "string" ? body.app.trim().slice(0, 40) : "";
    const category = ["shift", "school", "team", "personal"].includes(body.category) ? body.category : "shift";
    if (!app) throw new HttpError(400, "Pick which app the link is from.");
    if (typeof body.url !== "string" || body.url.length > 2000) throw new HttpError(400, "Paste the calendar link from the app.");
    let url: string;
    try {
      url = normalizeFeedUrl(body.url).toString();
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }

    // A common mix-up: the Brightspace calendar *page* address instead of its subscribe (feed) link.
    if (/\/d2l\/le\/calendar\//i.test(url) && !/feed|token=/i.test(url)) {
      throw new HttpError(400, "That's the Brightspace calendar page, not the subscribe link. In Calendar, click Subscribe, choose “All Calendars and Tasks”, and copy the link in that pop-up (it contains “feed” and a token).");
    }

    const { count } = await db.from("shift_feeds").select("id", { count: "exact", head: true }).eq("user_id", user.id);
    if ((count ?? 0) >= MAX_FEEDS) throw new HttpError(400, `You can connect up to ${MAX_FEEDS} calendars. Remove one in Settings first.`);

    // Read and parse it before saving, so a wrong link (or a web page) gets a clear message and is never stored.
    let text: string;
    try {
      text = await fetchFeed(url);
      parseIcs(text, { from: new Date(), to: new Date(), timezone });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }

    const { data: feed, error } = await db.from("shift_feeds")
      .upsert({ user_id: user.id, app, url, category }, { onConflict: "user_id,url" })
      .select("id, user_id, app, url, category").single();
    if (error || !feed) throw new HttpError(500, "Couldn't save that link. Try again.");

    let n: number;
    try {
      n = await syncFeed(db, feed, timezone, text);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const what = category === "school" ? "due dates and classes" : category === "team" ? "practices and games" : category === "personal" ? "events" : "shifts";
    await logActivity(db, user.id, "synced", `Connected ${app}`, `${n} upcoming ${what} found.`);
    return json({ id: feed.id, count: n });
  }

  if (body.action === "remove") {
    if (typeof body.id !== "string") throw new HttpError(400, "Which link?");
    const { data: feed } = await db.from("shift_feeds").select("id, app").eq("id", body.id).eq("user_id", user.id).maybeSingle();
    if (!feed) throw new HttpError(404, "That link is already gone.");
    await db.from("events").delete().eq("user_id", user.id).eq("calendar_id", `feed:${feed.id}`);
    // School links brought in deadlines: remove the open ones (keep any the student already ticked off).
    await db.from("deadlines").delete().eq("user_id", user.id).eq("status", "open").like("source_key", `feed:${feed.id}:%`);
    await db.from("shift_feeds").delete().eq("id", feed.id);
    await logActivity(db, user.id, "synced", `Disconnected ${feed.app}`);
    return json({ ok: true });
  }

  if (body.action === "sync") {
    await syncUserFeeds(db, user.id, timezone);
    return json({ ok: true });
  }

  throw new HttpError(400, "Unknown action.");
});
