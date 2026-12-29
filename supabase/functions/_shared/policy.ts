// The rules engine ("Lifeguard"). Pure functions, so they are easy to test.
// Every nudge, call and outgoing message passes through here first.

import { inWindow, localParts, timeToMinutes } from "./time.ts";

export interface PolicyProfile {
  timezone: string;
  wake_time: string;
  bed_time: string;
  nudge_level: "light" | "standard" | "full";
  calls_enabled: boolean;
  phone: string | null;
  manager_email: string | null;
  allowed_recipients: string[];
}

export interface BusyBlock { starts_at: string; ends_at: string; kind: string }

export type Decision = { ok: true } | { ok: false; reason: string };

const NUDGES_PER_DAY = { light: 1, standard: 2, full: 4 } as const;
export const CALLS_PER_DAY = 1;

/** Sleep window: from bed time to wake time (wraps past midnight). */
export function isSleeping(p: PolicyProfile, now: Date): boolean {
  const { minutes } = localParts(now, p.timezone);
  return inWindow(minutes, timeToMinutes(p.bed_time), timeToMinutes(p.wake_time));
}

/** In class or at practice right now? */
export function isInProtectedEvent(now: Date, busy: BusyBlock[]): boolean {
  const t = now.getTime();
  return busy.some((b) =>
    (b.kind === "school" || b.kind === "sport") && Date.parse(b.starts_at) <= t && t < Date.parse(b.ends_at)
  );
}

export function canNudge(p: PolicyProfile, now: Date, nudgesToday: number, busy: BusyBlock[], urgent = false): Decision {
  if (isSleeping(p, now)) return { ok: false, reason: "quiet hours (sleep)" };
  if (!urgent && isInProtectedEvent(now, busy)) return { ok: false, reason: "in class or practice" };
  const cap = NUDGES_PER_DAY[p.nudge_level] ?? 2;
  if (!urgent && nudgesToday >= cap) return { ok: false, reason: `nudge cap reached (${cap}/day)` };
  return { ok: true };
}

export function canCall(p: PolicyProfile, now: Date, callsToday: number, busy: BusyBlock[]): Decision {
  if (!p.calls_enabled) return { ok: false, reason: "calls are off" };
  if (!p.phone || !/^\+[1-9]\d{7,14}$/.test(p.phone)) return { ok: false, reason: "no valid phone number" };
  if (callsToday >= CALLS_PER_DAY) return { ok: false, reason: "already called today" };
  if (isSleeping(p, now)) return { ok: false, reason: "quiet hours (sleep)" };
  if (isInProtectedEvent(now, busy)) return { ok: false, reason: "in class or practice" };
  return { ok: true };
}

/**
 * An item is worth a call only when all three are true: it has real stakes,
 * it is due within 48 hours (but not already past), and a nudge about it went
 * out at least 3 hours ago without being acted on.
 */
export function isCallWorthy(item: { dueAt: Date; highStakes: boolean; nudgedAt: Date | null; resolved: boolean }, now: Date): boolean {
  if (item.resolved || !item.highStakes || !item.nudgedAt) return false;
  const until = item.dueAt.getTime() - now.getTime();
  const sinceNudge = now.getTime() - item.nudgedAt.getTime();
  return until > 60 * 60_000 && until <= 48 * 3_600_000 && sinceNudge >= 3 * 3_600_000;
}

export function canSendEmail(p: PolicyProfile, to: string): Decision {
  const addr = to.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) return { ok: false, reason: "not a valid email address" };
  const allowed = [p.manager_email, ...(p.allowed_recipients ?? [])]
    .filter(Boolean)
    .map((x) => (x as string).trim().toLowerCase());
  if (!allowed.includes(addr)) return { ok: false, reason: "recipient is not on your approved list" };
  return { ok: true };
}
