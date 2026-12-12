# VoiceFlow (web app)

**A hands-free list assistant that installs to your phone or computer like a native app. Talk or type, and an AI model keeps your list.**

**Live:** https://voiceflowpwa.vercel.app

This is the installable web (PWA) version of [VoiceFlow](https://github.com/renzium/voiceflow), the React Native app. It shares the same state machine and API contract, and runs on Vercel with a serverless function in front of the AI model: Groq or Google Gemini on their free tiers, or Claude.

Say *"add eggs, bread and coffee"*, *"take the bread off"* or *"what's on my list?"*. The browser turns your speech into text, the model works out what you meant and returns structured list changes, and the reply is spoken back.

## Highlights

- **Installable:** works offline for the app shell (service worker via `vite-plugin-pwa`). There's an Install button on Chrome, Edge and Android, and Add to Home Screen steps on iPhone.
- **Voice in and out:** the Web Speech API for listening (Chrome, Edge, Safari) and `speechSynthesis` for replies. Every browser also gets a text box.
- **Structured AI output:** the model answers in a strict shape (`reply`, `type`, `operations[]`), checked with Zod before anything changes. Claude enforces it with structured outputs; the free models are validated and fall back politely if they stray.
- **Swappable model:** one environment variable picks Groq, Gemini or Claude.
- **Clarification flow:** when a request is ambiguous ("remove it"), the assistant asks instead of guessing.
- **Typed state machine:** the voice loop (`Idle → Listening → Thinking → Speaking`) is a pure, unit-tested reducer.
- **The key stays on the server:** the browser only calls `/api/converse`. The function validates input with Zod, caps the payload size and rate-limits each address.

## How it fits together

```
Browser (React + Vite PWA)                 Vercel function             Groq · Gemini · Claude
 speech → useVoiceFlow + voiceReducer ──►  api/converse.ts  ──────────►  structured output
          ◄── reply + list operations ──   Zod · rate limit · key
```

| Path | What it is |
| --- | --- |
| `src/` | The React app: UI, speech, install prompt |
| `src/shared/` | State machine, API contract and client, shared with the native app |
| `api/converse.ts` | The serverless function that calls the AI model |
| `tests/` | API tests (validation, limits, providers with fakes) |

## Run it locally

```bash
npm install
cp .env.example .env.local     # then paste a free Groq (or Gemini) key into .env.local
npm run dev                    # http://localhost:5173
```

`npm run dev` also serves `/api/converse`, so it behaves like the deployed site. Without a key, the app shows "the assistant isn't set up yet". To try it with no key at all, set `VITE_API_URL=demo` in `.env.local` for the offline demo assistant.

```bash
npm test          # state machine + API tests
npm run build     # type-check and production build
```

## Deploy to Vercel

1. Get a free key: **Groq** at [console.groq.com/keys](https://console.groq.com/keys) (no card), or **Gemini** at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. In Vercel, **Add New → Project** and import this repository. Vercel detects Vite; keep the defaults.
3. Open **Settings → Environment Variables** and add `GROQ_API_KEY` (or `GEMINI_API_KEY`). Mark it **Sensitive**, then redeploy.
4. Open `https://<your-project>.vercel.app/api/converse`. `"configured": true` means the key is in place; it also shows the provider, model and limits.

To use Claude instead, set `ANTHROPIC_API_KEY` (and `AI_PROVIDER=claude` if other keys are set).

### Keeping costs down

| Setting (environment variable) | Default | What it does |
| --- | --- | --- |
| `DAILY_LIMIT_PER_USER` | `30` | Requests one person (address) can make per day |
| `DAILY_LIMIT_TOTAL` | `300` | Requests the whole site can make per day |
| `AI_MODEL` | Groq `qwen/qwen3.8-27b`, Gemini `gemini-flash-latest` | Free models change often; pick one from your console's model list |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | Used only with Claude |
| *(built in)* | 10 a minute | Burst limit per address |

- **Share the daily counts across servers (recommended):** in Vercel, open **Storage → Create → Upstash Redis** (free plan) and connect it to the project. It adds `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_*`), which the function picks up. Without it, each server instance counts separately, so the real daily totals can be a little higher.
- **Free tiers cost nothing:** when a free quota runs out, requests fail with a friendly "try again later"; nothing is charged.
- **With Claude:** in the [Claude Console](https://platform.claude.com), give this app its own workspace and set a monthly spend limit on it.
- **Privacy:** check each provider's terms. Free tiers may use what users say to improve their models, so don't put anything private in the list.
- Addresses are hashed before they're counted.

## Built with

React 19, TypeScript, Vite, Tailwind CSS, vite-plugin-pwa, Zod, the Anthropic TypeScript SDK and the OpenAI-style chat API (Groq, Gemini). Built with Claude Code; I planned, reviewed and tested the changes.
