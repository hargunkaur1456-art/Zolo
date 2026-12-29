import { deepStrictEqual as assertEquals, rejects } from "node:assert";
import { z } from "npm:zod@3.23.8";
import { generateJSON } from "./llm.ts";

const schema = z.object({ subject: z.string(), body: z.string() });
const jsonSchema = { type: "object", properties: { subject: { type: "string" }, body: { type: "string" } }, required: ["subject", "body"] };

function stubFetch(reply: unknown, capture: { url?: string; body?: any }) {
  globalThis.fetch = ((url: string, init: RequestInit) => {
    capture.url = String(url);
    capture.body = JSON.parse(String(init.body));
    return Promise.resolve(new Response(JSON.stringify(reply), { status: 200 }));
  }) as typeof fetch;
}

Deno.test("Gemini: sends the PDF inline with a JSON schema and validates the reply", async () => {
  Deno.env.set("GEMINI_API_KEY", "test");
  Deno.env.delete("LLM_PROVIDER");
  const cap: { url?: string; body?: any } = {};
  stubFetch({ candidates: [{ content: { parts: [{ text: '{"subject":"Friday shift","body":"Hi Dana"}' }] } }] }, cap);
  const out = await generateJSON({ system: "s", prompt: "p", schema, jsonSchema, pdfBase64: "JVBERi0=" });
  assertEquals(out, { subject: "Friday shift", body: "Hi Dana" });
  assertEquals(cap.url!.endsWith(":generateContent"), true);
  assertEquals(cap.body.contents[0].parts[0].inline_data.mime_type, "application/pdf");
  assertEquals(cap.body.generationConfig.responseMimeType, "application/json");
});

Deno.test("OpenAI-compatible provider works and bad replies are rejected", async () => {
  Deno.env.set("LLM_PROVIDER", "openai");
  Deno.env.set("OPENAI_API_KEY", "test");
  Deno.env.set("OPENAI_BASE_URL", "https://api.groq.com/openai/v1");
  const cap: { url?: string; body?: any } = {};
  stubFetch({ choices: [{ message: { content: '{"subject":"Hi","body":"There"}' } }] }, cap);
  assertEquals(await generateJSON({ system: "s", prompt: "p", schema, jsonSchema }), { subject: "Hi", body: "There" });
  assertEquals(cap.url, "https://api.groq.com/openai/v1/chat/completions");
  stubFetch({ choices: [{ message: { content: '{"subject":42}' } }] }, cap);
  await rejects(generateJSON({ system: "s", prompt: "p", schema, jsonSchema }));
  Deno.env.delete("LLM_PROVIDER");
});
