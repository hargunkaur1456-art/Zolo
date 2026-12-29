// Reads iCalendar (.ics) feeds: the "calendar sync" links that shift apps give employees.
// Plain TypeScript with no Deno APIs, so it's easy to test anywhere.

export interface FeedEvent {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  description?: string; // LMS feeds often put the course name or a link here
  location?: string;
  categories?: string;
}

/** Turns a pasted link into an https URL we're willing to fetch, or throws a friendly message. */
export function normalizeFeedUrl(raw: string): URL {
  const text = raw.trim().replace(/^webcals?:\/\//i, "https://");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("That doesn't look like a link. Copy the whole calendar link from your shift app.");
  }
  if (url.protocol !== "https:") throw new Error("The link needs to start with https:// or webcal://.");
  if (url.username || url.password) throw new Error("That link has a login in it. Use the calendar link your shift app gives you.");
  if (!isPublicHost(url.hostname)) throw new Error("That link doesn't point to a shift app. Copy the calendar link from the app.");
  return url;
}

/** Rejects IP addresses and local names, so the backend only fetches real public websites. */
export function isPublicHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".")) return false; // localhost, intranet names
  if (/^[\d.]+$/.test(h) || h.includes(":")) return false; // IPv4 / IPv6 literals
  return !/\.(local|localhost|internal|lan|home|arpa)$/.test(h);
}

/** Joins folded lines (a line starting with a space or tab continues the previous one). */
function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

/** Offset (ms) of `tz` from UTC at the instant `utcMs`. */
function tzOffset(utcMs: number, tz: string): number {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs;
}

/** A wall-clock time in `tz` as a real instant. Handles daylight saving. */
export function zonedTime(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let at = guess - tzOffset(guess, tz);
  at = guess - tzOffset(at, tz); // second pass fixes times near a DST change
  return new Date(at);
}

function validZone(tz: string | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Parses a DTSTART/DTEND value. Floating times (no Z, no TZID) use the student's zone. */
function parseDate(value: string, params: Record<string, string>, fallbackTz: string): { at: Date; allDay: boolean } | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined || params.VALUE === "DATE") return { at: new Date(Date.UTC(+y, +mo - 1, +d)), allDay: true };
  if (z) return { at: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0))), allDay: false };
  const tz = validZone(params.TZID) ? params.TZID : fallbackTz;
  return { at: zonedTime(+y, +mo, +d, +h, +mi, +(s ?? 0), tz), allDay: false };
}

/** "PT8H30M", "P1D" -> milliseconds */
function parseDuration(v: string): number | null {
  const m = v.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const [, sign, w, d, h, mi, s] = m;
  const ms = ((+(w ?? 0) * 7 + +(d ?? 0)) * 24 * 3600 + +(h ?? 0) * 3600 + +(mi ?? 0) * 60 + +(s ?? 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

/**
 * Events from an .ics file that overlap [from, to]. Cancelled events are dropped.
 * Repeating events (RRULE) only contribute their first occurrence; shift apps list each shift separately.
 */
export function parseIcs(text: string, opts: { from: Date; to: Date; timezone: string; max?: number }): FeedEvent[] {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That link didn't return a calendar. Check you copied the calendar link, not the app's web page.");
  const fallbackTz = validZone(opts.timezone) ? opts.timezone : "UTC";
  const out: FeedEvent[] = [];
  let cur: Record<string, { value: string; params: Record<string, string> }> | null = null;

  for (const line of unfold(text)) {
    if (/^BEGIN:VEVENT$/i.test(line)) {
      cur = {};
      continue;
    }
    if (/^END:VEVENT$/i.test(line)) {
      const ev = cur ? toEvent(cur, fallbackTz) : null;
      cur = null;
      if (ev && ev.end > opts.from && ev.start < opts.to) out.push(ev);
      if (out.length >= (opts.max ?? 2000)) break;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const [name, ...rawParams] = line.slice(0, colon).split(";");
    const params: Record<string, string> = {};
    for (const p of rawParams) {
      const [k, v = ""] = p.split("=");
      params[k.toUpperCase()] = v.replace(/^"|"$/g, "");
    }
    cur[name.toUpperCase()] = { value: line.slice(colon + 1), params };
  }
  return out;
}

function toEvent(p: Record<string, { value: string; params: Record<string, string> }>, tz: string): FeedEvent | null {
  if (p.STATUS?.value.toUpperCase() === "CANCELLED" || !p.DTSTART) return null;
  const start = parseDate(p.DTSTART.value.trim(), p.DTSTART.params, tz);
  if (!start) return null;
  let end: Date | null = null;
  if (p.DTEND) end = parseDate(p.DTEND.value.trim(), p.DTEND.params, tz)?.at ?? null;
  else if (p.DURATION) {
    const ms = parseDuration(p.DURATION.value.trim());
    if (ms !== null) end = new Date(start.at.getTime() + ms);
  }
  end ??= new Date(start.at.getTime() + (start.allDay ? 24 * 3600_000 : 0));
  if (end < start.at) return null;
  const title = p.SUMMARY ? unescape(p.SUMMARY.value) : "";
  return {
    uid: p.UID?.value.trim() || `${start.at.toISOString()}-${title}`,
    title: title || "Shift",
    start: start.at,
    end,
    allDay: start.allDay,
    description: p.DESCRIPTION ? unescape(p.DESCRIPTION.value).slice(0, 500) : undefined,
    location: p.LOCATION ? unescape(p.LOCATION.value).slice(0, 200) : undefined,
    categories: p.CATEGORIES ? unescape(p.CATEGORIES.value).slice(0, 200) : undefined,
  };
}
