import { Suspense } from "react";
import { ChevronLeft, ChevronRight, FileSpreadsheet } from "lucide-react";
import { BrandLogo } from "@/components/brand/brand";
import { MonthlyRecordPeriodPicker } from "@/components/reports/monthly-record-period-picker";
import { MonthlyRecordGrid } from "@/components/reports/monthly-record-grid";
import {
  isMonthlyRecordDirection,
  MonthlyRecordTabs,
} from "@/components/reports/monthly-record-tabs";
import { PrintButton } from "@/components/employee/print-button";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, SkeletonBlock } from "@/components/ui/states";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { hrefWith } from "@/components/ui/pagination";
import { readParam, toLinkParams, type RawParams } from "@/lib/search-params";
import { monthOfCalendarDay, monthRecordLabel, shiftMonth } from "@/lib/monthly-attendance-record";
import { plural } from "@/lib/plural";
import { requireAdmin } from "@/lib/auth";
import { loadMonthlyRecord } from "@/server/reports/monthly-record";
import "./monthly-record-print.css";

export const metadata = { title: "Employees Monthly Record — Skyward Vision" };
export const instant = false;

const BASE = "/dashboard/reports/employees-monthly-record";
const MONTHS = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1),
  label: monthRecordLabel(2000, index + 1),
}));

async function MonthlyRecordArea({ raw }: { raw: RawParams }) {
  // Suspense children can render before the layout's auth check resolves, so gate the queries here.
  await requireAdmin();

  const record = await loadMonthlyRecord({
    year: readParam(raw, "year"),
    month: readParam(raw, "month"),
  });

  const { matrix, timezone, today } = record;
  const requested = readParam(raw, "view");
  const direction = isMonthlyRecordDirection(requested) ? requested : "in";

  const params = toLinkParams(raw);
  const shown = direction === "in" ? "IN" : "OUT";
  const populated = record.sessions.length;

  const previous = shiftMonth(matrix.year, matrix.month, -1);
  const next = shiftMonth(matrix.year, matrix.month, 1);

  // A viewer can step a year past the roster's history; keep the picker wide enough to reach it.
  const anchorYear = monthOfCalendarDay(today).year;
  const years = Array.from({ length: 8 }, (_, index) => String(anchorYear - 6 + index));

  return (
    <>
      <div className="flex flex-wrap items-end gap-3 no-print">
        <MonthlyRecordPeriodPicker
          month={matrix.month}
          months={MONTHS}
          view={direction}
          year={matrix.year}
          years={years}
        />
        <div className="flex items-center gap-1.5">
          <ButtonLink
            aria-label={`Previous month, ${monthRecordLabel(previous.year, previous.month)} ${previous.year}`}
            className="size-9 p-0"
            href={hrefWith(BASE, params, {
              year: String(previous.year),
              month: String(previous.month),
            })}
            size="sm"
            variant="secondary"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </ButtonLink>
          <ButtonLink
            aria-label={`Next month, ${monthRecordLabel(next.year, next.month)} ${next.year}`}
            className="size-9 p-0"
            href={hrefWith(BASE, params, {
              year: String(next.year),
              month: String(next.month),
            })}
            size="sm"
            variant="secondary"
          >
            <ChevronRight className="size-4" aria-hidden />
          </ButtonLink>
        </div>
        <MonthlyRecordTabs basePath={BASE} direction={direction} params={params} />
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
        <ButtonLink
          href={hrefWith(`${BASE}/export`, params, { format: "xlsx" })}
          prefetch={false}
          size="sm"
          variant="primary"
        >
          <FileSpreadsheet className="size-4" aria-hidden />
          Download Excel
        </ButtonLink>
        <PrintButton label="Print" />
      </div>

      <p className="text-sm text-ink-soft no-print">
        {matrix.monthLabel} {matrix.year} · {plural(matrix.rows.length, "employee")} on the roster ·{" "}
        {populated} attendance {populated === 1 ? "day" : "days"} recorded · times shown in{" "}
        {timezone}.
      </p>

      {matrix.rows.length === 0 ? (
        <EmptyState
          body="The monthly record lists everyone on the roster. Add an employee and this month fills in."
          title="No employees on the roster yet"
        />
      ) : (
        <div className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-card">
          <div className="flex justify-center px-4 pb-4 pt-5" data-record-brand>
            <BrandLogo heightClass="h-11" />
          </div>

          <div className="bg-navy px-4 py-3" data-record-title>
            <p className="text-center text-[13px] font-bold uppercase tracking-[0.14em] text-surface sm:text-[15px]">
              Daily Employees Attendance Record
            </p>
          </div>

          <div className="border-b border-line bg-canvas px-4 py-2.5 text-center text-[11px] font-semibold uppercase tracking-[0.1em] text-navy">
            {matrix.monthLabel} {matrix.year} · {shown}
          </div>

          <div className="p-3">
            <MonthlyRecordGrid
              days={matrix.days}
              direction={direction === "out" ? "OUT" : "IN"}
              rows={matrix.rows}
              timezone={timezone}
              today={today}
            />
          </div>
        </div>
      )}

      {matrix.rows.length > 0 && populated === 0 ? (
        <p className="text-sm text-ink-soft no-print">
          Nothing was clocked in {matrix.monthLabel} {matrix.year}, so every cell reads —. A blank
          cell is a missing punch, a rest day, or a date that has not arrived yet; this report does
          not decide which.
        </p>
      ) : null}
    </>
  );
}

export default async function MonthlyRecordPage(props: { searchParams: Promise<RawParams> }) {
  const raw = await props.searchParams;

  return (
    <PageContainer>
      <PageHeader
        title="Employees Monthly Record"
        description="The month laid out as the paper register: every employee down the left, every date across the top, check-in on one sheet and check-out on the other."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Reports", href: "/dashboard/reports" },
          { label: "Employees Monthly Record" },
        ]}
        actions={
          <ButtonLink href="/dashboard/reports" size="sm" variant="secondary" className="no-print">
            Back to Reports
          </ButtonLink>
        }
      />

      <Suspense
        fallback={
          <div className="flex flex-col gap-4">
            <SkeletonBlock className="h-9 w-full" />
            <SkeletonBlock className="h-12 w-full" />
            <SkeletonBlock className="h-[26rem] w-full" />
          </div>
        }
      >
        <MonthlyRecordArea raw={raw} />
      </Suspense>
    </PageContainer>
  );
}
