import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { EmployeeIdentity } from "@/components/employee/employee-identity";
import { SessionStatusBadge } from "@/components/attendance/session-status";
import { Badge } from "@/components/ui/badge";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { formatCalendarDate, formatClock, formatDuration } from "@/lib/time";
import type { AttendanceSession } from "@/server/queries";

/** Sessions carry the identity fields inline; this adapts them for the shared block. */
export function sessionIdentity(session: AttendanceSession) {
  return {
    id: session.employeeId,
    fullName: session.employeeName,
    employeeCode: session.employeeCode,
    photoUrl: session.photoUrl,
  };
}

export function dayLabel(companyDay: string): string {
  return formatCalendarDate(`${companyDay}T12:00:00Z`);
}

export function SessionTable({
  sessions,
  timeZone,
  footer,
}: {
  sessions: AttendanceSession[];
  timeZone: string;
  /** Pagination or a summary strip, rendered inside the same card as the table. */
  footer?: ReactNode;
}) {
  return (
    <TableShell>
      <Table>
        <THead>
          <Th>Employee</Th>
          <Th className="hidden sm:table-cell">Code</Th>
          <Th>Date</Th>
          <Th>Check-in</Th>
          <Th>Check-out</Th>
          <Th>Working duration</Th>
          <Th>Status</Th>
          <Th className="w-14 text-right">
            <span className="sr-only">Action</span>
          </Th>
        </THead>
        <tbody>
          {sessions.map((session) => (
            <Tr key={session.key}>
              <Td className="w-[min(18rem,30%)]">
                <EmployeeIdentity
                  employee={sessionIdentity(session)}
                  meta={session.departmentName ?? undefined}
                  showCode={false}
                  size="sm"
                />
              </Td>
              <Td className="numeric hidden whitespace-nowrap text-ink-soft sm:table-cell">
                {session.employeeCode}
              </Td>
              <Td className="numeric whitespace-nowrap font-medium text-navy">
                {dayLabel(session.companyDay)}
              </Td>
              <Td className="whitespace-nowrap">
                {session.checkInAt ? (
                  <span className="numeric text-navy">
                    {formatClock(session.checkInAt, timeZone)}
                  </span>
                ) : (
                  <span className="text-ink-faint">Not recorded</span>
                )}
              </Td>
              <Td className="whitespace-nowrap">
                {session.checkOutAt ? (
                  <span className="numeric text-navy">
                    {formatClock(session.checkOutAt, timeZone)}
                  </span>
                ) : (
                  <span className="text-ink-faint">Not recorded</span>
                )}
              </Td>
              <Td className="numeric whitespace-nowrap">
                {formatDuration(session.workedMinutes)}
              </Td>
              <Td>
                <div className="flex items-center gap-1.5">
                  <SessionStatusBadge status={session.status} />
                  {session.late ? <Badge tone="caution">Late</Badge> : null}
                </div>
              </Td>
              <Td className="text-right">
                <Link
                  aria-label={`Open ${session.employeeName}`}
                  className="inline-flex size-9 items-center justify-center rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
                  href={`/dashboard/employees/${session.employeeId}`}
                >
                  <ArrowUpRight className="size-4" aria-hidden />
                </Link>
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {footer}
    </TableShell>
  );
}

export function SessionCard({
  session,
  timeZone,
}: {
  session: AttendanceSession;
  timeZone: string;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <EmployeeIdentity
          employee={sessionIdentity(session)}
          meta={session.departmentName ?? undefined}
          size="sm"
        />
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <SessionStatusBadge status={session.status} />
          {session.late ? <Badge tone="caution">Late</Badge> : null}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div className="flex items-baseline justify-between gap-2 border-b border-line-soft pb-1.5">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
            Date
          </dt>
          <dd className="numeric text-right text-xs font-medium text-navy">
            {dayLabel(session.companyDay)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2 border-b border-line-soft pb-1.5">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
            Duration
          </dt>
          <dd className="numeric text-right text-xs text-ink">
            {formatDuration(session.workedMinutes)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
            In
          </dt>
          <dd className="numeric text-right text-xs text-ink">
            {session.checkInAt ? formatClock(session.checkInAt, timeZone) : "—"}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
            Out
          </dt>
          <dd className="numeric text-right text-xs text-ink">
            {session.checkOutAt ? formatClock(session.checkOutAt, timeZone) : "—"}
          </dd>
        </div>
      </dl>
    </article>
  );
}
