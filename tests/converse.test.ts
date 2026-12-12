import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { ClaudeAssistant, MODEL, OpenAICompatAssistant, ProviderError, activeProvider, buildMessages, checkDailyLimits, handle, modelFor, parseReply } from "../api/converse.ts";

test("buildMessages drops leading assistant turns and appends the current turn", () => {
  const msgs = buildMessages({
    history: [
      { role: "assistant", text: "Hi! What should I add?" },
      { role: "user", text: "add eggs" },
      { role: "assistant", text: "Added eggs." },
    ],
    utterance: "and bread",
    list: ["eggs"],
  });
  assert.equal(msgs.length, 3);
  assert.equal(msgs[0].role, "user");
  const last = msgs.at(-1)!;
  assert.equal(last.role, "user");
  assert.match(String(last.content), /<current_list>\n- eggs\n<\/current_list>/);
  assert.match(String(last.content), /<utterance>and bread<\/utterance>/);
});

test("buildMessages marks an empty list", () => {
  const msgs = buildMessages({ history: [], utterance: "what's on my list", list: [] });
  assert.match(String(msgs[0].content), /\(empty\)/);
});

function fakeClient(result: object) {
  const seen: any[] = [];
  const client = { beta: { messages: { parse: async (p: any) => (seen.push(p), result) } } };
  return { client: client as unknown as Anthropic, seen };
}

test("ClaudeAssistant returns parsed structured output", async () => {
  const out = { type: "answer", reply: "Added milk.", operations: [{ action: "add", item: "milk" }] };
  const { client, seen } = fakeClient({ stop_reason: "end_turn", parsed_output: out });
  const res = await new ClaudeAssistant(client).converse({ history: [], utterance: "milk", list: [] });
  assert.deepEqual(res, out);
  assert.equal(seen[0].model, MODEL);
  assert.equal(seen[0].model, "claude-haiku-5-5");
  // Haiku has no server-side fallback, so none is requested.
  assert.equal(seen[0].fallbacks, undefined);
});

test("ClaudeAssistant degrades gracefully on refusal", async () => {
  const { client } = fakeClient({ stop_reason: "refusal", parsed_output: null });
  const res = await new ClaudeAssistant(client).converse({ history: [], utterance: "x", list: [] });
  assert.equal(res.type, "answer");
  assert.deepEqual(res.operations, []);
});

const post = (body: unknown, ip = "1.2.3.4") =>
  new Request("http://localhost/api/converse", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });

test("handle validates the request body", async () => {
  const fake = { converse: async () => ({ type: "answer" as const, reply: "ok", operations: [] }) };
  const res = await handle(post({ history: [], utterance: "   ", list: [] }, "10.0.0.1"), () => fake);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, "BAD_REQUEST");
});

test("handle returns the assistant's reply", async () => {
  const reply = { type: "answer" as const, reply: "Added milk.", operations: [{ action: "add" as const, item: "milk" }] };
  const res = await handle(post({ history: [], utterance: "add milk", list: [] }, "10.0.0.2"), () => ({ converse: async () => reply }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), reply);
});

test("handle rate-limits one address", async () => {
  const fake = () => ({ converse: async () => ({ type: "answer" as const, reply: "ok", operations: [] }) });
  let last = 200;
  for (let i = 0; i < 11; i++) last = (await handle(post({ history: [], utterance: "hi", list: [] }, "10.0.0.3"), fake)).status;
  assert.equal(last, 429);
});

function memoryStore() {
  const m = new Map<string, number>();
  return { shared: false, incr: async (k: string) => (m.set(k, (m.get(k) ?? 0) + 1), m.get(k)!) };
}

test("daily limit per person", async () => {
  const store = memoryStore();
  const limits = { perUser: 2, total: 100 };
  assert.equal(await checkDailyLimits("5.5.5.5", limits, store), null);
  assert.equal(await checkDailyLimits("5.5.5.5", limits, store), null);
  const third = await checkDailyLimits("5.5.5.5", limits, store);
  assert.equal(third?.status, 429);
  assert.match((await third!.json()).error.message, /today's 2 requests/);
  // Someone else still gets through.
  assert.equal(await checkDailyLimits("6.6.6.6", limits, store), null);
});

test("daily limit for the whole site", async () => {
  const store = memoryStore();
  const limits = { perUser: 100, total: 2 };
  await checkDailyLimits("1.1.1.1", limits, store);
  await checkDailyLimits("2.2.2.2", limits, store);
  const res = await checkDailyLimits("3.3.3.3", limits, store);
  assert.equal(res?.status, 429);
  assert.match((await res!.json()).error.message, /limit for today/);
});

test("rejected requests don't use up the daily limit", async () => {
  const store = memoryStore();
  const fake = () => ({ converse: async () => ({ type: "answer" as const, reply: "ok", operations: [] }) });
  const bad = await handle(post({ history: [], utterance: "", list: [] }, "10.0.0.9"), fake, { perUser: 1, total: 1 }, store);
  assert.equal(bad.status, 400);
  const good = await handle(post({ history: [], utterance: "add tea", list: [] }, "10.0.0.9"), fake, { perUser: 1, total: 1 }, store);
  assert.equal(good.status, 200);
});

test("the provider follows whichever key is set", () => {
  assert.equal(activeProvider({}), null);
  assert.equal(activeProvider({ GROQ_API_KEY: "x" }), "groq");
  assert.equal(activeProvider({ GEMINI_API_KEY: "x" }), "gemini");
  assert.equal(activeProvider({ ANTHROPIC_API_KEY: "x" }), "claude");
  assert.equal(activeProvider({ GROQ_API_KEY: "x", GEMINI_API_KEY: "y", AI_PROVIDER: "gemini" }), "gemini");
  assert.equal(modelFor("groq", { AI_MODEL: "some/model" }), "some/model");
});

test("parseReply skips thinking and checks the shape", () => {
  const ok = parseReply('<think>they want milk</think>\n{"type":"answer","reply":"Added milk.","operations":[{"action":"add","item":"milk"}]}');
  assert.deepEqual(ok, { type: "answer", reply: "Added milk.", operations: [{ action: "add", item: "milk" }] });
  assert.equal(parseReply("Sure! I added milk."), null);
  assert.equal(parseReply('{"type":"shout","reply":"x","operations":[]}'), null);
});

function fakeFetch(status: number, content: string) {
  const seen: any[] = [];
  const f = (async (url: string, init: RequestInit) => {
    seen.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).authorization });
    return new Response(status === 200 ? JSON.stringify({ choices: [{ message: { content } }] }) : content, { status });
  }) as unknown as typeof fetch;
  return { f, seen };
}

test("Groq/Gemini assistant sends the list and returns the parsed reply", async () => {
  const { f, seen } = fakeFetch(200, '{"type":"answer","reply":"Added eggs.","operations":[{"action":"add","item":"eggs"}]}');
  const a = new OpenAICompatAssistant("https://api.example.com/v1", "key123", "test-model", f);
  const res = await a.converse({ history: [], utterance: "add eggs", list: ["milk"] });
  assert.equal(res.reply, "Added eggs.");
  assert.equal(seen[0].url, "https://api.example.com/v1/chat/completions");
  assert.equal(seen[0].auth, "Bearer key123");
  assert.equal(seen[0].body.model, "test-model");
  assert.equal(seen[0].body.response_format.type, "json_object");
  assert.match(seen[0].body.messages.at(-1).content, /- milk/);
});

test("an unreadable reply becomes a polite fallback", async () => {
  const { f } = fakeFetch(200, "I am not JSON");
  const res = await new OpenAICompatAssistant("https://x/v1", "k", "m", f).converse({ history: [], utterance: "hi", list: [] });
  assert.deepEqual(res.operations, []);
  assert.match(res.reply, /Sorry/);
});

test("a used-up free quota is reported clearly", async () => {
  const { f } = fakeFetch(429, "rate limit");
  const make = () => new OpenAICompatAssistant("https://x/v1", "k", "m", f);
  const res = await handle(post({ history: [], utterance: "add tea", list: [] }, "10.0.0.20"), make, { perUser: 9, total: 9 }, memoryStore());
  assert.equal(res.status, 503);
  assert.match((await res.json()).error.message, /quota/);
  assert.ok(new ProviderError(429, "x") instanceof Error);
});
