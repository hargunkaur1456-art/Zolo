// Unit tests for the briefing (clash detection, ranking, empty day, time zones, privacy).
// Run: node --experimental-strip-types --test supabase/functions/_shared/briefing_test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBriefing, bunchedDeadlines, deadlinesDuringEvents, eventOverlaps, rank,
  whenWords, briefingVariables, briefingText, MAX_ITEMS,
} from "./briefing.ts";

const TZ = "America/Halifax"; // UTC-4 in December
// Wednesday Dec 2, 2026, 9:00 AM Halifax
const NOW = new Date("2026-12-02T13:00:00Z");
const at = (day, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 11, day, h + 4, m)).toISOString(); // Halifax local -> UTC
};
let seq = 0;
const dl = (title, due, extra = {}) => ({ id: `d${++seq}`, title, course: "NURS 2100", due_at: due, kind: "assignment", status: "open", stakes: "normal", submitted: false, parent_id: null, ...extra });
const ev = (title, kind, start, end, extra = {}) => ({ id: `e${++seq}`, title, kind, starts_at: start, ends_at: end, all_day: false, ...extra });
const brief = (o) => buildBriefing({ deadlines: [], events: [], reminders: [], now: NOW, tz: TZ, ...o });

// ---------------------------------------------------------------- clash detection

test("overlapping events are found once, with a plain-English line", () => {
  const c = eventOverlaps([ev("Team bus to Saint John", "sport", at(4, "14:00"), at(4, "18:00")), ev("Harbour Foods shift", "work", at(4, "16:00"), at(4, "22:00"))], NOW.getTime(), NOW.getTime() + 7 * 864e5, TZ, NOW.getTime());
  assert.equal(c.length, 1);
  assert.equal(c[0].text, "Team bus to Saint John overlaps Harbour Foods shift Friday at 4 pm until 6 pm.");
});

test("back-to-back events are not a clash; all-day events and Zolo study blocks are ignored", () => {
  const c = eventOverlaps([
    ev("Lecture", "school", at(3, "10:00"), at(3, "11:00")),
    ev("Lab", "school", at(3, "11:00"), at(3, "12:00")),
    ev("Fundy Invitational", "sport", at(5, "00:00"), at(6, "00:00"), { all_day: true }),
    ev("Harbour Foods shift", "work", at(5, "09:00"), at(5, "15:00")),
    ev("Study · NURS 2100 Quiz 4", "other", at(3, "10:30"), at(3, "11:30")),
  ], NOW.getTime(), NOW.getTime() + 7 * 864e5, TZ, NOW.getTime());
  assert.equal(c.length, 0);
});

test("the same event from two calendars is not a clash with itself", () => {
  const c = eventOverlaps([ev("Swim practice", "sport", at(3, "05:30"), at(3, "07:00")), ev("Swim practice", "sport", at(3, "05:30"), at(3, "07:00"))], NOW.getTime(), NOW.getTime() + 7 * 864e5, TZ, NOW.getTime());
  assert.equal(c.length, 0);
});

test("two deadlines within 24 hours are one bunch; a third 2 days later is separate", () => {
  const c = bunchedDeadlines([dl("Care plan", at(10, "23:59")), dl("Reflection", at(10, "08:00")), dl("Case study", at(13, "23:59"))], NOW.getTime(), TZ);
  assert.equal(c.length, 1);
  assert.match(c[0].text, /^Two things are due within a day: Reflection .* and Care plan /);
  assert.equal(c[0].deadline_ids.length, 2);
});

test("three deadlines inside one day are reported as one bunch of three", () => {
  const c = bunchedDeadlines([dl("A", at(7, "09:00")), dl("B", at(7, "17:00")), dl("C", at(7, "23:59"))], NOW.getTime(), TZ);
  assert.equal(c.length, 1);
  assert.match(c[0].text, /^3 things are due within a day/);
});

test("a deadline that falls during a shift is flagged", () => {
  const c = deadlinesDuringEvents([dl("Quiz 4", at(4, "17:00"))], [ev("Harbour Foods shift", "work", at(4, "16:00"), at(4, "22:00"))], NOW.getTime(), TZ);
  assert.equal(c.length, 1);
  assert.match(c[0].text, /Quiz 4 is due Friday at 5 pm, while you're at Harbour Foods shift, your shift from 4 pm to 10 pm/);
});

test("a deadline right when an event ends is not during it", () => {
  const c = deadlinesDuringEvents([dl("Quiz 4", at(4, "22:00"))], [ev("Harbour Foods shift", "work", at(4, "16:00"), at(4, "22:00"))], NOW.getTime(), TZ);
  assert.equal(c.length, 0);
});

// ---------------------------------------------------------------- ranking

test("rank sorts by tier, then by time", () => {
  const r = rank([{ tier: 5, at: 1 }, { tier: 1, at: 9 }, { tier: 1, at: 3 }, { tier: 0, at: 99 }]);
  assert.deepEqual(r.map((x) => `${x.tier}:${x.at}`), ["0:99", "1:3", "1:9", "5:1"]);
});

test("overdue first, then a clash in the next 72 h, then due today, then important, then later", () => {
  const b = brief({
    deadlines: [
      dl("Later essay", at(8, "23:59")),
      dl("Lab writeup", at(2, "17:00")),
      dl("Old reading", at(1, "23:59")), // overdue
      dl("Moved quiz", at(6, "12:00"), { prev_due_at: at(5, "12:00"), due_changed_at: "2026-12-02T10:00:00Z" }),
    ],
    events: [ev("Team bus", "sport", at(3, "14:00"), at(3, "18:00")), ev("Shift", "work", at(3, "16:00"), at(3, "22:00"))],
  });
  assert.deepEqual(b.items.map((i) => i.type), ["overdue", "clash", "due", "important", "due"]);
  assert.match(b.items[0].text, /^Old reading for NURS 2100 was due yesterday at 11:59 pm/);
  assert.match(b.items[3].text, /moved from Saturday at noon to Sunday at noon/);
  assert.deepEqual(b.items.map((i) => i.ref), ["D1", "C1", "D2", "I1", "D3"]);
});

test("high stakes go first within the same tier", () => {
  const b = brief({ deadlines: [dl("Reflection", at(7, "17:00")), dl("Immunization records", at(7, "17:00"), { kind: "admin", stakes: "high", course: "Clinical placement" })] });
  assert.ok(b.items.find((i) => i.type === "due").text.startsWith("A placement document"));
});

test("a clash 2.5 days out beats a reminder she set for tonight", () => {
  const b = brief({
    reminders: [{ id: "r1", text: "Phone away, lights out by 11", due_at: at(2, "22:45") }],
    events: [ev("Team bus", "sport", at(4, "14:00"), at(4, "18:00")), ev("Shift", "work", at(4, "16:00"), at(4, "22:00"))],
  });
  assert.deepEqual(b.items.map((i) => i.type), ["clash", "important"]);
  assert.match(b.items[1].text, /^You asked to be reminded: Phone away/);
});

test("caps at 5 items and counts the rest", () => {
  const b = brief({ deadlines: Array.from({ length: 8 }, (_, i) => dl(`Task ${i}`, at(3 + (i % 5), `${10 + i}:00`))) });
  assert.equal(b.items.length, MAX_ITEMS);
  assert.ok(b.more_count >= 3);
  assert.equal(b.total, b.items.length + b.more_count);
});

test("done, submitted and step deadlines are left out; due beyond 7 days is left out", () => {
  const b = brief({ deadlines: [dl("Done", at(3, "12:00"), { status: "done" }), dl("Submitted", at(3, "12:00"), { submitted: true }), dl("Step", at(3, "12:00"), { parent_id: "x" }), dl("Far", at(20, "12:00"))] });
  assert.equal(b.empty, true);
});

// ---------------------------------------------------------------- empty day

test("an empty day is empty: no items, no call needed", () => {
  const b = brief({});
  assert.equal(b.empty, true);
  assert.equal(b.items.length, 0);
  assert.equal(briefingText(b, "Chloe"), "You're all clear today, Chloe. Nothing due, clashing or new.");
  const v = briefingVariables(b, "Chloe", "b1");
  assert.equal(v.top_item, "none");
  assert.equal(v.more_count, "0");
});

// ---------------------------------------------------------------- time zones

test("11:59 pm local is 'tonight' even though it is the next day in UTC", () => {
  const due = at(2, "23:59"); // 2026-12-03T03:59Z
  assert.ok(due.startsWith("2026-12-03"));
  assert.equal(whenWords(Date.parse(due), NOW.getTime(), TZ), "tonight at 11:59 pm");
});

test("the same instant reads differently in Los Angeles", () => {
  const due = Date.parse("2026-12-03T03:59:00Z");
  assert.equal(whenWords(due, NOW.getTime(), "America/Los_Angeles"), "tonight at 7:59 pm");
});

test("tomorrow morning, a weekday, and a date further out", () => {
  assert.equal(whenWords(Date.parse(at(3, "08:35")), NOW.getTime(), TZ), "tomorrow morning at 8:35 am");
  assert.equal(whenWords(Date.parse(at(4, "16:00")), NOW.getTime(), TZ), "Friday at 4 pm");
  assert.equal(whenWords(Date.parse(at(14, "12:00")), NOW.getTime(), TZ), "December 14");
});

// ---------------------------------------------------------------- privacy

test("grades and money are never in the briefing; they count as 'more in the app'", () => {
  const b = brief({ deadlines: [dl("Midterm grade posted", at(3, "12:00")), dl("Tuition fees due", at(4, "12:00")), dl("Quiz 4", at(5, "12:00"))] });
  assert.equal(b.items.length, 1);
  assert.equal(b.more_count, 2);
  assert.ok(!b.items.some((i) => /grade|tuition|fee/i.test(i.text)));
});

test("health items are spoken generically", () => {
  const b = brief({ deadlines: [dl("Immunization records", at(4, "17:00"), { kind: "admin", stakes: "high", course: "Clinical placement" })] });
  assert.equal(b.items[0].text, "A placement document is due Friday at 5 pm. It's high stakes.");
  assert.ok(!/immuni/i.test(JSON.stringify(briefingVariables(b, "Chloe", "b1"))));
});

test("variables are all strings and the top item isn't repeated in the summaries", () => {
  const b = brief({ deadlines: [dl("Quiz 4", at(2, "17:00")), dl("Essay", at(6, "23:59"))] });
  const v = briefingVariables(b, "Chloe", "b1");
  for (const [k, val] of Object.entries(v)) assert.equal(typeof val, "string", k);
  assert.match(v.top_item, /^Quiz 4/);
  assert.ok(!v.due_summary.includes("Quiz 4"));
  assert.match(v.due_summary, /^Essay/);
});
