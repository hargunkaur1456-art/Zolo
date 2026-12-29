// The student's own name and tone for their assistant (default: "Zolo", friendly).

export type Tone = "friendly" | "direct" | "hype";

export interface Persona {
  name: string;
  tone: Tone;
}

export function persona(p: { assistant_name?: string | null; tone?: string | null } | null | undefined): Persona {
  const name = (p?.assistant_name ?? "").trim().slice(0, 20) || "Zolo";
  const tone: Tone = p?.tone === "direct" || p?.tone === "hype" ? p.tone : "friendly";
  return { name, tone };
}

/** One line for a system prompt describing how to sound. */
export function toneLine(t: Tone): string {
  if (t === "direct") return "Be direct and brief: no small talk, no exclamation marks, just the facts and the next step.";
  if (t === "hype") return "Be upbeat and encouraging, like a supportive friend hyping them up. Keep it short and genuine, no cringe.";
  return "Be warm, friendly and brief.";
}
