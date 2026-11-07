"use client";

import { CalendarCheck, ChevronLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { controlClass } from "@/components/ui/field";
import { useFilterParams } from "@/components/ui/filter-controls";
import { relativeDayLabel, shiftCalendarDate } from "@/lib/date-range";

/**
 * The day the whole attendance screen reads from lives in the URL, so every control here is a
 * `router.replace` inside a transition: the summary cards and the table re-run their queries
 * without a full document reload, and the address stays shareable.
 */
export function DateNavigation({
  selected,
  today,
  label,
  futureRequested,
}: {
  /** The company day actually being shown, `YYYY-MM-DD`. */
  selected: string;
  /** Today in the company timezone. */
  today: string;
  /** Pre-formatted from the server so the weekday never disagrees with the stored day. */
  label: string;
  /** Set when the URL asked for a day that has not happened yet. */
  futureRequested: boolean;
}) {
  const { set, pending } = useFilterParams();

  const isToday = selected === today;
  // Nothing beyond today can have attendance recorded yet, so the bar stops at today.
  const atToday = selected >= today;

  const go = (value: string) => {
    if (value) set({ date: value });
  };

  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-3 shadow-card sm:p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <div className="flex items-center gap-1">
          <IconButton label="Previous day" onClick={() => go(shiftCalendarDate(selected, -1))}>
            <ChevronLeft className="size-4" aria-hidden />
          </IconButton>
          <IconButton
            disabled={atToday}
            label={atToday ? "Next day — no attendance exists after today" : "Next day"}
            onClick={() => go(shiftCalendarDate(selected, 1))}
          >
            <ChevronRight className="size-4" aria-hidden />
          </IconButton>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
            Selected day
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <p className="numeric text-sm font-semibold text-navy">{label}</p>
            <Badge tone={isToday ? "cyan" : "neutral"}>{relativeDayLabel(selected, today)}</Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-[10.5rem] min-w-0">
            <label className="sr-only" htmlFor="attendance-date">
              Jump to a day
            </label>
            <input
              className={`${controlClass} numeric`}
              id="attendance-date"
              max={today}
              onChange={(event) => go(event.currentTarget.value)}
              type="date"
              value={selected}
            />
          </div>
          <Button
            disabled={isToday}
            onClick={() => go(today)}
            type="button"
            variant={isToday ? "secondary" : "primary"}
          >
            <CalendarCheck className="size-4" aria-hidden />
            Today
          </Button>
        </div>
      </div>

      {futureRequested ? (
        <p className="text-xs text-caution" role="status">
          That day has not arrived in the company timezone yet, so this screen shows today instead.
        </p>
      ) : null}

      <p aria-live="polite" className="sr-only" role="status">
        {pending ? "Loading attendance for the selected day…" : `Showing ${label}.`}
      </p>
    </div>
  );
}
