import { deepStrictEqual as assertEquals } from "node:assert";
import { clashMatters, findClashes, type CalEvent } from "./conflicts.ts";

const ev = (id: string, kind: CalEvent["kind"], s: string, e: string, all_day = false): CalEvent =>
  ({ id, title: id, kind, starts_at: s, ends_at: e, all_day });

Deno.test("Chloe's Friday: shift 4-10 PM clashes with the team bus 2-6 PM", () => {
  const out = findClashes([
    ev("bus", "sport", "2026-10-23T17:00:00Z", "2026-10-23T21:00:00Z"),
    ev("shift", "work", "2026-10-23T19:00:00Z", "2026-10-24T01:00:00Z"),
  ]);
  assertEquals(out.length, 1);
  assertEquals(out[0].overlapStart.toISOString(), "2026-10-23T19:00:00.000Z");
  assertEquals(out[0].overlapEnd.toISOString(), "2026-10-23T21:00:00.000Z");
});

Deno.test("back-to-back events don't clash", () => {
  const out = findClashes([
    ev("class", "school", "2026-10-23T12:00:00Z", "2026-10-23T13:00:00Z"),
    ev("shift", "work", "2026-10-23T13:00:00Z", "2026-10-23T17:00:00Z"),
  ]);
  assertEquals(out.length, 0);
});

Deno.test("all-day events and other-vs-other pairs are ignored", () => {
  const out = findClashes([
    ev("meet", "sport", "2026-10-24T00:00:00Z", "2026-10-25T00:00:00Z", true),
    ev("shift", "work", "2026-10-24T12:00:00Z", "2026-10-24T18:00:00Z"),
    ev("coffee", "other", "2026-10-24T14:00:00Z", "2026-10-24T15:00:00Z"),
    ev("call", "other", "2026-10-24T14:30:00Z", "2026-10-24T15:30:00Z"),
  ]);
  // shift vs coffee and shift vs call clash (work is involved); coffee vs call doesn't; the all-day meet is skipped
  assertEquals(out.map((c) => [c.a.id, c.b.id].sort().join("+")).sort(), ["call+shift", "coffee+shift"]);
});

Deno.test("finds every overlap among three events", () => {
  const out = findClashes([
    ev("a", "work", "2026-10-23T10:00:00Z", "2026-10-23T14:00:00Z"),
    ev("b", "school", "2026-10-23T11:00:00Z", "2026-10-23T12:00:00Z"),
    ev("c", "sport", "2026-10-23T11:30:00Z", "2026-10-23T13:00:00Z"),
  ]);
  assertEquals(out.length, 3);
});

Deno.test("which pairs matter", () => {
  assertEquals(clashMatters("work", "other"), true);
  assertEquals(clashMatters("sport", "school"), true);
  assertEquals(clashMatters("sport", "sport"), false);
  assertEquals(clashMatters("school", "other"), false);
});
