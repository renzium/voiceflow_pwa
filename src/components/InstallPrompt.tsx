import { useEffect, useState } from "react";
import { CloseIcon, DownloadIcon } from "./Icons";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const DISMISS_KEY = "voiceflow.installHintDismissed";
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** "Install app" on Chrome/Edge/Android; Add-to-Home-Screen steps on iOS Safari. */
export default function InstallPrompt() {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === "1");

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallEvent);
    };
    const onInstalled = () => setEvent(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (dismissed || isStandalone()) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setDismissed(true);
  };

  if (event) {
    return (
      <Banner onDismiss={dismiss}>
        <span className="flex-1">Install VoiceFlow on this device for one-tap access.</span>
        <button
          onClick={async () => {
            await event.prompt();
            await event.userChoice;
            setEvent(null);
          }}
          className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-white"
        >
          <DownloadIcon className="h-3.5 w-3.5" /> Install
        </button>
      </Banner>
    );
  }

  if (isIOS()) {
    return (
      <Banner onDismiss={dismiss}>
        <span className="flex-1">
          To install: tap <b>Share</b> <ShareGlyph /> then <b>Add to Home Screen</b>.
        </span>
      </Banner>
    );
  }

  return null;
}

function Banner({ children, onDismiss }: { children: React.ReactNode; onDismiss: () => void }) {
  return (
    <div className="mx-4 flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 text-sm">
      {children}
      <button onClick={onDismiss} aria-label="Dismiss" className="text-muted">
        <CloseIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="inline h-4 w-4 -translate-y-0.5 text-primary" fill="none" stroke="currentColor" strokeWidth="2" aria-label="Share icon">
      <path d="M12 3v12M8 7l4-4 4 4M5 12v8h14v-8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
