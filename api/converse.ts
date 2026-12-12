// Vercel serverless function: POST /api/converse.
// The browser sends what the user said plus their list; this asks an AI model what to change.
// The model is chosen by which key is set in Vercel's environment variables (never sent to the browser):
//   GROQ_API_KEY      -> Groq (free tier, no card)
//   GEMINI_API_KEY    -> Google Gemini (free tier)
//   ANTHROPIC_API_KEY -> Claude (paid per use)
// AI_PROVIDER ("groq" | "gemini" | "claude") picks one when several keys are set; AI_MODEL overrides
// the model for Groq/Gemini, CLAUDE_MODEL for Claude.
//
// Self-contained on purpose (imports only npm packages and erased types), so Vercel can run it
// without bundling anything from src/.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { ConverseError, ConverseRequest, ConverseResponse } from "../src/shared/contract.ts";

export const LIMITS = {
  maxHistoryTurns: 12,
  maxUtteranceChars: 500,
  maxListItems: 100,
  maxItemChars: 120,
} as const;

// ---------- Claude ----------

export interface Assistant {
  converse(req: ConverseRequest): Promise<ConverseResponse>;
}

// Haiku 5.5 is the cheapest current model and plenty for managing a list (about 40x cheaper
// than Opus 5.5). Set CLAUDE_MODEL in Vercel to switch, e.g. "claude-sonnet-5-5".
export const MODEL = process.env.CLAUDE_MODEL?.trim() || "claude-haiku-5-5";

/** Schema Claude must answer with (enforced by structured outputs). */
export const ReplySchema = z.object({
  type: z.enum(["answer", "clarification"]),
  reply: z.string(),
  operations: z.array(
    z.object({
      action: z.enum(["add", "remove", "clear"]),
      item: z.string(),
    }),
  ),
});

// Kept byte-stable so it can be prompt-cached; per-request data goes in messages.
export const SYSTEM_PROMPT = `You are VoiceFlow, a hands-free voice assistant that helps people manage a single list: groceries, to-dos, packing, whatever they're tracking.

Your replies are read aloud by text-to-speech, so keep them to one or two short, natural sentences with no markdown, bullet points, or emoji.

The user's words come from on-device speech recognition and may contain mis-hearings or missing punctuation. Interpret them generously. Ask a clarifying question only when acting on your best guess would likely be wrong, for example "remove it" when several items could match, or a request that is genuinely ambiguous. When you ask, set type to "clarification" and leave operations empty.

To change the list, use operations:
- add: a short, normalized item ("milk", "call mum", "book dentist appointment"). Split "eggs and bread" into separate adds. Don't add duplicates of items already on the list.
- remove: use the exact item text as it appears in the current list.
- clear: only when the user explicitly asks to empty or reset the whole list; item is "".

Confirm what you changed in the reply. If the user asks something unrelated to the list, answer briefly and leave operations empty.`;

const FALLBACK_REPLY: ConverseResponse = {
  type: "answer",
  reply: "Sorry, I can't help with that one. Try asking me something else.",
  operations: [],
};

function renderTurn(req: ConverseRequest): string {
  const list = req.list.length ? req.list.map((i) => `- ${i}`).join("\n") : "(empty)";
  return `<current_list>\n${list}\n</current_list>\n\n<utterance>${req.utterance}</utterance>`;
}

export function buildMessages(req: ConverseRequest): Anthropic.Beta.BetaMessageParam[] {
  const history = req.history.slice(-LIMITS.maxHistoryTurns);
  // The conversation must open with a user turn.
  const firstUser = history.findIndex((t) => t.role === "user");
  const trimmed = firstUser === -1 ? [] : history.slice(firstUser);
  return [
    ...trimmed.map((t) => ({ role: t.role, content: t.text })),
    { role: "user" as const, content: renderTurn(req) },
  ];
}

export class ClaudeAssistant implements Assistant {
  constructor(private client: Anthropic = new Anthropic()) {}

  async converse(req: ConverseRequest): Promise<ConverseResponse> {
    // Haiku has no server-side fallback; the larger models can retry a safety decline on one.
    const fallback = MODEL.startsWith("claude-haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
    const response = await this.client.beta.messages.parse({
      model: MODEL,
      // Replies are one or two sentences; this caps the worst case (thinking counts toward it).
      max_tokens: 4000,
      // Conversational turns: low effort keeps latency and cost down for voice.
      output_config: { effort: "low", format: betaZodOutputFormat(ReplySchema) },
      ...fallback,
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: buildMessages(req),
    });

    if (response.stop_reason === "refusal" || !response.parsed_output) {
      return FALLBACK_REPLY;
    }
    return response.parsed_output;
  }
}

// ---------- Free providers: Groq and Gemini (both speak the OpenAI-style chat API) ----------

export type ProviderName = "groq" | "gemini" | "claude";

const PRESETS = {
  // Check the model lists in each console; free models change often. Override with AI_MODEL.
  groq: { baseUrl: "https://api.groq.com/openai/v1", keyVar: "GROQ_API_KEY", model: "qwen/qwen3.8-27b" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyVar: "GEMINI_API_KEY", model: "gemini-flash-latest" },
} as const;

/** Which provider this deployment uses, or null when no key is set. */
export function activeProvider(env: Record<string, string | undefined> = process.env): ProviderName | null {
  const chosen = env.AI_PROVIDER?.trim().toLowerCase();
  if (chosen === "groq" || chosen === "gemini" || chosen === "claude") return chosen;
  if (env.GROQ_API_KEY) return "groq";
  if (env.GEMINI_API_KEY) return "gemini";
  if (env.ANTHROPIC_API_KEY) return "claude";
  return null;
}

export const modelFor = (p: ProviderName, env: Record<string, string | undefined> = process.env) =>
  p === "claude" ? MODEL : env.AI_MODEL?.trim() || PRESETS[p].model;

/** These models have no structured-output guarantee, so the shape is spelled out and then checked. */
const JSON_INSTRUCTIONS = `

Respond with only a JSON object and nothing else, in exactly this shape:
{"type": "answer" or "clarification", "reply": "what to say aloud", "operations": [{"action": "add" or "remove" or "clear", "item": "text"}]}`;

export class ProviderError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Pulls the JSON object out of a reply (skipping any <think> section) and checks its shape. */
export function parseReply(text: string): ConverseResponse | null {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = ReplySchema.safeParse(JSON.parse(cleaned.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export class OpenAICompatAssistant implements Assistant {
  constructor(
    private baseUrl: string,
    private apiKey: string,
    private model: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async converse(req: ConverseRequest): Promise<ConverseResponse> {
    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: "system", content: SYSTEM_PROMPT + JSON_INSTRUCTIONS }, ...buildMessages(req)],
        response_format: { type: "json_object" },
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new ProviderError(res.status, `${res.status} ${detail.slice(0, 300)}`);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
    return parseReply(body.choices?.[0]?.message?.content ?? "") ?? FALLBACK_REPLY;
  }
}

function makeAssistant(env: Record<string, string | undefined> = process.env): Assistant {
  const p = activeProvider(env);
  if (p === "claude") return new ClaudeAssistant();
  if (p === "groq" || p === "gemini") return new OpenAICompatAssistant(PRESETS[p].baseUrl, env[PRESETS[p].keyVar] ?? "", modelFor(p, env));
  throw new Error("No AI provider configured");
}

const providerReady = () => {
  const p = activeProvider();
  return !!p && !!process.env[p === "claude" ? "ANTHROPIC_API_KEY" : PRESETS[p].keyVar];
};

// ---------- Request handling ----------

/**
 * Fixed-window, in-memory rate limiter. Good enough for a single-instance demo
 * deployment; swap for Redis or the platform's limiter when scaling out.
 */
class RateLimiter {
  private hits = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private max = 30,
    private windowMs = 60_000,
    private now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const t = this.now();
    const entry = this.hits.get(key);
    if (!entry || t - entry.windowStart >= this.windowMs) {
      this.hits.set(key, { count: 1, windowStart: t });
      this.prune(t);
      return true;
    }
    entry.count += 1;
    return entry.count <= this.max;
  }

  private prune(t: number) {
    if (this.hits.size < 10_000) return;
    for (const [k, v] of this.hits) {
      if (t - v.windowStart >= this.windowMs) this.hits.delete(k);
    }
  }
}

const ConverseRequestSchema = z.object({
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().max(LIMITS.maxUtteranceChars),
      }),
    )
    .max(100),
  utterance: z.string().trim().min(1).max(LIMITS.maxUtteranceChars),
  list: z.array(z.string().max(LIMITS.maxItemChars)).max(LIMITS.maxListItems),
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status: number, code: ConverseError["error"]["code"], message: string) => json({ error: { code, message } } satisfies ConverseError, status);

// ---------- Limits, so visitors can't use up the API budget ----------
//
// 1. Burst: at most 10 requests a minute from one address (per server instance).
// 2. Daily, per person: DAILY_LIMIT_PER_USER requests a day from one address (default 30).
// 3. Daily, everyone together: DAILY_LIMIT_TOTAL requests a day for the whole site (default 300).
// Daily counts are shared across Vercel's server instances when an Upstash Redis store is
// connected (free tier is enough); otherwise each instance counts on its own.
// Free tiers also stop on their own when their daily quota runs out (requests fail, nothing is charged).
// With Claude, the hard stop is the spend limit you set in the Claude Console.

const limiter = new RateLimiter(10, 60_000);
const intEnv = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

interface Counter {
  readonly shared: boolean;
  /** Adds one to `key` and returns the new count. The key expires after `ttlSeconds`. */
  incr(key: string, ttlSeconds: number): Promise<number>;
}

class MemoryCounter implements Counter {
  readonly shared = false;
  private counts = new Map<string, { n: number; expires: number }>();
  async incr(key: string, ttlSeconds: number) {
    const now = Date.now();
    const hit = this.counts.get(key);
    const entry = hit && hit.expires > now ? hit : { n: 0, expires: now + ttlSeconds * 1000 };
    entry.n += 1;
    this.counts.set(key, entry);
    if (this.counts.size > 20_000) for (const [k, v] of this.counts) if (v.expires <= now) this.counts.delete(k);
    return entry.n;
  }
}

/** Upstash Redis over its REST API (no extra package). */
class UpstashCounter implements Counter {
  readonly shared = true;
  constructor(private url: string, private token: string) {}
  async incr(key: string, ttlSeconds: number) {
    const res = await fetch(`${this.url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify([["INCR", key], ["EXPIRE", key, String(ttlSeconds)]]),
    });
    if (!res.ok) throw new Error(`Upstash ${res.status}`);
    const [first] = (await res.json()) as { result?: number; error?: string }[];
    if (typeof first?.result !== "number") throw new Error(first?.error ?? "Upstash: unexpected reply");
    return first.result;
  }
}

const memoryCounter = new MemoryCounter();
function counter(): Counter {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  return url && token ? new UpstashCounter(url, token) : memoryCounter;
}

/** Addresses are hashed before they're stored. */
async function hashIp(ip: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`voiceflow:${ip}`));
  return Buffer.from(digest).toString("base64url").slice(0, 22);
}

export type Limits = { perUser: number; total: number };
export const dailyLimits = (): Limits => ({ perUser: intEnv("DAILY_LIMIT_PER_USER", 30), total: intEnv("DAILY_LIMIT_TOTAL", 300) });

/** Counts this request against today's limits. Returns an error response when a limit is reached. */
export async function checkDailyLimits(ip: string, limits = dailyLimits(), store: Counter = counter()): Promise<Response | null> {
  const day = new Date().toISOString().slice(0, 10);
  const ttl = 2 * 86_400;
  let mine: number, all: number;
  try {
    [mine, all] = await Promise.all([store.incr(`vf:${day}:u:${await hashIp(ip)}`, ttl), store.incr(`vf:${day}:all`, ttl)]);
  } catch (err) {
    // If the shared store is down, keep limiting with this instance's own counts.
    console.error("[limits] shared counter failed, using per-instance counts:", err);
    if (store === memoryCounter) throw err;
    return checkDailyLimits(ip, limits, memoryCounter);
  }
  if (mine > limits.perUser) {
    return fail(429, "RATE_LIMITED", `You've used today's ${limits.perUser} requests. It resets tomorrow.`);
  }
  if (all > limits.total) {
    return fail(429, "RATE_LIMITED", "VoiceFlow has reached its limit for today. Please try again tomorrow.");
  }
  return null;
}
const defaultMake = () => makeAssistant();
let cached: Assistant | null = null;

/** Exported for tests: the whole request → response path with an injectable assistant. */
export async function handle(request: Request, make: () => Assistant = defaultMake, limits = dailyLimits(), store: Counter = counter()): Promise<Response> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!limiter.allow(ip)) return fail(429, "RATE_LIMITED", "Too many requests. Please slow down.");
  if (make === defaultMake && !providerReady()) {
    return fail(503, "UPSTREAM", "The assistant isn't set up yet (add GROQ_API_KEY or GEMINI_API_KEY on the server).");
  }
  if (Number(request.headers.get("content-length") ?? 0) > 64 * 1024) return fail(413, "BAD_REQUEST", "Request too large");

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return fail(400, "BAD_REQUEST", "Malformed JSON body");
  }
  const parsed = ConverseRequestSchema.safeParse(raw);
  if (!parsed.success) return fail(400, "BAD_REQUEST", parsed.error.issues[0]?.message ?? "Invalid request");

  // Only well-formed requests count toward the daily limits.
  const limited = await checkDailyLimits(ip, limits, store);
  if (limited) return limited;

  try {
    const assistant = make === defaultMake ? (cached ??= make()) : make();
    return json(await assistant.converse(parsed.data));
  } catch (err) {
    if (err instanceof ProviderError) {
      console.error(`[${activeProvider()}] ${err.message}`);
      if (err.status === 429) return fail(503, "UPSTREAM", "The free AI service is busy or has used today's quota. Please try again later.");
      return fail(502, "UPSTREAM", "The assistant is unavailable right now.");
    }
    if (err instanceof DOMException && err.name === "TimeoutError") return fail(504, "UPSTREAM", "The assistant took too long. Please try again.");
    if (err instanceof Anthropic.RateLimitError) return fail(503, "UPSTREAM", "The assistant is busy. Please try again in a moment.");
    if (err instanceof Anthropic.AuthenticationError) {
      console.error("[anthropic] authentication failed: check ANTHROPIC_API_KEY");
      return fail(502, "UPSTREAM", "The assistant is unavailable right now.");
    }
    if (err instanceof Anthropic.APIError) {
      console.error(`[anthropic] ${err.status ?? "connection"}: ${err.message}`);
      return fail(502, "UPSTREAM", "The assistant is unavailable right now.");
    }
    console.error(err);
    return fail(500, "INTERNAL", "Something went wrong.");
  }
}

export function POST(request: Request) {
  return handle(request);
}

/** Health check: is a key set, which provider and model, and which limits apply (no secrets). */
export function GET() {
  const provider = activeProvider();
  return json({
    ok: true,
    configured: providerReady(),
    provider,
    model: provider ? modelFor(provider) : null,
    dailyLimits: dailyLimits(),
    sharedLimits: counter().shared,
  });
}
