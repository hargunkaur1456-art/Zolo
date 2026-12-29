import { deepStrictEqual as assertEquals, throws } from "node:assert";
import { isPublicHost, normalizeFeedUrl, parseIcs } from "./ical.ts";

const window = { from: new Date("2026-10-01T00:00:00Z"), to: new Date("2026-11-30T00:00:00Z"), timezone: "America/Halifax" };
const cal = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n");

Deno.test("a shift with a time zone becomes the right instant (Halifax is UTC-3 in October)", () => {
  const out = parseIcs(cal(
    "BEGIN:VEVENT", "UID:s1", "SUMMARY:Cashier", "DTSTART;TZID=America/Halifax:20261023T160000", "DTEND;TZID=America/Halifax:20261023T220000", "END:VEVENT",
  ), window);
  assertEquals(out.length, 1);
  assertEquals(out[0].start.toISOString(), "2026-10-23T19:00:00.000Z");
  assertEquals(out[0].end.toISOString(), "2026-10-24T01:00:00.000Z");
  assertEquals(out[0].title, "Cashier");
});

Deno.test("daylight saving: a November shift in Halifax is UTC-4", () => {
  const out = parseIcs(cal("BEGIN:VEVENT", "UID:s2", "DTSTART;TZID=America/Halifax:20261110T090000", "DURATION:PT8H", "END:VEVENT"), window);
  assertEquals(out[0].start.toISOString(), "2026-11-10T13:00:00.000Z");
  assertEquals(out[0].end.toISOString(), "2026-11-10T21:00:00.000Z");
  assertEquals(out[0].title, "Shift");
});

Deno.test("UTC times, floating times, folded lines and escapes", () => {
  const out = parseIcs(cal(
    "BEGIN:VEVENT", "UID:a", "SUMMARY:Close\\, front", " counter", "DTSTART:20261020T200000Z", "DTEND:20261021T020000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:b", "DTSTART:20261022T100000", "DTEND:20261022T140000", "END:VEVENT",
  ), window);
  assertEquals(out[0].title, "Close, frontcounter");
  assertEquals(out[0].start.toISOString(), "2026-10-20T20:00:00.000Z");
  assertEquals(out[1].start.toISOString(), "2026-10-22T13:00:00.000Z"); // floating -> student's zone
});

Deno.test("cancelled shifts and shifts outside the window are skipped", () => {
  const out = parseIcs(cal(
    "BEGIN:VEVENT", "UID:c", "STATUS:CANCELLED", "DTSTART:20261020T200000Z", "DTEND:20261020T230000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:d", "DTSTART:20250101T200000Z", "DTEND:20250101T230000Z", "END:VEVENT",
  ), window);
  assertEquals(out.length, 0);
});

Deno.test("all-day entries are marked all-day", () => {
  const out = parseIcs(cal("BEGIN:VEVENT", "UID:e", "DTSTART;VALUE=DATE:20261031", "END:VEVENT"), window);
  assertEquals(out[0].allDay, true);
});

Deno.test("a web page instead of a calendar gets a clear error", () => {
  throws(() => parseIcs("<html>Sign in</html>", window), /didn't return a calendar/);
});

Deno.test("links: webcal is accepted, unsafe ones are refused", () => {
  assertEquals(normalizeFeedUrl(" webcal://app.example.com/cal/abc.ics ").toString(), "https://app.example.com/cal/abc.ics");
  throws(() => normalizeFeedUrl("http://app.example.com/cal.ics"), /https/);
  throws(() => normalizeFeedUrl("https://127.0.0.1/cal.ics"));
  throws(() => normalizeFeedUrl("https://localhost/cal.ics"));
  throws(() => normalizeFeedUrl("not a link"), /doesn't look like a link/);
  assertEquals(isPublicHost("printer.local"), false);
  assertEquals(isPublicHost("[::1]"), false);
});
