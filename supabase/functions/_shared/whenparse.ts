// Turns what a student says on a call ("tonight", "in 2 hours", "tomorrow at 6") into a time.
// Pure, so it's unit-tested in Node.
import { zonedTime } from "./ical.ts";

function localParts(ms: number, tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

/** Local wall-clock time `dayOffset` days from today. */
function localAt(now: Date, tz: string, dayOffset: number, h: number, mi: number): Date {
  const p = localParts(now.getTime(), tz);
  const day = new Date(Date.UTC(p.y, p.mo - 1, p.d + dayOffset));
  return zonedTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, mi, 0, tz);
}

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, half: 0.5 };

/** Returns null when it can't tell. Never returns a time in the past. */
export function parseWhen(input: string, now: Date, tz: string): Date | null {
  const s = input.trim().toLowerCase().replace(/[.,!?]/g, "");
  if (!s) return null;
  const iso = Date.parse(input);
  if (/^\d{4}-\d{2}-\d{2}t/i.test(input.trim()) && Number.isFinite(iso)) return iso > now.getTime() ? new Date(iso) : null;

  const rel = /^(?:in\s+)?(an?|one|two|three|four|five|ten|fifteen|twenty|thirty|forty|forty-five|half an?|\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?)$/.exec(s);
  if (rel) {
    const n = rel[1].startsWith("half") ? 0.5 : WORDS[rel[1]] ?? Number(rel[1]);
    const ms = /^h/.test(rel[2]) ? n * 3_600_000 : n * 60_000;
    return ms > 0 ? new Date(now.getTime() + ms) : null;
  }
  if (s === "in half an hour") return new Date(now.getTime() + 30 * 60_000);
  if (s === "later" || s === "later today" || s === "in a bit") return new Date(now.getTime() + 2 * 3_600_000);

  const tomorrow = /\btomorrow\b/.test(s);
  const day = tomorrow ? 1 : 0;
  const part = /\bmorning\b/.test(s) ? [9, 0] : /\bafternoon\b/.test(s) ? [14, 0] : /\b(evening)\b/.test(s) ? [18, 0] : /\b(tonight|night)\b/.test(s) ? [20, 0] : null;

  const clock = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m)?\b/.exec(s.replace(/\btomorrow\b|\btoday\b/g, ""));
  let hm: [number, number] | null = null;
  if (/\bnoon\b/.test(s)) hm = [12, 0];
  else if (clock && (clock[3] || /\bat\b/.test(s) || clock[2])) {
    let h = Number(clock[1]);
    const m = Number(clock[2] ?? 0);
    const ap = clock[3]?.replace(" ", "");
    if (h > 23 || m > 59) return null;
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    // "at 6" with no am/pm: pick the next sensible one (evening if it's daytime, unless the part of day says otherwise)
    if (!ap && h <= 12) {
      if (part && part[0] >= 12 && h < 12) h += 12;
      else if (!part && h < 8) h += 12;
    }
    hm = [h, m];
  } else if (part) hm = part as [number, number];
  else if (tomorrow) hm = [9, 0];

  if (!hm) return null;
  let at = localAt(now, tz, day, hm[0], hm[1]);
  if (at.getTime() <= now.getTime()) {
    if (tomorrow) return null;
    at = localAt(now, tz, 1, hm[0], hm[1]); // "6 pm" said at 7 pm means tomorrow
  }
  return at;
}

/** Calling hours, local time: 9 am to 9 pm every day. */
export function inCallingHours(at: Date, tz: string): boolean {
  const { h } = localParts(at.getTime(), tz);
  return h >= 9 && h < 21;
}
