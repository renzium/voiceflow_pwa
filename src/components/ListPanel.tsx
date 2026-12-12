export default function ListPanel({ items }: { items: string[] }) {
  return (
    <section aria-label="Your list" className="mx-4 rounded-2xl border border-line bg-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-bold">Your list</h2>
        <span className="text-xs text-muted">{items.length} {items.length === 1 ? "item" : "items"}</span>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted">Nothing yet. Try “add milk and eggs”.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {items.map((item) => (
            <li key={item} className="rounded-full bg-primary-soft px-3 py-1 text-sm font-medium text-primary">
              {item}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
