"use client";

import { ChartTooltip, useChartTip, type ChartTipRow } from "./chart-tooltip";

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
 * Hovering or focusing a bar opens the same figures again, because a bar next to nothing else
 * is hard to judge.
 */
export function BreakdownBars({ rows, unit }: { rows: BreakdownRow[]; unit: string }) {
  const { barProps, hoverProps, index } = useChartTip(rows.length);
  const max = Math.max(1, ...rows.map((row) => row.value));

  if (rows.length === 0) {
    return (
      <div className="rounded-[8px] bg-canvas px-4 py-6 text-center">
        <p className="text-xs text-ink-soft">Nothing to compare in this period.</p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row, position) => {
        const active = index === position;
        // Only what the row was given. `unit` is a context, not always a denominator — the overview
        // passes "employees on the roster" beside a count of checked-out people — so nothing here
        // divides, and the three lines are stated rather than compared.
        const lines: ChartTipRow[] = [
          { label: "Count", value: String(row.value) },
          { label: "Details", value: row.caption },
          { label: "Against", value: unit },
        ];

        return (
          // The whole row answers the pointer; the bar itself answers the keyboard and a tap.
          <li key={row.label} {...hoverProps(position)}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm font-medium text-navy">{row.label}</span>
              <span className="numeric shrink-0 text-sm text-ink-soft">{row.caption}</span>
            </div>
            <div className="relative mt-1.5">
              <div
                {...barProps(position)}
                aria-label={`${row.label}: ${lines
                  .map((line) => `${line.label} ${line.value}`)
                  .join(", ")}.`}
                className="h-2 w-full rounded-full outline-offset-2"
                role="img"
                tabIndex={0}
              >
                <span aria-hidden className="block h-full overflow-hidden rounded-full bg-canvas">
                  <span
                    className={`block h-full rounded-full transition-colors duration-150 ease-out ${
                      active ? "bg-cyan" : "bg-cyan/70"
                    }`}
                    style={{
                      width: `${Math.max((row.value / max) * 100, row.value === 0 ? 0 : 4)}%`,
                    }}
                  />
                </span>
              </div>
              {/* Anchored to the row's left edge so the card can never leave the card. */}
              {active ? (
                <ChartTooltip
                  align="start"
                  className="max-w-[14rem]"
                  rows={lines}
                  side="below"
                  title={row.label}
                />
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
