import Link from "next/link";
import { ArrowUpRight, CalendarX2 } from "lucide-react";
import { EmployeeHistory } from "@/components/attendance/employee-history";
import { SessionStatusBadge } from "@/components/attendance/session-status";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import { formatCalendarDate, formatClock, formatDuration } from "@/lib/time";
import type { AttendanceSession } from "@/server/queries";

/** The profile screen shows a short preview; the full period lives on the attendance route. */
const PREVIEW_ROWS = 5;

function todaySession(
  sessions: AttendanceSession[],
  companyDay: string,
): AttendanceSession | undefined {
  return sessions.find((session) => session.companyDay === companyDay);
}

function Rows({
  session,
  timeZone,
}: {
  session: AttendanceSession;
  timeZone: string;
}) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      <div className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2">
        <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
          Check-in
        </dt>
        <dd className="numeric text-sm font-semibold text-navy">
          {session.checkInAt ? formatClock(session.checkInAt, timeZone) : "Not recorded"}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2">
        <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
          Check-out
        </dt>
        <dd className="numeric text-sm font-semibold text-navy">
          {session.checkOutAt ? formatClock(session.checkOutAt, timeZone) : "Not recorded"}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2">
        <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
          Working duration
        </dt>
        <dd className="numeric text-sm font-semibold text-navy">
          {formatDuration(session.workedMinutes ?? session.openElapsedMinutes)}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2">
        <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
          State
        </dt>
        <dd className="flex items-center gap-1.5">
          <SessionStatusBadge status={session.status} />
          {session.late ? <Badge tone="caution">Late</Badge> : null}
        </dd>
      </div>
    </dl>
  );
}

/**
 * The attendance block of the admin record: today plus a short preview. Filters, the whole
 * period and the downloads belong to the separate employee attendance route.
 */
export function EmployeeAttendance({
  sessions,
  companyDay,
  timeZone,
  employeeId,
  from,
  to,
}: {
  sessions: AttendanceSession[];
  companyDay: string;
  timeZone: string;
  employeeId: string;
  /** The window these sessions were read from, so correction links stay in range. */
  from: string;
  to: string;
}) {
  const current = todaySession(sessions, companyDay);
  const history = sessions.filter((session) => session.companyDay !== companyDay);
  const preview = history.slice(0, PREVIEW_ROWS);
  const historyHref = `/dashboard/attendance/employees/${employeeId}`;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          action={
            <Link
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
              href={historyHref}
            >
              Full attendance history
              <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          }
          description={formatCalendarDate(`${companyDay}T12:00:00Z`)}
          title="Today's attendance"
        />
        {current ? (
          <Rows session={current} timeZone={timeZone} />
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-[8px] bg-canvas px-4 py-8 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-surface ring-1 ring-line">
              <CalendarX2 className="size-5 text-ink-faint" aria-hidden />
            </span>
            <p className="text-sm font-semibold text-navy">No attendance recorded today</p>
            <p className="max-w-sm text-xs leading-relaxed text-ink-soft">
              Nothing has been checked in or out for this employee yet today. Records appear here
              as soon as an attendance event exists.
            </p>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          description={
            history.length > preview.length
              ? `${preview.length} of ${history.length} recorded days in this period, newest first.`
              : "Every day with a recorded event, newest first."
          }
          title="Attendance history"
        />
        {history.length === 0 ? (
          <EmptyState
            body="This employee has no stored attendance events yet. The history fills in as days are recorded."
            title="No attendance history yet"
          />
        ) : (
          <>
            <EmployeeHistory
              from={from}
              highlightDate={null}
              sessions={preview}
              timeZone={timeZone}
              to={to}
            />
            <p className="mt-4 text-xs leading-relaxed text-ink-soft">
              The{" "}
              <Link
                className="font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                href={historyHref}
              >
                employee attendance page
              </Link>{" "}
              covers any period, carries the summary cards and downloads, and opens corrections with
              the original events kept in the audit trail.
            </p>
          </>
        )}
      </Card>
    </div>
  );
}
