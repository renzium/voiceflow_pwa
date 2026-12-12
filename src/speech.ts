// Browser speech: Web Speech API for recognition, speechSynthesis for replies.
// Recognition is optional: Chrome, Edge and Safari support it, Firefox doesn't,
// and some installed (standalone) iOS web apps block it. The UI always offers typing.

type RecognitionResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;

export interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: RecognitionResultList }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionCtor = new () => Recognition;

const Ctor: RecognitionCtor | undefined =
  typeof window === "undefined"
    ? undefined
    : ((window as unknown as Record<string, RecognitionCtor | undefined>).SpeechRecognition ??
      (window as unknown as Record<string, RecognitionCtor | undefined>).webkitSpeechRecognition);

export const voiceInputAvailable = Ctor != null;

export function createRecognition(): Recognition | null {
  if (!Ctor) return null;
  const r = new Ctor();
  r.lang = "en-US";
  r.interimResults = true;
  r.continuous = false;
  return r;
}

/** Joins every result segment into one transcript (Chrome splits long phrases). */
export function transcriptOf(results: RecognitionResultList): string {
  return Array.from(results, (r) => r[0]?.transcript ?? "").join("");
}

// ---- Text-to-speech -------------------------------------------------------

const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
let primed = false;

/**
 * iOS only lets a page speak after speech was started inside a user gesture.
 * Call this from a tap handler; it speaks an empty utterance once.
 */
export function primeSpeech() {
  if (!synth || primed) return;
  primed = true;
  synth.speak(new SpeechSynthesisUtterance(""));
}

/** Speaks the text. Resolves when it finishes, is stopped, or fails. */
export function speak(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (!synth) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.onend = () => resolve();
    u.onerror = () => resolve();
    synth.cancel();
    synth.speak(u);
  });
}

export function stopSpeaking() {
  synth?.cancel();
}
