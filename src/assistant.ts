import { DemoAssistant, HttpAssistant, type Assistant } from "./shared/Assistant";

/**
 * Where the app sends what the user said (VITE_API_URL, optional):
 *   not set     -> this site's own /api/converse (the Vercel function, or the dev server locally)
 *   "demo"      -> offline demo mode, no Claude calls
 *   "https://…" -> a VoiceFlow API hosted elsewhere
 */
export function createAssistant(): Assistant {
  const url = (import.meta.env.VITE_API_URL as string | undefined)?.trim() || "/";
  if (url === "demo") return new DemoAssistant();
  return new HttpAssistant(url === "/" ? window.location.origin : url);
}

export { AssistantError, DemoAssistant } from "./shared/Assistant";
