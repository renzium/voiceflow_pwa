// Vercel serverless function: POST /api/converse.
// The browser sends what the user said plus their list; this calls Claude with the
// ANTHROPIC_API_KEY that lives only in Vercel's environment variables, never in the browser.
//
// Self-contained on purpose (imports only npm packages and erased types), so Vercel can run it
// without bundling anything from src/.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { ConverseError, ConverseRequest, ConverseResponse } from "../src/shared/contract.ts";

export const LIMITS = {
  maxHistoryTurns: 20,
  maxUtteranceChars: 1000,
  maxListItems: 100,
  maxItemChars: 120,
} as const;

// ---------- Claude ----------

export interface Assistant {
  converse(req: ConverseRequest): Promise<ConverseResponse>;
}

export const MODEL = "claude-opus-5-5";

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
    const response = await this.client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // Conversational turns: low effort keeps latency down for voice.
      output_config: { effort: "low", format: betaZodOutputFormat(ReplySchema) },
      // On a safety decline, let the API retry on its recommended fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: buildMessages(req),
    });

    if (response.stop_reason === "refusal" || !response.parsed_output) {
      return FALLBACK_REPLY;
    }
    return response.parsed_output;
  }
}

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

// Per warm instance. Keeps one visitor from burning through the API budget; also set a
// monthly spend limit in the Anthropic Console, since serverless instances don't share memory.
const limiter = new RateLimiter(20, 60_000);
const defaultMake = () => new ClaudeAssistant();
let cached: Assistant | null = null;

/** Exported for tests: the whole request → response path with an injectable assistant. */
export async function handle(request: Request, make: () => Assistant = defaultMake): Promise<Response> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!limiter.allow(ip)) return fail(429, "RATE_LIMITED", "Too many requests. Please slow down.");
  if (make === defaultMake && !process.env.ANTHROPIC_API_KEY) {
    return fail(503, "UPSTREAM", "The assistant isn't set up yet (missing ANTHROPIC_API_KEY on the server).");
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

  try {
    const assistant = make === defaultMake ? (cached ??= make()) : make();
    return json(await assistant.converse(parsed.data));
  } catch (err) {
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

export function GET() {
  return json({ ok: true, configured: !!process.env.ANTHROPIC_API_KEY });
}
