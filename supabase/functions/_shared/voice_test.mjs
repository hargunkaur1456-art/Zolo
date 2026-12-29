// Tests for the Retell signature check, the spoken-time parser and the call-status mapping.
// Run: node --experimental-strip-types --test supabase/functions/_shared/voice_test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyRetellSignature, callStatus } from "./voice.ts";
import { parseWhen, inCallingHours } from "./whenparse.ts";

const KEY = "key_test_0123456789abcdef";
const BODY = JSON.stringify({ name: "mark_done", args: { item_ref: "D1" }, call: { call_id: "c1" } });
const sign = (body, ts, key = KEY) => `v=${ts},d=${createHmac("sha256", key).update(body + ts).digest("hex")}`;

// ---------------------------------------------------------------- signature

test("accepts a valid v=,d= signature", async () => {
  const now = Date.now();
  assert.equal(await verifyRetellSignature(BODY, sign(BODY, now), KEY, now), true);
});

test("rejects a tampered body", async () => {
  const now = Date.now();
  assert.equal(await verifyRetellSignature(BODY.replace("D1", "D2"), sign(BODY, now), KEY, now), false);
});

test("rejects the wrong key", async () => {
  const now = Date.now();
  assert.equal(await verifyRetellSignature(BODY, sign(BODY, now, "other_key"), KEY, now), false);
});

test("rejects a signature older than 5 minutes (replay)", async () => {
  const now = Date.now();
  assert.equal(await verifyRetellSignature(BODY, sign(BODY, now - 6 * 60_000), KEY, now), false);
  assert.equal(await verifyRetellSignature(BODY, sign(BODY, now - 4 * 60_000), KEY, now), true);
});

test("accepts the older bare-hex format", async () => {
  const hex = createHmac("sha256", KEY).update(BODY).digest("hex");
  assert.equal(await verifyRetellSignature(BODY, hex, KEY), true);
});

test("rejects missing header, missing key and junk", async () => {
  assert.equal(await verifyRetellSignature(BODY, null, KEY), false);
  assert.equal(await verifyRetellSignature(BODY, sign(BODY, Date.now()), undefined), false);
  assert.equal(await verifyRetellSignature(BODY, "v=abc,d=zz", KEY), false);
});

// ---------------------------------------------------------------- spoken times

const TZ = "America/Halifax";
const NOW = new Date("2026-12-02T13:00:00Z"); // Wed 9:00 AM Halifax
const local = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).format(d);

test("relative times", () => {
  assert.equal(parseWhen("in 2 hours", NOW, TZ).toISOString(), "2026-12-02T15:00:00.000Z");
  assert.equal(parseWhen("30 minutes", NOW, TZ).toISOString(), "2026-12-02T13:30:00.000Z");
  assert.equal(parseWhen("in an hour", NOW, TZ).toISOString(), "2026-12-02T14:00:00.000Z");
  assert.equal(parseWhen("later", NOW, TZ).toISOString(), "2026-12-02T15:00:00.000Z");
});

test("parts of the day", () => {
  assert.equal(local(parseWhen("tonight", NOW, TZ)), "Wed 20:00");
  assert.equal(local(parseWhen("this evening", NOW, TZ)), "Wed 18:00");
  assert.equal(local(parseWhen("tomorrow morning", NOW, TZ)), "Thu 09:00");
  assert.equal(local(parseWhen("tomorrow", NOW, TZ)), "Thu 09:00");
});

test("clock times", () => {
  assert.equal(local(parseWhen("6 pm", NOW, TZ)), "Wed 18:00");
  assert.equal(local(parseWhen("at 6", NOW, TZ)), "Wed 18:00");
  assert.equal(local(parseWhen("tomorrow at 7:30 am", NOW, TZ)), "Thu 07:30");
  assert.equal(local(parseWhen("8 am", NOW, TZ)), "Thu 08:00"); // already past today
  assert.equal(local(parseWhen("noon", NOW, TZ)), "Wed 12:00");
});

test("ISO times in the future only; nonsense is null", () => {
  assert.equal(parseWhen("2026-12-02T20:00:00Z", NOW, TZ).toISOString(), "2026-12-02T20:00:00.000Z");
  assert.equal(parseWhen("2026-12-01T20:00:00Z", NOW, TZ), null);
  assert.equal(parseWhen("whenever", NOW, TZ), null);
  assert.equal(parseWhen("", NOW, TZ), null);
});

test("calling hours are 9 am to 9 pm local", () => {
  assert.equal(inCallingHours(new Date("2026-12-02T12:59:00Z"), TZ), false); // 8:59 am
  assert.equal(inCallingHours(new Date("2026-12-02T13:00:00Z"), TZ), true); // 9:00 am
  assert.equal(inCallingHours(new Date("2026-12-03T00:59:00Z"), TZ), true); // 8:59 pm
  assert.equal(inCallingHours(new Date("2026-12-03T01:00:00Z"), TZ), false); // 9:00 pm
});

// ---------------------------------------------------------------- call status

test("Retell disconnection reasons map to our statuses", () => {
  assert.equal(callStatus({ disconnection_reason: "user_hangup" }), "answered");
  assert.equal(callStatus({ disconnection_reason: "agent_hangup", call_analysis: { in_voicemail: true } }), "voicemail");
  assert.equal(callStatus({ disconnection_reason: "voicemail_reached" }), "voicemail");
  assert.equal(callStatus({ disconnection_reason: "dial_no_answer" }), "no_answer");
  assert.equal(callStatus({ disconnection_reason: "dial_busy" }), "busy");
  assert.equal(callStatus({ disconnection_reason: "dial_failed" }), "failed");
  assert.equal(callStatus({ disconnection_reason: "error_llm_websocket_open" }), "failed");
});
