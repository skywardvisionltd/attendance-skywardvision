export type BreakdownRow = {
  label: string;
  /** The number the bar length represents. */
  value: number;
  /** The same figure stated in the unit an administrator reads, shown beside the bar. */
  caption: string;
};

/**
 * Horizontal comparison bars for grouped figures — departments, statuses, anything already
 * counted by a query. The caption carries the real number; the bar only shows relative size.
 */
export function BreakdownBars({ rows, unit }: { rows: BreakdownRow[]; unit: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value));

  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <li key={row.label}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-sm font-medium text-navy">{row.label}</span>
            <span className="numeric shrink-0 text-sm text-ink-soft">{row.caption}</span>
          </div>
          <span
            aria-hidden
            className="mt-1.5 block h-2 overflow-hidden rounded-full bg-canvas"
          >
            <span
              className="block h-full rounded-full bg-cyan/70"
              style={{ width: `${Math.max((row.value / max) * 100, row.value === 0 ? 0 : 4)}%` }}
            />
          </span>
          <span className="sr-only">
            {row.value} of {unit}
          </span>
        </li>
      ))}
    </ul>
  );
}
