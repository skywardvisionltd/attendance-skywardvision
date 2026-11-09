"use client";

import { plural } from "@/lib/plural";
import type { DailyRollup } from "@/server/queries";
import {
  ChartTooltip,
  chartDayLabel,
  chartDuration,
  tipAlign,
  useChartTip,
  type ChartTipRow,
} from "./chart-tooltip";

export type DailyMetric = "employees" | "workedMinutes";

const METRICS: Record<DailyMetric, { value: (day: DailyRollup) => number; say: (value: number) => string }> = {
  employees: { value: (day) => day.employees, say: (value) => plural(value, "employee day") },
  workedMinutes: { value: (day) => Math.round(day.workedMinutes), say: (value) => chartDuration(value) },
};

/**
 * Every line the day's rollup actually carries, the hovered metric first so it is the line you
 * read. A zero is shown when it is a real count; a day nobody stayed open on has no business
 * reporting an open-session line.
 */
function tipRows(day: DailyRollup, metric: DailyMetric): ChartTipRow[] {
  const employeeDays: ChartTipRow = { label: "Employee days", value: String(day.employees) };
  const totalTime: ChartTipRow = { label: "Total time", value: chartDuration(day.workedMinutes) };

  const rows: ChartTipRow[] = [
    metric === "employees" ? employeeDays : totalTime,
    metric === "employees" ? totalTime : employeeDays,
    { label: "Check-ins", value: String(day.checkIns) },
    { label: "Check-outs", value: String(day.checkOuts) },
    { label: "Late arrivals", value: String(day.lateSessions) },
    { label: "Average time", value: chartDuration(day.averageWorkedMinutes) },
  ];

  if (day.missingCheckOuts > 0) {
    rows.push({ label: "Missing check-outs", value: String(day.missingCheckOuts) });
  }
  if (day.presentNow > 0) {
    rows.push({ label: "Still open now", value: String(day.presentNow) });
  }

  return rows;
}

/**
 * The bars are a reading aid, and now a reading source too: pointing at a column or tabbing to a
 * bar opens that day's own figures. Every number in the card is the rollup's field, and the daily
 * table underneath still carries the same rows.
 */
export function ActivityBars({
  days,
  metric = "employees",
}: {
  days: DailyRollup[];
  metric?: DailyMetric;
}) {
  const { value, say } = METRICS[metric];
  const { barProps, hoverProps, index } = useChartTip(days.length);
  const max = Math.max(1, ...days.map((day) => value(day)));
  // The strip flexes to its card instead of scrolling sideways. Past a fortnight the day
  // numbers would collide, and they are the only labels worth keeping.
  const showLabels = days.length <= 16;

  if (days.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-[8px] bg-canvas px-4 text-center">
        <p className="text-xs text-ink-soft">
          No company day in this period has recorded attendance.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-40 items-end gap-0.5 pb-1 sm:gap-1.5">
        {days.map((day, position) => {
          const share = (value(day) / max) * 100;
          const height = Math.max(share, 4);
          const rows = tipRows(day, metric);
          const label = chartDayLabel(day.companyDay);
          const active = index === position;
          const late = day.lateSessions > 0;

          return (
            <div className="flex h-full min-w-0 flex-1 flex-col justify-end" key={day.companyDay}>
              {/* The column is the hover surface, so a hairline bar is still easy to read. */}
              <div
                {...hoverProps(position)}
                className={`flex h-full w-full items-end rounded-[6px] transition-colors duration-150 ease-out ${
                  active ? "bg-cyan-tint" : "bg-canvas"
                }`}
              >
                <div
                  {...barProps(position)}
                  aria-label={`${label}: ${rows.map((row) => `${row.label} ${row.value}`).join(", ")}.`}
                  className={`relative w-full rounded-[6px] outline-offset-2 transition-colors duration-150 ease-out ${
                    active
                      ? late
                        ? "bg-cyan"
                        : "bg-navy"
                      : late
                        ? "bg-cyan/70"
                        : "bg-navy/25"
                  }`}
                  role="img"
                  style={{ height: `${height}%` }}
                  tabIndex={0}
                >
                  {/* A near-full bar has no room above itself, so the card sits inside it. */}
                  {active ? (
                    <ChartTooltip
                      align={tipAlign(position, days.length)}
                      className="max-w-[10rem]"
                      rows={rows}
                      side={height >= 40 ? "inside" : "above"}
                      title={label}
                    />
                  ) : null}
                </div>
              </div>
              {showLabels ? (
                // The bar names its own day, so the numeral stays a print affordance.
                <span
                  aria-hidden
                  className={`numeric pt-2 text-center text-[10px] leading-none transition-colors duration-150 ease-out ${
                    active ? "font-semibold text-navy" : "text-ink-faint"
                  }`}
                >
                  {day.companyDay.slice(8)}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="sr-only">
        {days.map((day) => `${chartDayLabel(day.companyDay)}: ${say(value(day))}`).join(". ")}
        .
      </p>
    </div>
  );
}
