import { useEffect, useRef } from "react";
import type { TranscriptItem } from "../shared/types";

export default function Transcript({ items, voice }: { items: TranscriptItem[]; voice: boolean }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [items.length]);

  if (items.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
        <h2 className="text-lg font-bold">Hands-free lists</h2>
        <p className="mt-1 text-sm text-muted">
          {voice ? "Tap the mic and talk naturally, or type: " : "Type naturally: "}
          “add eggs, bread and coffee”, “take bread off”, or “what’s on my list?”
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 space-y-3 overflow-y-auto px-4 py-2" aria-live="polite">
      {items.map((item) =>
        item.role === "user" ? (
          <div key={item.id} className="flex justify-end">
            <p className="max-w-[80%] rounded-2xl rounded-br-md bg-primary px-4 py-2 text-[15px] text-white">{item.text}</p>
          </div>
        ) : (
          <div key={item.id} className="flex items-end gap-2">
            <img src="/icons/icon-192.png" alt="" className="h-7 w-7 rounded-lg" />
            <p
              className={`max-w-[80%] rounded-2xl rounded-bl-md border px-4 py-2 text-[15px] ${
                item.role === "clarification"
                  ? "border-orange-300 bg-orange-50 text-orange-900"
                  : "border-line bg-surface"
              }`}
            >
              {item.role === "clarification" && <span className="mb-0.5 block text-xs font-bold">Needs a detail</span>}
              {item.text}
            </p>
          </div>
        ),
      )}
      <div ref={endRef} />
    </div>
  );
}
