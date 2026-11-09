"use client";

import { useState } from "react";

/**
 * The shared half of the two Reports charts: one open bar at a time, and the card that reads it.
 * Hover and keyboard focus drive the same piece of state, so a person tabbing a series sees
 * exactly what a person pointing at it sees.
 */

export type ChartTipRow = { label: string; value: string };

export type ChartTipSide = keyof typeof SIDE;
export type ChartTipAlign = keyof typeof ALIGN;

/** Where the card sits against its bar. `inside` is for a bar too tall to breathe upwards. */
const SIDE = { above: "bottom-full mb-1.5", below: "top-full mt-1.5", inside: "top-1" };

/** Which way the card leans off the edge it is anchored to, so it stays inside the card. */
const ALIGN = { center: "left-1/2 -translate-x-1/2", end: "right-0", start: "left-0" };

/**
 * A purely visual echo of the bar's own accessible name, which carries the same figures.
 * `aria-hidden` keeps screen readers from reading a day twice, and `pointer-events-none` keeps
 * the card from stealing the hover from the bar next to it.
 */
export function ChartTooltip({
  align = "center",
  className = "",
  rows,
  side = "above",
  title,
}: {
  align?: ChartTipAlign;
  className?: string;
  rows: ChartTipRow[];
  side?: ChartTipSide;
  title: string;
}) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute z-20 w-max rounded-[8px] border border-line bg-surface px-2.5 py-2 shadow-overlay ${SIDE[side]} ${ALIGN[align]} ${className}`}
    >
      <p className="text-[11px] font-semibold leading-tight whitespace-nowrap text-navy">{title}</p>
      <dl className="mt-1 flex flex-col gap-px">
        {rows.map((row) => (
          <div className="flex items-baseline justify-between gap-3" key={row.label}>
            <dt className="text-[11px] leading-tight text-ink-soft">{row.label}</dt>
            <dd className="numeric text-[11px] font-medium leading-tight whitespace-nowrap text-navy">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Only the middle bars can carry a centred card: the first and the last would push it out of the
 * card on a phone, so they hang off their inner edge instead.
 */
export function tipAlign(index: number, count: number): ChartTipAlign {
  const share = (index + 0.5) / Math.max(count, 1);
  if (share <= 0.3) return "start";
  if (share >= 0.7) return "end";
  return "center";
}

/**
 * Hover lives on the wide surface (the column / the whole row), the rest on the bar itself, so the
 * pointer has an easy target while the ring, the name and a phone's tap hug the figure they
 * describe. One bar is open at a time: the next press replaces it, and leaving closes it.
 */
export function useChartTip(count: number) {
  const [held, setHeld] = useState<number | null>(null);
  // A filter change can shorten the series under a still-open tooltip; never index past the end.
  const index = held !== null && held < count ? held : null;

  const release = (position: number) =>
    setHeld((current) => (current === position ? null : current));

  return {
    // Spread onto the focusable bar.
    barProps: (position: number) => ({
      onBlur: () => release(position),
      onFocus: () => setHeld(position),
      onPointerDown: () => setHeld(position),
    }),
    // Spread onto the wider surface that answers the pointer.
    hoverProps: (position: number) => ({
      onMouseEnter: () => setHeld(position),
      onMouseLeave: () => release(position),
    }),
    index,
  };
}

/**
 * `@/lib/time` declares `server-only`, and these charts have to run in the browser to hold hover
 * state. Both helpers below mirror their server-side originals — same en-GB output, same em dash
 * for a figure the data does not carry — rather than reaching across the boundary.
 */

const dayFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** `dayLabel()` for a company day (`YYYY-MM-DD`) in the browser: "05 Nov 2026". */
export function chartDayLabel(companyDay: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(companyDay)) return companyDay;
  return dayFormatter.format(new Date(`${companyDay}T12:00:00Z`));
}

/** `formatDuration()` in the browser: "8h 05m", "45m", or an em dash when nothing was closed. */
export function chartDuration(totalMinutes: number | null): string {
  if (totalMinutes == null || !Number.isFinite(totalMinutes) || totalMinutes <= 0) return "—";
  const minutes = Math.round(totalMinutes);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return `${hours}h ${String(rest).padStart(2, "0")}m`;
}
