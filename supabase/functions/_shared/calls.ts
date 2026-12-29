// Places a reminder call with whichever voice provider is set up.
// CALL_PROVIDER=retell or vapi picks one; otherwise Retell if its key is set, else Vapi.

import { placeRetellCall } from "./retell.ts";
import { placeReminderCall as placeVapiCall, type CallRequest } from "./vapi.ts";

export type { CallRequest };

export function callProvider(): "retell" | "vapi" {
  const chosen = (Deno.env.get("CALL_PROVIDER") ?? "").toLowerCase();
  if (chosen === "retell" || chosen === "vapi") return chosen;
  return Deno.env.get("RETELL_API_KEY") ? "retell" : "vapi";
}

export function placeReminderCall(c: CallRequest): Promise<{ id: string }> {
  return callProvider() === "retell" ? placeRetellCall(c) : placeVapiCall(c);
}
