import { dayLabel } from "@/components/attendance/session-table";
import { plural } from "@/lib/plural";
import { formatDuration } from "@/lib/time";
import type { DailyRollup } from "@/server/queries";

export type DailyMetric = "employees" | "workedMinutes";

const METRICS: Record<DailyMetric, { value: (day: DailyRollup) => number; say: (value: number) => string }> = {
  employees: { value: (day) => day.employees, say: (value) => plural(value, "employee day") },
  workedMinutes: { value: (day) => Math.round(day.workedMinutes), say: (value) => formatDuration(value) },
};

/**
 * The bars are a reading aid only — every number they represent is listed in the daily
 * table underneath, so the visual never has to carry data on its own.
 */
export function ActivityBars({
  days,
  metric = "employees",
}: {
  days: DailyRollup[];
  metric?: DailyMetric;
}) {
  const { value, say } = METRICS[metric];
  const max = Math.max(1, ...days.map((day) => value(day)));
  // The strip flexes to its card instead of scrolling sideways. Past a fortnight the day
  // numbers would collide, and they are the only labels worth keeping.
  const showLabels = days.length <= 16;

  return (
    <div className="flex flex-col gap-2">
      <div aria-hidden className="flex h-40 items-end gap-0.5 pb-1 sm:gap-1.5">
        {days.map((day) => {
          const share = (value(day) / max) * 100;

          return (
            <div className="flex h-full min-w-0 flex-1 flex-col justify-end" key={day.companyDay}>
              <div className="flex h-full w-full items-end rounded-[6px] bg-canvas">
                <div
                  className={`w-full rounded-[6px] ${
                    day.lateSessions > 0 ? "bg-cyan/70" : "bg-navy/25"
                  }`}
                  style={{ height: `${Math.max(share, 4)}%` }}
                />
              </div>
              {showLabels ? (
                <span className="numeric pt-2 text-center text-[10px] leading-none text-ink-faint">
                  {day.companyDay.slice(8)}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="sr-only">
        {days.map((day) => `${dayLabel(day.companyDay)}: ${say(value(day))}`).join(". ")}
        .
      </p>
    </div>
  );
}
