"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { controlClass } from "@/components/ui/field";
import { useFilterParams } from "@/components/ui/filter-controls";
import {
  calendarDaysBetween,
  readCalendarDate,
  shiftCalendarDate,
} from "@/lib/date-range";

/**
 * Steps the selected period back and forth a whole window at a time. The endpoints live in the
 * URL, so the numbers on the page always come from the same range the controls show.
 */
export function AttendanceRangeNav({
  from,
  to,
  today,
}: {
  from: string;
  to: string;
  today: string;
}) {
  const { set, pending } = useFilterParams();

  const length = Math.max(1, calendarDaysBetween(from, to));
  // The server pulls a window that ends past today back to today, so the bar stops there too.
  const atToday = to >= today;

  const apply = (nextFrom: string, nextTo: string) => {
    const parsedFrom = readCalendarDate(nextFrom);
    const parsedTo = readCalendarDate(nextTo);
    if (!parsedFrom || !parsedTo) return;
    set({ from: parsedFrom, to: parsedTo > today ? today : parsedTo, date: "" });
  };

  const shift = (direction: -1 | 1) => {
    apply(shiftCalendarDate(from, direction * length), shiftCalendarDate(to, direction * length));
  };

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="flex items-center gap-1">
        <IconButton label="Earlier period" onClick={() => shift(-1)}>
          <ChevronLeft className="size-4" aria-hidden />
        </IconButton>
        <IconButton disabled={atToday} label="Later period" onClick={() => shift(1)}>
          <ChevronRight className="size-4" aria-hidden />
        </IconButton>
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
          Custom period
        </p>
        <p className="numeric mt-0.5 text-xs text-ink-soft">
          {length} day{length === 1 ? "" : "s"} · ends {to}
        </p>
      </div>

      <div className="w-[9.75rem] min-w-0">
        <label className="sr-only" htmlFor="range-from">
          From date
        </label>
        <input
          className={`${controlClass} numeric w-full`}
          id="range-from"
          max={to}
          onChange={(event) => apply(event.currentTarget.value, to)}
          type="date"
          value={from}
        />
      </div>
      <div className="w-[9.75rem] min-w-0">
        <label className="sr-only" htmlFor="range-to">
          To date
        </label>
        <input
          className={`${controlClass} numeric w-full`}
          id="range-to"
          max={today}
          min={from}
          onChange={(event) => apply(from, event.currentTarget.value)}
          type="date"
          value={to > today ? today : to}
        />
      </div>

      <p aria-live="polite" className="sr-only" role="status">
        {pending ? "Loading the selected period…" : `Showing ${length} days.`}
      </p>
    </div>
  );
}
