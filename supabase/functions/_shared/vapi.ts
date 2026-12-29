// Reminder calls through Vapi (https://docs.vapi.ai).
// Needs a phone number IMPORTED into Vapi (e.g. from Twilio): free Vapi numbers
// can't place outbound calls.

import { env } from "./http.ts";
import { toneLine, type Tone } from "./persona.ts";

export interface CallRequest {
  phone: string;           // E.164
  studentName: string;
  reminder: string;        // one or two sentences Zolo says out loud
  callRowId: string;       // our calls.id, echoed back in webhooks
  assistantName?: string;  // what the student named their assistant (default "Zolo")
  tone?: Tone;
}

export async function placeReminderCall(c: CallRequest): Promise<{ id: string }> {
  const webhook = `${env("SUPABASE_URL")}/functions/v1/vapi-webhook?token=${encodeURIComponent(env("VAPI_WEBHOOK_SECRET"))}`;
  const me = c.assistantName?.trim() || "Zolo";
  const system = [
    `You are ${me}, a brief AI assistant calling a student about one urgent reminder. ${toneLine(c.tone ?? "friendly")}`,
    `The student's name is ${c.studentName}. The reminder is: ${c.reminder}`,
    "Keep the call under one minute. Do not mention health details or anything private beyond the reminder.",
    "After saying the reminder, ask: want me to text you the plan, remind you later, or leave it for now?",
    "Call send_plan if they want the plan, remind_later if they want a later reminder (ask how many minutes if unclear, default 120), or not_now otherwise. Then say goodbye and end the call.",
  ].join("\n");

  const fn = (name: string, description: string, parameters: Record<string, unknown> = { type: "object", properties: {} }) => ({
    type: "function",
    function: { name, description, parameters },
    server: { url: webhook },
  });

  const body = {
    phoneNumberId: env("VAPI_PHONE_NUMBER_ID"),
    customer: { number: c.phone, name: c.studentName },
    metadata: { zolo_call_id: c.callRowId },
    assistant: {
      name: "Zolo reminder",
      firstMessage: `Hi ${c.studentName}, it's ${me}. Quick reminder: ${c.reminder}`,
      model: {
        provider: Deno.env.get("VAPI_MODEL_PROVIDER") ?? "openai",
        model: Deno.env.get("VAPI_MODEL") ?? "gpt-4o-mini",
        messages: [{ role: "system", content: system }],
        tools: [
          fn("send_plan", "Send the student the written plan for this reminder in the Zolo app."),
          fn("remind_later", "Remind the student again later.", {
            type: "object",
            properties: { minutes: { type: "number", description: "Minutes from now" } },
          }),
          fn("not_now", "The student does not want help with this right now."),
        ],
      },
      voice: {
        provider: Deno.env.get("VAPI_VOICE_PROVIDER") ?? "vapi",
        voiceId: Deno.env.get("VAPI_VOICE_ID") ?? "Elliot",
      },
      server: { url: webhook },
      serverMessages: ["tool-calls", "end-of-call-report", "status-update"],
      endCallFunctionEnabled: true,
      maxDurationSeconds: 120,
      voicemailMessage: `Hi ${c.studentName}, it's ${me} with a quick reminder: ${c.reminder} I've put the details in the Zolo app.`,
    },
  };

  const res = await fetch("https://api.vapi.ai/call", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("VAPI_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Vapi error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return { id: data.id };
}
