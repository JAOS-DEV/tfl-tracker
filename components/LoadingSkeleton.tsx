export function RouteCardSkeleton(): React.ReactElement {
  return (
    <div
      className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
      aria-busy="true"
      aria-live="polite"
    >
      <p className="text-sm text-zinc-600 dark:text-zinc-300">
        Loading route information…
      </p>
      <div className="mt-3 motion-safe:animate-pulse">
        <div className="h-6 w-32 rounded bg-zinc-200 dark:bg-zinc-700" />
        <div className="mt-3 h-4 w-64 rounded bg-zinc-200 dark:bg-zinc-700" />
        <div className="mt-6 space-y-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="h-10 rounded-lg bg-zinc-100 dark:bg-zinc-800"
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function BusListSkeleton(): React.ReactElement {
  return (
    <ul className="mt-2 space-y-1.5" aria-hidden="true">
      {Array.from({ length: 3 }).map((_, index) => (
        <li
          key={index}
          className="motion-safe:animate-pulse rounded-lg border-l-4 border-l-zinc-300 bg-zinc-100 px-2.5 py-2 dark:border-l-zinc-600 dark:bg-zinc-800"
        >
          <div className="h-4 w-40 rounded bg-zinc-200 dark:bg-zinc-700" />
          <div className="mt-2 h-3 w-56 rounded bg-zinc-200 dark:bg-zinc-700" />
        </li>
      ))}
    </ul>
  );
}
