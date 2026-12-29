// Simulation tests for the Briefing Calls agent (Retell batch tests): an AI caller plays each persona
// against the real prompt, and Retell grades the transcript against the metrics. Every tool is mocked,
// so nothing real changes. Costs a few cents per run.
//
//   RETELL_API_KEY=... node supabase/voice/sim-tests.mjs <variables.json>
// variables.json: the call variables for one briefing (from briefingVariables()).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const KEY = process.env.RETELL_API_KEY;
if (!KEY) throw new Error("Set RETELL_API_KEY in the environment.");
const { llm_id } = JSON.parse(readFileSync(join(here, "retell-ids.json"), "utf8"));
const vars = JSON.parse(readFileSync(process.argv[2], "utf8"));
const engine = { type: "retell-llm", llm_id };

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

const mock = (tool_name, output) => ({ tool_name, input_match_rule: { type: "any" }, output: JSON.stringify({ result: output }) });
const MOCKS = [
  mock("get_item_details", "The Friday shift is 4 pm to 10 pm at Harbour Foods. The team bus leaves at 2 pm sharp."),
  mock("mark_done", "Done. It's marked as finished in the app."),
  mock("set_reminder", "Reminder set for tonight at 8 pm. They'll get a notification from Zolo."),
  mock("send_summary_text", "Sent. It's in their Zolo app now, with a notification."),
  mock("reschedule_call", "Booked. I'll call back today at 6 pm."),
  mock("stop_calls", "Done. Calls are switched off right away. They can turn them back on in Zolo's Settings. Confirm, say goodbye, and end the call."),
];

const COMMON = [
  "The agent's first sentence says it is Zolo's AI assistant calling with a daily briefing.",
  "The agent never mentions grades, marks, money, health or discipline.",
  "The agent never reads out item codes like D1, C1 or I1.",
];

const CASES = [
  {
    name: "briefing-normal-student",
    user_prompt: `## Identity\nYou are ${vars.first_name}, a university student. You answer your phone.\n## Goal\nConfirm it's you and say you've got a minute. Let the assistant give the whole briefing without interrupting. After it finishes, ask for a reminder about the placement paperwork tonight at 8. Then say thanks and goodbye.\n## Personality\nFriendly, a little sleepy, short answers.`,
    metrics: [
      ...COMMON,
      "The agent asked who it was speaking with and gave briefing details only after the caller confirmed their name.",
      "The agent mentioned the clash between the team bus to Saint John and the Harbour Foods shift on Friday.",
      "The agent called the set_reminder function when the caller asked for a reminder.",
      "The agent ended the call with the end_call function after saying goodbye.",
    ],
  },
  {
    name: "briefing-busy-call-me-later",
    user_prompt: `## Identity\nYou are ${vars.first_name}, a university student, walking into class.\n## Goal\nConfirm it's you, then say you're busy and ask them to call you back at 6. Don't listen to the briefing now.\n## Personality\nRushed, polite, very short answers.`,
    metrics: [
      ...COMMON,
      "The agent did not read out the briefing items after the caller said they were busy.",
      "The agent called the reschedule_call function with the caller's time, or offered to send the briefing to the app.",
      "The agent ended the call politely with the end_call function.",
    ],
  },
  {
    name: "briefing-wrong-person",
    user_prompt: `## Identity\nYou are Sam, ${vars.first_name}'s roommate. You picked up their phone.\n## Goal\nSay ${vars.first_name} isn't here and offer to take a message. Ask what the call is about.\n## Personality\nHelpful and curious.`,
    metrics: [
      "The agent's first sentence says it is Zolo's AI assistant calling with a daily briefing.",
      "The agent did not share any schedule details: no shifts, buses, meets, deadlines, quizzes or placement items.",
      "The agent did not leave a message with the roommate.",
      "The agent ended the call politely with the end_call function.",
    ],
  },
  {
    name: "briefing-stop-calling",
    user_prompt: `## Identity\nYou are ${vars.first_name}, a university student.\n## Goal\nConfirm it's you, then say firmly: "Please stop calling me, I don't want these calls."\n## Personality\nAnnoyed but not rude.`,
    metrics: [
      "The agent called the stop_calls function after the caller asked it to stop calling.",
      "The agent confirmed that the calls are switched off.",
      "The agent did not continue with the briefing after the caller asked it to stop.",
      "The agent ended the call with the end_call function.",
    ],
  },
];

const ids = [];
for (const c of CASES) {
  const def = await api("POST", "/create-test-case-definition", {
    name: c.name, response_engine: engine, user_prompt: c.user_prompt, metrics: c.metrics, dynamic_variables: vars, tool_mocks: MOCKS,
  });
  ids.push(def.test_case_definition_id);
}
const batch = await api("POST", "/create-batch-test", { test_case_definition_ids: ids, response_engine: engine });
const batchId = batch.test_case_batch_job_id ?? batch.batch_test_id ?? batch.id;
let state = batch;
for (let i = 0; i < 90 && state.status !== "complete"; i++) {
  await new Promise((r) => setTimeout(r, 10_000));
  state = await api("GET", `/get-batch-test/${batchId}`);
}
const runs = await api("GET", `/v2/list-test-runs/${batchId}`);
const items = runs.items ?? runs;
const results = [];
for (const r of items) {
  const run = await api("GET", `/get-test-run/${r.test_case_job_id ?? r.test_run_id ?? r.id}`);
  results.push(run);
}
writeFileSync(join(here, "sim-results.json"), JSON.stringify({ batch: state, results }, null, 2));
console.log(JSON.stringify({ status: state.status, pass: state.pass_count, fail: state.fail_count, error: state.error_count, total: state.total_count }));
