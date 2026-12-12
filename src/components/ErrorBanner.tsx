import { CloseIcon } from "./Icons";

export default function ErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div role="alert" className="mx-4 flex items-start gap-3 rounded-2xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">
      <p className="flex-1">{message}</p>
      <button onClick={onDismiss} aria-label="Dismiss" className="rounded p-0.5 hover:bg-red-100">
        <CloseIcon className="h-4 w-4" />
      </button>
    </div>
  );
}
