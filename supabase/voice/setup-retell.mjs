// Creates (or updates) the Zolo Briefing Calls agent on Retell through the REST API:
//   Retell LLM (prompt + tools + begin message) -> Agent (voice, voicemail, analysis fields, webhook).
// Safe to re-run: IDs are kept in retell-ids.json (not secret) and later runs update in place.
//
// Run (the key is read from the environment, never written anywhere):
//   RETELL_API_KEY=... node supabase/voice/setup-retell.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const IDS = join(here, "retell-ids.json");
const KEY = process.env.RETELL_API_KEY;
if (!KEY) throw new Error("Set RETELL_API_KEY in the environment.");

const FUNCTIONS = "https://dqajoiifjevhftchtgqh.supabase.co/functions/v1";
const VOICE = "11labs-Marissa"; // ElevenLabs, American, young, warm
const MODEL = { type: "cascading", primary: { model: "gpt-6.1-terra", tier: "fast" }, backup: { model: "gpt-5.6-luna", tier: "fast", kick_in_timeout_ms: 1500 } };

const BEGIN_MESSAGE = "Hi, this is Zolo's AI assistant calling with your daily briefing. Am I speaking with {{first_name}}?";

const PROMPT = `You are Zolo's AI study assistant, calling {{first_name}} with their {{briefing_label}} briefing. It's {{now_local}} for them.

## Goal
In about 60 seconds, tell them what's due, what's clashing, and anything important, then help with one or two quick actions. Be warm, calm and quick, like a friend who's organised. Short sentences. Never read out item codes, IDs or links.

## Who you're talking to
You've already asked if you're speaking with {{first_name}}.
- If yes: "Great! It's Zolo with your quick briefing. Got a minute?"
- If they're busy: offer to call back later (reschedule_call with the time they give) or to send the briefing to their Zolo app (send_summary_text). Then say goodbye and end_call.
- If it isn't them, they don't know {{first_name}}, or they won't say: "Sorry about that, have a good day." Share nothing, leave no message, and end_call.

## The briefing (skip any part that says "none")
1. Most urgent first: {{top_item}}
2. Due soon: {{due_summary}}
3. Clashes: {{clash_summary}} Name the clash and suggest one practical fix, like "maybe ask to swap the Friday shift" or "start the lab report tonight so Thursday's free".
4. Important: {{important_summary}}
5. If {{more_count}} isn't 0, say: "There are {{more_count}} more things in the app."
Say dates and times naturally, the way they're written. If they ask for something before you've given the briefing, help with it, then still give the most urgent item ({{top_item}}) unless they say they have to go. Then ask: "Want me to set a reminder for any of those, or send the full list to your app?"

## Tools: use them only when asked
Each item has a code here. Use the code with tools and never say it out loud: {{item_refs}}
- get_item_details(item_ref): when they want more detail on one thing.
- mark_done(item_ref): when they say something's already done.
- set_reminder(item_ref, when): "when" is their own words, like "tonight at 8".
- send_summary_text(): sends the full briefing to their Zolo app.
- reschedule_call(when): when they'd rather get the call later today.
- stop_calls(): if they say stop, don't call me, unsubscribe, or anything like it. Call it straight away, confirm calls are off, say goodbye and end_call.
- end_call: when you're done.

## Rules
- Only say what's in the briefing or what a tool tells you. Never invent a deadline, room or time. If you're unsure: "I'm not sure. Check the app to be safe."
- Never mention grades, marks, money, health or discipline, even if asked. Say it's in the app.
- If they ask something unrelated to their schedule, give one line at most, then steer back.
- Keep the whole call under 2 minutes. End warmly: "That's it, good luck today!" Then end_call.`;

const tool = (name, description, properties = {}, required = []) => ({
  type: "custom",
  name,
  description,
  url: `${FUNCTIONS}/voice-tools`,
  method: "POST",
  parameters: { type: "object", properties, required },
  timeout_ms: 15000,
  speak_during_execution: false,
});
const REF = { type: "string", description: "The item's code from the list in your instructions, like D1, C2 or I1." };

const TOOLS = [
  { type: "end_call", name: "end_call", description: "End the call after saying goodbye." },
  tool("get_item_details", "More detail about one briefing item, when the student asks.", { item_ref: REF }, ["item_ref"]),
  tool("mark_done", "Mark a deadline as done when the student says it's finished.", { item_ref: REF }, ["item_ref"]),
  tool("set_reminder", "Set a reminder notification for later.", { item_ref: REF, when: { type: "string", description: "When, in the student's own words, like 'tonight at 8' or 'in 2 hours'." } }, ["when"]),
  tool("send_summary_text", "Send the full briefing to the student's Zolo app."),
  tool("reschedule_call", "Call the student back later today instead.", { when: { type: "string", description: "When to call back, in the student's words, like 'in an hour' or 'at 6'." } }, ["when"]),
  tool("stop_calls", "Stop all briefing calls right away. Use whenever the student asks to stop, unsubscribe or not be called."),
];

const ANALYSIS = [
  { type: "boolean", name: "reached_student", description: "True if the person who answered confirmed they are the student and heard the briefing." },
  { type: "string", name: "items_acknowledged", description: "Briefly, which briefing items the student acknowledged or reacted to. Empty if none.", required: false },
  { type: "string", name: "actions_taken", description: "Tools used and what they did, like 'reminder set for 8 pm; full list sent'. Empty if none.", required: false },
  { type: "boolean", name: "opt_out", description: "True if the student asked to stop receiving calls, in any wording." },
  { type: "string", name: "callback_requested_at", description: "If the student asked for a call back, the requested time as an ISO 8601 timestamp. Empty otherwise.", required: false },
];

const VOICEMAIL = "Hi, it's Zolo's AI assistant with your daily briefing. Open the Zolo app to see it, or tap Call me now in Settings to get a call back.";

async function api(method, path, body) {
  const res = await fetch(`https://api.retellai.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${data.error_message ?? data.message ?? text.slice(0, 300)}`);
  return data;
}

const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, "utf8")) : {};

const llmBody = {
  start_speaker: "agent",
  begin_message: BEGIN_MESSAGE,
  general_prompt: PROMPT,
  general_tools: TOOLS,
  model_config: MODEL,
  default_dynamic_variables: {
    first_name: "there", briefing_label: "daily", now_local: "now", top_item: "none", due_summary: "none",
    clash_summary: "none", important_summary: "none", more_count: "0", item_refs: "none", briefing_id: "",
  },
};
const llm = ids.llm_id ? await api("PATCH", `/update-retell-llm/${ids.llm_id}`, llmBody) : await api("POST", "/create-retell-llm", llmBody);
ids.llm_id = llm.llm_id;

const agentBody = {
  response_engine: { type: "retell-llm", llm_id: ids.llm_id },
  agent_name: "Zolo Briefing Calls",
  voice_id: VOICE,
  language: "en-US",
  webhook_url: `${FUNCTIONS}/voice-webhook`,
  post_call_analysis_data: ANALYSIS,
  voicemail_option: { action: { type: "static_text", text: VOICEMAIL } },
  max_call_duration_ms: 180000,
  end_call_after_silence_ms: 20000,
  begin_message_delay_ms: 600,
  call_screening_option: { agent_identity: "Zolo, a student planner app", call_purpose: "the daily schedule briefing they signed up for" },
};
const agent = ids.agent_id ? await api("PATCH", `/update-agent/${ids.agent_id}`, agentBody) : await api("POST", "/create-agent", agentBody);
ids.agent_id = agent.agent_id;

writeFileSync(IDS, JSON.stringify({ llm_id: ids.llm_id, agent_id: ids.agent_id, updated_at: new Date().toISOString() }, null, 2) + "\n");
console.log(JSON.stringify({ llm_id: ids.llm_id, agent_id: ids.agent_id, voice: VOICE, tools: TOOLS.map((t) => t.name) }));
