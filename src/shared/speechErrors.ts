// Kept free of browser APIs so it can be unit-tested in Node.

/** Human-friendly messages for recognizer error codes. */
export function describeSpeechError(code: string): string | null {
  switch (code) {
    case "aborted":
      return null; // user cancelled
    case "no-speech":
    case "speech-timeout":
      return "I didn't catch that. Tap the mic and try again.";
    case "not-allowed":
      return "Microphone or speech permission is off. Enable it in your settings to talk to VoiceFlow.";
    case "service-not-allowed":
    case "language-not-supported":
      return "Speech recognition isn't available on this device.";
    case "network":
      return "Speech recognition needs a connection on this device. Check your network.";
    case "busy":
      return "The microphone is busy. Try again in a moment.";
    default:
      return "Something went wrong while listening. Please try again.";
  }
}
