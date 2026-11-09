import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, PencilLine } from "lucide-react";
import { DayStatusBadge } from "@/components/attendance/day-status";
import { EmployeeIdentity } from "@/components/employee/employee-identity";
import { Badge } from "@/components/ui/badge";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { formatClock, formatDuration } from "@/lib/time";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import type { DailyRosterRow } from "@/server/queries";

/**
 * The attendance route's employee link. Deliberately not the profile page: from a daily sheet the
 * admin wants that person's attendance, not their payroll-adjacent record.
 */
function attendanceHref(employeeId: string, date: string): string {
  return `/dashboard/attendance/employees/${employeeId}?date=${date}`;
}

function statusOf(row: DailyRosterRow) {
  return row.session?.status ?? "not_checked_in";
}

function durationOf(row: DailyRosterRow): string {
  if (!row.session) return "—";
  const minutes = row.session.workedMinutes ?? row.session.openElapsedMinutes;
  return formatDuration(minutes);
}

/**
 * Every employee on the roster for the selected day, with that day's session left-joined in.
 * A person with no record still gets a row — showing only who scanned would make a quiet day
 * look like a good one.
 */
export function DailyAttendanceTable({
  rows,
  timeZone,
  date,
  footer,
}: {
  rows: DailyRosterRow[];
  timeZone: string;
  date: string;
  footer?: ReactNode;
}) {
  return (
    <>
      {/* Phones get the same rows as stacked cards; the eight-column sheet does not fit a small screen. */}
      <ul className="flex flex-col gap-2.5 md:hidden">
        {rows.map((row) => {
          const session = row.session;
          return (
            <li
              className="flex flex-col gap-2.5 rounded-[12px] border border-line bg-surface p-3.5 shadow-card"
              key={row.employeeId}
            >
              <div className="flex items-start justify-between gap-3">
                <EmployeeIdentity
                  employee={{
                    id: row.employeeId,
                    fullName: row.employeeName,
                    employeeCode: row.employeeCode,
                    photoUrl: row.photoUrl,
                  }}
                  href={attendanceHref(row.employeeId, date)}
                  meta={row.departmentName ?? undefined}
                  size="sm"
                />
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <DayStatusBadge status={statusOf(row)} />
                  {session?.late ? <Badge tone="caution">Late</Badge> : null}
                  {row.employeeStatus === "inactive" ? (
                    <Badge tone="neutral">Inactive</Badge>
                  ) : null}
                </div>
              </div>

              <dl className="grid grid-cols-3 gap-2 text-xs">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                    In
                  </dt>
                  <dd className="numeric mt-0.5 text-navy">
                    {session ? formatClock(session.checkInAt, timeZone) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                    Out
                  </dt>
                  <dd className="numeric mt-0.5 text-navy">
                    {session?.checkOutAt ? formatClock(session.checkOutAt, timeZone) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                    Duration
                  </dt>
                  <dd className="numeric mt-0.5 text-navy">{durationOf(row)}</dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2.5">
                <Link
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-deep"
                  href={attendanceHref(row.employeeId, date)}
                >
                  Attendance history
                  <ArrowUpRight className="size-3.5" aria-hidden />
                </Link>
                {row.session ? (
                  <Link
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft"
                    href={`${attendanceHref(row.employeeId, date)}#correct-${row.session.sessionId}`}
                  >
                    <PencilLine className="size-3.5" aria-hidden />
                    Correct
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="hidden md:block">
        <TableShell>
          <Table>
            <THead>
              <Th className="w-[22%] xl:w-[20%]">Employee</Th>
              <Th className="hidden w-[9%] lg:table-cell">Employee code</Th>
              <Th className="hidden w-[13%] xl:table-cell">Department</Th>
              <Th className="w-[13%] lg:w-[11%] xl:w-[10%]">Check in</Th>
              <Th className="w-[13%] lg:w-[11%] xl:w-[10%]">Check out</Th>
              <Th className="hidden w-[10%] xl:table-cell">Working duration</Th>
              <Th className="w-[24%] lg:w-[20%] xl:w-[16%]">Status</Th>
              <Th className="w-[11%] xl:w-[10%] text-right">
                <span className="sr-only">Actions</span>
              </Th>
            </THead>
            <tbody>
              {rows.map((row) => {
                const session = row.session;
                return (
                  <Tr key={row.employeeId}>
                    <Td>
                      <EmployeeIdentity
                        employee={{
                          id: row.employeeId,
                          fullName: row.employeeName,
                          employeeCode: row.employeeCode,
                          photoUrl: row.photoUrl,
                        }}
                        href={attendanceHref(row.employeeId, date)}
                        showCode={false}
                        size="sm"
                      />
                    </Td>
                    <Td className="numeric hidden text-ink-soft lg:table-cell">
                      {row.employeeCode}
                    </Td>
                    <Td className="hidden xl:table-cell">
                      {row.departmentName ? (
                        <span className="text-ink">{row.departmentName}</span>
                      ) : (
                        <span className="text-ink-faint">{UNTITLED_DEPARTMENT}</span>
                      )}
                    </Td>
                    <Td className="numeric whitespace-nowrap">
                      {session ? (
                        <span className="text-navy">{formatClock(session.checkInAt, timeZone)}</span>
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                    </Td>
                    <Td className="numeric whitespace-nowrap">
                      {session?.checkOutAt ? (
                        <span className="text-navy">{formatClock(session.checkOutAt, timeZone)}</span>
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                    </Td>
                    <Td className="numeric hidden whitespace-nowrap xl:table-cell">
                      {durationOf(row)}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <DayStatusBadge status={statusOf(row)} />
                        {session?.late ? <Badge tone="caution">Late</Badge> : null}
                        {session?.correctedAt ? <Badge tone="navy">Corrected</Badge> : null}
                        {row.employeeStatus === "inactive" ? (
                          <Badge tone="neutral">Inactive</Badge>
                        ) : null}
                      </div>
                    </Td>
                    <Td className="text-right">
                      <div className="flex items-center justify-end gap-0.5">
                        {row.session ? (
                          <Link
                            aria-label={`Correct ${row.employeeName} on ${date}`}
                            className="inline-flex size-9 items-center justify-center rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
                            href={`${attendanceHref(row.employeeId, date)}#correct-${row.session.sessionId}`}
                            title="Correct this day"
                          >
                            <PencilLine className="size-4" aria-hidden />
                          </Link>
                        ) : null}
                        <Link
                          aria-label={`Open ${row.employeeName} attendance history`}
                          className="inline-flex size-9 items-center justify-center rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
                          href={attendanceHref(row.employeeId, date)}
                          title="Attendance history"
                        >
                          <ArrowUpRight className="size-4" aria-hidden />
                        </Link>
                      </div>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
          {footer}
        </TableShell>
      </div>
    </>
  );
}
