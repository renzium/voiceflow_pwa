import { useState } from "react";
import type { Phase } from "../shared/types";
import { MicIcon, SendIcon, SpeakerIcon } from "./Icons";

type Props = {
  phase: Phase;
  voice: boolean;
  onSubmit: (text: string) => void;
  onMic: () => void;
};

/** Text box plus mic. The mic only shows when the browser supports speech recognition. */
export default function Composer({ phase, voice, onSubmit, onMic }: Props) {
  const [text, setText] = useState("");
  const thinking = phase.kind === "Thinking";
  const speaking = phase.kind === "Speaking";
  const canSend = text.trim().length > 0 && !thinking;

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend) return;
    onSubmit(text);
    setText("");
  };

  return (
    <form onSubmit={send} className="safe-bottom border-t border-line bg-surface px-4 pt-3">
      <div className="flex items-center gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={voice ? "Type or tap the mic…" : "Type a request…"}
          aria-label="Message"
          maxLength={1000}
          enterKeyHint="send"
          className="h-12 min-w-0 flex-1 rounded-full border border-line bg-bg px-4 text-base outline-none focus:border-primary"
        />
        {text.trim() || !voice ? (
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-primary text-white disabled:opacity-40"
          >
            {thinking ? <Spinner /> : <SendIcon className="h-5 w-5" />}
          </button>
        ) : (
          <span className="relative grid h-12 w-12 shrink-0 place-items-center">
            {speaking && <span className="pulse-ring absolute inset-0 rounded-full bg-speaking" />}
            <button
              type="button"
              onClick={onMic}
              disabled={thinking}
              aria-label={speaking ? "Interrupt and talk" : "Talk"}
              className={`relative grid h-12 w-12 place-items-center rounded-full text-white disabled:opacity-60 ${
                speaking ? "bg-speaking" : "bg-primary"
              }`}
            >
              {thinking ? <Spinner /> : speaking ? <SpeakerIcon className="h-5 w-5" /> : <MicIcon className="h-5 w-5" />}
            </button>
          </span>
        )}
      </div>
      {!voice && (
        <p className="mt-2 text-center text-[11px] text-muted">
          Voice input isn’t supported in this browser. Replies are still spoken.
        </p>
      )}
    </form>
  );
}

function Spinner() {
  return <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-label="Thinking" />;
}
