"use client";

import { useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { selectClass } from "@/components/ui/field";

/**
 * The period pickers cannot be the shared `FilterChoice`: that mirrors the URL, and this page is
 * valid with no `month` or `year` at all — it lands on the month in progress. A select bound to the
 * empty URL value would read "January" over a December grid. So the resolved period is passed in
 * and every change writes both keys explicitly.
 */
export function MonthlyRecordPeriodPicker({
  year,
  month,
  years,
  months,
  view,
}: {
  year: number;
  month: number;
  years: string[];
  months: { value: string; label: string }[];
  view?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const go = useCallback(
    (nextYear: number, nextMonth: number) => {
      const search = new URLSearchParams({ year: String(nextYear), month: String(nextMonth) });
      if (view && view !== "in") search.set("view", view);
      router.replace(`${pathname}?${search.toString()}`, { scroll: false });
    },
    [pathname, router, view],
  );

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-44">
        <label className="sr-only" htmlFor="monthly-record-month">
          Month
        </label>
        <select
          className={`${selectClass} w-full`}
          id="monthly-record-month"
          onChange={(event) => go(year, Number(event.target.value))}
          value={String(month)}
        >
          {months.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="w-32">
        <label className="sr-only" htmlFor="monthly-record-year">
          Year
        </label>
        <select
          className={`${selectClass} w-full`}
          id="monthly-record-year"
          onChange={(event) => go(Number(event.target.value), month)}
          value={String(year)}
        >
          {years.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
