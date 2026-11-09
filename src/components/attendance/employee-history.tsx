import Link from "next/link";
import { PencilLine } from "lucide-react";
import { CorrectSessionForm } from "@/components/attendance/correct-session-form";
import { SessionStatusBadge } from "@/components/attendance/session-status";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { attendanceSourceLabel } from "@/lib/attendance-source";
import { clockInputValue, formatCalendarDate, formatClock, formatDuration } from "@/lib/time";
import type { AttendanceSession } from "@/server/queries";

function dayCell(companyDay: string): string {
  return formatCalendarDate(`${companyDay}T12:00:00Z`, {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function durationOf(session: AttendanceSession): string {
  return formatDuration(session.workedMinutes ?? session.openElapsedMinutes);
}

function CorrectLink({
  from,
  session,
  to,
}: {
  from: string;
  session: AttendanceSession;
  to: string;
}) {
  return (
    <Link
      className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft transition-colors hover:text-navy"
      href={`/dashboard/attendance/employees/${session.employeeId}?from=${from}&to=${to}&date=${session.companyDay}#correct-${session.sessionId}`}
      title="Correct this day"
    >
      <PencilLine className="size-3.5" aria-hidden />
      <span className="md:hidden">Correct</span>
    </Link>
  );
}

/**
 * One row per recorded company day. A day only appears here because an attendance event exists:
 * unrecorded days are counted, never invented.
 */
export function EmployeeHistory({
  sessions,
  timeZone,
  from,
  to,
  highlightDate,
}: {
  sessions: AttendanceSession[];
  timeZone: string;
  from: string;
  to: string;
  /** The day the admin arrived on, when it falls inside the window. */
  highlightDate: string | null;
}) {
  const highlighted = highlightDate
    ? sessions.filter((session) => session.companyDay === highlightDate)
    : [];
  const highlightDay = highlighted[0]?.companyDay ?? "";

  return (
    <div className="flex flex-col gap-4">
      {/* Same rows, stacked, so a small screen never has to scroll sideways. */}
      <ul className="flex flex-col gap-2.5 md:hidden">
        {sessions.map((session) => (
          <li
            className="flex flex-col gap-2.5 rounded-[12px] border border-line bg-surface p-3.5 shadow-card"
            key={session.key}
          >
            <div className="flex items-start justify-between gap-3">
              <p className="numeric text-sm font-semibold text-navy">{dayCell(session.companyDay)}</p>
              <div className="flex flex-col items-end gap-1.5">
                <SessionStatusBadge status={session.status} />
                {session.late ? <Badge tone="caution">Late</Badge> : null}
                {session.correctedAt ? <Badge tone="navy">Corrected</Badge> : null}
              </div>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-xs">
              {[
                { label: "Check in", value: formatClock(session.checkInAt, timeZone) },
                { label: "Check out", value: session.checkOutAt ? formatClock(session.checkOutAt, timeZone) : "—" },
                { label: "Duration", value: durationOf(session) },
              ].map((cell) => (
                <div key={cell.label}>
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-faint">
                    {cell.label}
                  </dt>
                  <dd className="numeric mt-0.5 text-navy">{cell.value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex items-center justify-between border-t border-line-soft pt-2.5">
              <span className="text-[11px] uppercase tracking-[0.1em] text-ink-faint">
                {attendanceSourceLabel(session.source)}
              </span>
              <CorrectLink from={from} session={session} to={to} />
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden md:block">
        <TableShell>
          <Table>
            <THead>
              <Th className="w-[20%] lg:w-[17%]">Date</Th>
              <Th className="w-[13%]">Check in</Th>
              <Th className="w-[13%]">Check out</Th>
              <Th className="w-[12%] lg:w-[11%]">Working duration</Th>
              <Th className="w-[24%] lg:w-[20%]">Status</Th>
              <Th className="hidden w-[12%] xl:table-cell">Source</Th>
              <Th className="w-[8%] text-right">
                <span className="sr-only">Actions</span>
              </Th>
            </THead>
            <tbody>
              {sessions.map((session) => (
                <Tr
                  className={session.companyDay === highlightDate ? "bg-cyan-tint/60" : ""}
                  key={session.key}
                >
                  <Td className="numeric font-medium text-navy">
                    {dayCell(session.companyDay)}
                    {!session.workingDay ? (
                      <span className="ml-2 text-[11px] font-normal text-ink-faint">non-working day</span>
                    ) : null}
                  </Td>
                  <Td className="numeric whitespace-nowrap text-navy">
                    {formatClock(session.checkInAt, timeZone)}
                  </Td>
                  <Td className="numeric whitespace-nowrap">
                    {session.checkOutAt ? (
                      <span className="text-navy">{formatClock(session.checkOutAt, timeZone)}</span>
                    ) : (
                      <span className="text-ink-faint">—</span>
                    )}
                  </Td>
                  <Td className="numeric whitespace-nowrap">{durationOf(session)}</Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SessionStatusBadge status={session.status} />
                      {session.late ? <Badge tone="caution">Late</Badge> : null}
                      {session.correctedAt ? <Badge tone="navy">Corrected</Badge> : null}
                    </div>
                  </Td>
                  <Td className="hidden text-xs text-ink-soft xl:table-cell">
                    {attendanceSourceLabel(session.source)}
                  </Td>
                  <Td className="text-right">
                    <CorrectLink from={from} session={session} to={to} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableShell>
      </div>

      {highlighted.length > 0 ? (
        <Card>
          <CardHeader
            description={`${dayCell(highlightDay)} — the day this sheet was opened from.`}
            title="Correct a recorded day"
          />
          <div className="flex flex-col gap-4">
            {highlighted.map((session) => (
              <div className="scroll-mt-24" id={`correct-${session.sessionId}`} key={session.sessionId}>
                <CorrectSessionForm
                  checkIn={clockInputValue(session.checkInAt, timeZone)}
                  checkOut={clockInputValue(session.checkOutAt, timeZone)}
                  dayLabel={dayCell(session.companyDay)}
                  employeeName={session.employeeName}
                  sessionId={session.sessionId}
                />
              </div>
            ))}
          </div>
        </Card>
      ) : (
        <p className="text-xs text-ink-soft">
          To change a recorded day, open it from the attendance sheet or set the period to that day —
          the correction panel appears under the table with the original events kept in history.
        </p>
      )}
    </div>
  );
}
