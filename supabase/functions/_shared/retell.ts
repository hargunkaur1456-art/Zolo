// Reminder calls through Retell AI (https://docs.retellai.com).
// The voice agent (prompt, opening line, and the send_plan / remind_later / not_now functions) is set up
// once in the Retell dashboard; each call fills in the details with dynamic variables.
//
// Needs: RETELL_API_KEY, RETELL_AGENT_ID, RETELL_FROM_NUMBER (a number bought in or imported into Retell, E.164).

import { env } from "./http.ts";
import { toneLine } from "./persona.ts";
import type { CallRequest } from "./vapi.ts";

export async function placeRetellCall(c: CallRequest): Promise<{ id: string }> {
  const me = c.assistantName?.trim() || "Zolo";
  const res = await fetch("https://api.retellai.com/v2/create-phone-call", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("RETELL_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from_number: env("RETELL_FROM_NUMBER"),
      to_number: c.phone,
      override_agent_id: env("RETELL_AGENT_ID"),
      // Filled into the agent's prompt and opening line: {{student_name}}, {{reminder}}, {{assistant_name}}, {{tone_line}}
      retell_llm_dynamic_variables: {
        student_name: c.studentName,
        reminder: c.reminder,
        assistant_name: me,
        tone_line: toneLine(c.tone ?? "friendly"),
      },
      metadata: { zolo_call_id: c.callRowId },
      // Keep reminder calls short, and leave a short voicemail if nobody picks up.
      agent_override: {
        agent: {
          max_call_duration_ms: 120_000,
          voicemail_option: {
            action: { type: "static_text", text: `Hi ${c.studentName}, it's ${me} with a quick reminder: ${c.reminder} I've put the details in the Zolo app.` },
          },
        },
      },
      idempotency_key: `zolo-${c.callRowId}`,
    }),
  });
  if (!res.ok) throw new Error(`Retell error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return { id: data.call_id };
}
