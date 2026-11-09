import Link from "next/link";
import { ArrowLeft, CalendarDays, Clock3, Download, TimerReset } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat";
import { formatCalendarDate, formatDuration } from "@/lib/time";
import { PUBLIC_PERIODS, type PublicPeriod } from "@/server/validation";
import type { AttendanceSummary, PublicProfileView } from "@/server/public-profile";

const PERIOD_ORDER: PublicPeriod[] = ["month", "quarter", "year", "all"];

/**
 * The figures page shared by the private token address and the readable slug address. It renders
 * aggregate counts only — the projection it receives never carries a timestamp or a day-by-day log.
 */
export function AttendanceSummaryView({
  profile,
  baseHref,
  period,
  summary,
  timeZone,
}: {
  profile: PublicProfileView;
  /** `/p/<token>` or `/employee/<slug>`; every link below is derived from it. */
  baseHref: string;
  period: PublicPeriod;
  summary: AttendanceSummary;
  timeZone: string;
}) {
  const caption =
    period === "all"
      ? "Everything recorded for this employee."
      : `${PUBLIC_PERIODS[period]} · ${formatCalendarDate(summary.fromDay)} to ${formatCalendarDate(summary.toDay)}`;

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <nav className="flex items-center gap-3">
        <Link
          className="inline-flex items-center gap-1.5 rounded px-1 py-1 text-sm font-medium text-ink-soft transition-colors hover:text-navy"
          href={baseHref}
        >
          <ArrowLeft className="size-4" aria-hidden />
          {profile.displayName ?? "Profile"}
        </Link>
      </nav>

      <header className="flex flex-col gap-1.5">
        <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
          Attendance summary
        </h1>
        <p className="text-sm leading-relaxed text-ink-soft">{caption}</p>
      </header>

      <div className="no-print flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a period">
          {PERIOD_ORDER.map((key) => {
            const active = key === period;
            return (
              <Link
                key={key}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "inline-flex h-9 items-center rounded-[8px] bg-navy px-3.5 text-[13px] font-semibold text-surface"
                    : "inline-flex h-9 items-center rounded-[8px] bg-surface px-3.5 text-[13px] font-semibold text-ink ring-1 ring-line transition-colors hover:text-navy hover:ring-navy/25"
                }
                href={key === "month" ? `${baseHref}/attendance` : `${baseHref}/attendance?period=${key}`}
              >
                {PUBLIC_PERIODS[key]}
              </Link>
            );
          })}
        </div>

        <ButtonLink
          className="shrink-0"
          href={`${baseHref}/attendance/export?period=${period}`}
          // A visitor who never taps it should not make the server render a PDF, and the router's
          // segment request to a route handler is refused with a 400 that lands in the console.
          prefetch={false}
          size="sm"
          variant="secondary"
        >
          <Download className="size-4" aria-hidden />
          Download PDF
        </ButtonLink>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          icon={CalendarDays}
          label="Days present"
          tone="cyan"
          value={summary.presentDays}
          hint={`${summary.completedDays} completed ${summary.completedDays === 1 ? "day" : "days"}, ${summary.openDays} still open`}
        />
        <StatCard
          icon={TimerReset}
          label="Late arrivals"
          value={summary.lateDays}
          hint="Days checked in after the shift start"
        />
        <StatCard
          icon={Clock3}
          label="Hours worked"
          tone="navy"
          value={formatDuration(summary.workedMinutes)}
          hint={`Across ${summary.measuredDays} ${summary.measuredDays === 1 ? "day" : "days"} with a check-out`}
        />
        <StatCard
          icon={Clock3}
          label="Average day"
          value={formatDuration(summary.averageWorkedMinutes)}
          hint="Across days with a recorded check-out"
        />
      </div>

      {summary.presentDays === 0 ? (
        <Card>
          <CardHeader
            description="The window above holds no attendance sessions for this employee."
            title="Nothing recorded yet"
          />
          <p className="text-sm leading-relaxed text-ink-soft">
            Try a wider period, or check back once shifts have been scanned.
          </p>
        </Card>
      ) : null}

      <p className="px-1 text-xs leading-relaxed text-ink-faint">
        Figures come from the company attendance record for {timeZone.replace("_", " ")} and count
        whole days only — this page never shows when someone arrived or left.
      </p>
    </div>
  );
}
