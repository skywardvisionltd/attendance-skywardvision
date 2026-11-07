import Link from "next/link";
import { PencilLine } from "lucide-react";
import { EmployeeIdentity } from "@/components/employee/employee-identity";
import { Badge } from "@/components/ui/badge";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { formatCalendarDate, formatClock, formatDuration } from "@/lib/time";
import type { AttendanceSession } from "@/server/queries";

function dayCell(companyDay: string): string {
  return formatCalendarDate(`${companyDay}T12:00:00Z`, {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
}

/** What makes this recorded day worth a second look, in the words the sheet already uses. */
function issues(
  session: AttendanceSession,
): { tone: "caution" | "negative" | "cyan" | "neutral" | "navy"; label: string }[] {
  const found: { tone: "caution" | "negative" | "cyan" | "neutral" | "navy"; label: string }[] = [];
  if (session.late) found.push({ tone: "caution", label: "Late check-in" });
  if (session.status === "missing_check_out") found.push({ tone: "negative", label: "No check-out" });
  if (session.status === "open") found.push({ tone: "cyan", label: "Still in the building" });
  if (session.source === "manual") found.push({ tone: "neutral", label: "Entered by admin" });
  if (session.correctedAt !== null) found.push({ tone: "navy", label: "Corrected" });
  return found;
}

/**
 * Sessions that need attention: late, never closed, or still open. Rows link to the employee's
 * own attendance page so a correction is one click away, never to the public-facing profile.
 */
export function ExceptionTable({
  sessions,
  timeZone,
  from,
  to,
}: {
  sessions: AttendanceSession[];
  timeZone: string;
  from: string;
  to: string;
}) {
  return (
    <TableShell>
      <Table>
        <THead>
          <Th>Date</Th>
          <Th>Employee</Th>
          <Th className="hidden md:table-cell">Check in</Th>
          <Th className="hidden md:table-cell">Check out</Th>
          <Th className="hidden lg:table-cell">Duration</Th>
          <Th>Issue</Th>
          <Th className="w-16 text-right">
            <span className="sr-only">Correct</span>
          </Th>
        </THead>
        <tbody>
          {sessions.map((session) => (
            <Tr key={session.key}>
              <Td className="numeric whitespace-nowrap font-medium text-navy">
                {dayCell(session.companyDay)}
              </Td>
              <Td className="max-w-[16rem]">
                <EmployeeIdentity
                  employee={{
                    id: session.employeeId,
                    fullName: session.employeeName,
                    employeeCode: session.employeeCode,
                    photoUrl: session.photoUrl,
                  }}
                  href={`/dashboard/attendance/employees/${session.employeeId}?date=${session.companyDay}&from=${from}&to=${to}`}
                  meta={session.departmentName ?? undefined}
                  size="sm"
                />
              </Td>
              <Td className="numeric hidden whitespace-nowrap md:table-cell">
                {formatClock(session.checkInAt, timeZone)}
              </Td>
              <Td className="numeric hidden whitespace-nowrap md:table-cell">
                {session.checkOutAt ? formatClock(session.checkOutAt, timeZone) : "—"}
              </Td>
              <Td className="numeric hidden whitespace-nowrap lg:table-cell">
                {formatDuration(session.workedMinutes ?? session.openElapsedMinutes)}
              </Td>
              <Td>
                <div className="flex flex-wrap items-center gap-1.5">
                  {issues(session).map((issue) => (
                    <Badge key={issue.label} tone={issue.tone}>
                      {issue.label}
                    </Badge>
                  ))}
                </div>
              </Td>
              <Td className="text-right">
                <Link
                  aria-label={`Correct ${session.employeeName} on ${session.companyDay}`}
                  className="inline-flex size-9 items-center justify-center rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
                  href={`/dashboard/attendance/employees/${session.employeeId}?date=${session.companyDay}&from=${from}&to=${to}#correct-${session.sessionId}`}
                  title="Correct this day"
                >
                  <PencilLine className="size-4" aria-hidden />
                </Link>
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </TableShell>
  );
}
