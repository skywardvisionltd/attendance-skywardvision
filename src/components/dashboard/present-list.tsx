import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { formatClock, formatDuration } from "@/lib/time";
import type { AttendanceSession } from "@/server/queries";

function byLatestArrival(sessions: AttendanceSession[]): AttendanceSession[] {
  return [...sessions].sort((a, b) => {
    if (!a.checkInAt) return 1;
    if (!b.checkInAt) return -1;
    return b.checkInAt.getTime() - a.checkInAt.getTime();
  });
}

/**
 * Employees with a session that is still open on the current company day. The elapsed figure
 * is counted from the stored check-in instant, so it moves with the clock instead of being
 * estimated from anything the browser knows.
 */
export function PresentList({
  sessions,
  timeZone,
  emptyTitle,
  emptyBody,
}: {
  sessions: AttendanceSession[];
  timeZone: string;
  emptyTitle: string;
  emptyBody: string;
}) {
  const ordered = byLatestArrival(sessions);

  if (ordered.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1.5 rounded-[8px] bg-canvas px-4 py-8 text-center">
        <p className="text-sm font-medium text-navy">{emptyTitle}</p>
        <p className="max-w-xs text-xs leading-relaxed text-ink-soft">{emptyBody}</p>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-line-soft">
      {ordered.map((session) => (
        <li key={session.key} className="flex items-center gap-3 py-2.5">
          <Avatar
            name={session.employeeName}
            photoUrl={session.photoUrl}
            size="sm"
            tone="navy"
          />
          <div className="min-w-0 flex-1">
            <Link
              className="block truncate text-sm font-medium text-navy transition-colors hover:text-cyan-deep"
              href={`/dashboard/attendance/employees/${session.employeeId}`}
            >
              {session.employeeName}
            </Link>
            <p className="numeric truncate text-xs text-ink-soft">
              {session.employeeCode}
              {session.designation ? ` · ${session.designation}` : ""}
              {session.departmentName ? ` · ${session.departmentName}` : ""}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="numeric text-xs text-ink-soft">
              {session.checkInAt ? `In ${formatClock(session.checkInAt, timeZone)}` : "In —"}
            </p>
            <p className="numeric text-xs font-medium text-cyan-deep">
              {formatDuration(session.openElapsedMinutes)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
