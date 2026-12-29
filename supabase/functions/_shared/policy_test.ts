import { deepStrictEqual as assertEquals } from "node:assert";
import { canCall, canNudge, canSendEmail, isCallWorthy, isSleeping, type PolicyProfile } from "./policy.ts";
import { payloadHash } from "./hash.ts";

const chloe: PolicyProfile = {
  timezone: "America/Halifax", wake_time: "04:50", bed_time: "21:20", nudge_level: "standard",
  calls_enabled: true, phone: "+15065550142", manager_email: "dana@harbourfoods.ca", allowed_recipients: [],
};
// Halifax is UTC-3 in October (ADT)
const at = (local: string) => new Date(local + "-03:00");

Deno.test("sleep window wraps past midnight", () => {
  assertEquals(isSleeping(chloe, at("2026-10-22T23:00:00")), true);
  assertEquals(isSleeping(chloe, at("2026-10-23T04:00:00")), true);
  assertEquals(isSleeping(chloe, at("2026-10-23T05:00:00")), false);
  assertEquals(isSleeping(chloe, at("2026-10-22T18:10:00")), false);
});

Deno.test("calls: one a day, never while sleeping or in class", () => {
  const evening = at("2026-10-22T18:10:00");
  assertEquals(canCall(chloe, evening, 0, []).ok, true);
  assertEquals(canCall(chloe, evening, 1, []).ok, false);
  assertEquals(canCall(chloe, at("2026-10-22T22:00:00"), 0, []).ok, false);
  const inClass = [{ kind: "school", starts_at: at("2026-10-22T18:00:00").toISOString(), ends_at: at("2026-10-22T19:30:00").toISOString() }];
  assertEquals(canCall(chloe, evening, 0, inClass).ok, false);
  assertEquals(canCall({ ...chloe, calls_enabled: false }, evening, 0, []).ok, false);
  assertEquals(canCall({ ...chloe, phone: "5065550142" }, evening, 0, []).ok, false);
});

Deno.test("nudge cap depends on nudge level; urgent nudges skip the cap", () => {
  const noon = at("2026-10-22T12:00:00");
  assertEquals(canNudge(chloe, noon, 1, []).ok, true);
  assertEquals(canNudge(chloe, noon, 2, []).ok, false);
  assertEquals(canNudge(chloe, noon, 2, [], true).ok, true);
  assertEquals(canNudge({ ...chloe, nudge_level: "light" }, noon, 1, []).ok, false);
});

Deno.test("only call for high-stakes items due within 48 h after an ignored nudge", () => {
  const now = at("2026-10-22T18:10:00");
  const base = { dueAt: at("2026-10-23T16:00:00"), highStakes: true, nudgedAt: at("2026-10-16T09:00:00"), resolved: false };
  assertEquals(isCallWorthy(base, now), true);
  assertEquals(isCallWorthy({ ...base, highStakes: false }, now), false);
  assertEquals(isCallWorthy({ ...base, resolved: true }, now), false);
  assertEquals(isCallWorthy({ ...base, nudgedAt: null }, now), false);
  assertEquals(isCallWorthy({ ...base, nudgedAt: at("2026-10-22T17:00:00") }, now), false); // nudged too recently
  assertEquals(isCallWorthy({ ...base, dueAt: at("2026-10-26T16:00:00") }, now), false);    // too far away
});

Deno.test("emails only go to approved recipients", () => {
  assertEquals(canSendEmail(chloe, "Dana@HarbourFoods.ca").ok, true);
  assertEquals(canSendEmail(chloe, "someone@else.com").ok, false);
  assertEquals(canSendEmail(chloe, "not-an-email").ok, false);
});

Deno.test("approval hash ignores key order but catches any edit", async () => {
  const a = await payloadHash({ to: "dana@harbourfoods.ca", subject: "Friday shift", body: "Hi Dana" });
  const b = await payloadHash({ body: "Hi Dana", subject: "Friday shift", to: "dana@harbourfoods.ca" });
  const c = await payloadHash({ to: "dana@harbourfoods.ca", subject: "Friday shift", body: "Hi Dana!" });
  assertEquals(a, b);
  assertEquals(a === c, false);
});
