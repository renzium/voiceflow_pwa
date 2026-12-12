import ErrorBanner from "./components/ErrorBanner";
import { ResetIcon } from "./components/Icons";
import InstallPrompt from "./components/InstallPrompt";
import ListeningOverlay from "./components/ListeningOverlay";
import ListPanel from "./components/ListPanel";
import Composer from "./components/Composer";
import Transcript from "./components/Transcript";
import { useVoiceFlow } from "./useVoiceFlow";
import type { Phase, Scenario } from "./shared/types";

const STATUS: Record<Phase["kind"], string> = {
  Idle: "Ready",
  Listening: "Listening…",
  Thinking: "Thinking…",
  Speaking: "Speaking…",
  Error: "Needs attention",
};

const SCENARIOS: Scenario[] = ["success", "clarify", "networkError", "serverError"];

export default function App() {
  const vf = useVoiceFlow();
  const { phase, transcript, list } = vf.state;
  const demo = vf.mode === "demo";

  return (
    <div className="mx-auto flex h-full max-w-md flex-col bg-bg">
      <header className="safe-top sticky top-0 z-10 border-b border-line bg-surface">
        <div className="flex items-center gap-3 px-4 py-3">
          <img src="/icons/icon-192.png" alt="" className="h-9 w-9 rounded-xl" />
          <div className="flex-1">
            <h1 className="text-[17px] font-extrabold leading-tight">VoiceFlow</h1>
            <p className="text-xs text-muted" aria-live="polite">{STATUS[phase.kind]}</p>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${demo ? "bg-slate-100 text-muted" : "bg-primary-soft text-primary"}`}
          >
            {demo ? "Demo" : "Claude"}
          </span>
          <button onClick={vf.reset} aria-label="Start over" className="p-1 text-muted hover:text-ink">
            <ResetIcon className="h-5 w-5" />
          </button>
        </div>
      </header>

      {demo && (
        <div className="flex flex-wrap gap-1.5 px-4 pt-3" aria-label="Demo scenarios">
          {SCENARIOS.map((s) => (
            <button
              key={s}
              onClick={() => vf.setScenario(s)}
              className={`rounded-full px-2.5 py-1 text-xs ${vf.scenario === s ? "bg-ink text-white" : "bg-slate-200"}`}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      <main className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
        <InstallPrompt />
        <ListPanel items={list} />
        {phase.kind === "Error" && <ErrorBanner message={phase.message} onDismiss={vf.dismissError} />}
        <Transcript items={transcript} voice={vf.voiceInputAvailable} />
      </main>

      <Composer phase={phase} voice={vf.voiceInputAvailable} onSubmit={vf.submitText} onMic={vf.startListening} />

      {phase.kind === "Listening" && (
        <ListeningOverlay
          startedAtMs={phase.startedAtMs}
          partial={phase.partial}
          onStop={vf.stopListening}
          onCancel={vf.cancelListening}
        />
      )}
    </div>
  );
}
