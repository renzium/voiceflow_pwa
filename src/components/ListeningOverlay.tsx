import { useEffect, useState } from "react";

type Props = { startedAtMs: number; partial: string; onStop: () => void; onCancel: () => void };

export default function ListeningOverlay({ startedAtMs, partial, onStop, onCancel }: Props) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const secs = Math.max(0, Math.floor((now - startedAtMs) / 1000));

  return (
    <div role="dialog" aria-label="Listening" className="fixed inset-0 z-20 flex flex-col items-center justify-end bg-ink/70 backdrop-blur-sm">
      <div className="safe-bottom w-full max-w-md rounded-t-3xl bg-surface px-6 pt-6 text-center">
        <div className="relative mx-auto grid h-20 w-20 place-items-center">
          <span className="pulse-ring absolute inset-0 rounded-full bg-listening" />
          <span className="relative grid h-20 w-20 place-items-center rounded-full bg-listening text-white">
            <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10a7 7 0 0 0 14 0M12 17v5" strokeLinecap="round" />
            </svg>
          </span>
        </div>
        <p className="mt-3 text-sm font-semibold text-listening">Listening… 0:{String(secs).padStart(2, "0")}</p>
        <p className="mt-3 min-h-12 text-lg" aria-live="polite">
          {partial || <span className="text-muted">Say something like “add apples”</span>}
        </p>
        <div className="mt-5 grid grid-cols-2 gap-3 pb-2">
          <button onClick={onCancel} className="h-12 rounded-full border border-line font-semibold">
            Cancel
          </button>
          <button onClick={onStop} className="h-12 rounded-full bg-ink font-semibold text-white">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
