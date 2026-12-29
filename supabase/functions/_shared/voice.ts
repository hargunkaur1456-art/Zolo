// Thin voice-platform layer for Briefing Calls. Everything platform-specific lives here, so Vapi
// (or another provider) can be swapped in by adding one more VoiceProvider.
//
// Retell env: RETELL_API_KEY (places calls; also checks signatures if it has the webhook badge),
//             RETELL_WEBHOOK_KEY (optional: the badged key, if it's a different one),
//             BRIEFING_AGENT_ID (the agent created by supabase/voice/setup-retell.mjs),
//             BRIEFING_FROM_NUMBER (Zolo's own Retell number, E.164).

export interface PlaceCallRequest {
  to: string; // E.164
  variables: Record<string, string>; // the briefing, so the agent can speak without a tool call
  metadata: Record<string, string>; // { student_id, briefing_id }
}

export interface VoiceProvider {
  name: "retell" | "vapi";
  placeCall(req: PlaceCallRequest): Promise<{ callId: string }>;
  /** Checks that a tool or webhook request really came from the platform. */
  verify(raw: string, headers: Headers): Promise<boolean>;
}

const enc = new TextEncoder();

async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Retell's X-Retell-Signature. Current format: "v=<unix ms>,d=<hex HMAC-SHA256(key, rawBody + timestamp)>",
 * rejected if the timestamp is more than 5 minutes off. Older accounts sent a bare hex HMAC of the body;
 * that is accepted too, because a format mismatch is what broke this check before.
 */
export async function verifyRetellSignature(raw: string, header: string | null, key: string | undefined, nowMs = Date.now()): Promise<boolean> {
  if (!header || !key) return false;
  const v2 = /^v=(\d+),d=([0-9a-f]+)$/i.exec(header.trim());
  if (v2) {
    const ts = Number(v2[1]);
    if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > 5 * 60_000) return false;
    return safeEqual(await hmacHex(key, raw + v2[1]), v2[2].toLowerCase());
  }
  if (/^[0-9a-f]{64}$/i.test(header.trim())) return safeEqual(await hmacHex(key, raw), header.trim().toLowerCase());
  return false;
}

function getEnv(name: string): string {
  // deno-lint-ignore no-explicit-any
  const v = (globalThis as any).Deno?.env.get(name);
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const retell: VoiceProvider = {
  name: "retell",
  async placeCall({ to, variables, metadata }) {
    const res = await fetch("https://api.retellai.com/v2/create-phone-call", {
      method: "POST",
      headers: { Authorization: `Bearer ${getEnv("RETELL_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from_number: getEnv("BRIEFING_FROM_NUMBER"),
        to_number: to,
        override_agent_id: getEnv("BRIEFING_AGENT_ID"),
        retell_llm_dynamic_variables: variables,
        metadata,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.call_id) throw new Error(`Retell create-phone-call ${res.status}: ${body.error_message ?? body.message ?? "no call_id"}`);
    return { callId: body.call_id as string };
  },
  async verify(raw, headers) {
    // Retell signs with the API key that has the "webhook" badge in its dashboard. That can be a different
    // key from the one used to place calls, so RETELL_WEBHOOK_KEY (the badged key) is tried first.
    // deno-lint-ignore no-explicit-any
    const env = (globalThis as any).Deno?.env;
    const sig = headers.get("x-retell-signature");
    for (const key of [env?.get("RETELL_WEBHOOK_KEY"), env?.get("RETELL_API_KEY")]) {
      if (key && (await verifyRetellSignature(raw, sig, key))) return true;
    }
    return false;
  },
};

/** VOICE_PROVIDER=retell (default). Vapi is a later swap: implement VoiceProvider and add it here. */
export function voiceProvider(): VoiceProvider {
  // deno-lint-ignore no-explicit-any
  const name = (globalThis as any).Deno?.env.get("VOICE_PROVIDER") ?? "retell";
  if (name === "retell") return retell;
  throw new Error(`Voice provider "${name}" isn't set up yet.`);
}

/** Retell's end-of-call result → our call status. */
export function callStatus(call: { call_status?: string; disconnection_reason?: string; call_analysis?: { in_voicemail?: boolean } }): "answered" | "voicemail" | "no_answer" | "busy" | "failed" {
  const r = call.disconnection_reason ?? "";
  if (call.call_analysis?.in_voicemail || r === "voicemail_reached") return "voicemail";
  if (r === "dial_no_answer") return "no_answer";
  if (r === "dial_busy") return "busy";
  if (r === "dial_failed" || r.startsWith("error") || call.call_status === "error" || r === "invalid_destination" || r === "telephony_provider_permission_denied") return "failed";
  return "answered";
}
