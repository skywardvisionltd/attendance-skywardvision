import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { formatClock } from "@/lib/time";
import {
  SESSION_STATUS_LABEL,
  type AttendanceEventRow,
  type SessionStatus,
} from "@/server/queries";

const TONE: Record<SessionStatus, BadgeTone> = {
  open: "cyan",
  complete: "positive",
  missing_check_out: "caution",
};

/**
 * A plain chronology of the events that actually exist. Empty is a real state, so the
 * caller decides which message to show rather than the feed inventing rows.
 *
 * The status beside each event is the session's own stored state for that company day, passed
 * in from the rows the caller already fetched — a check-out that has since been corrected
 * therefore never reads as a plain "Checked out".
 */
export function ActivityFeed({
  events,
  timeZone,
  statusByEmployee,
  emptyTitle,
  emptyBody,
}: {
  events: AttendanceEventRow[];
  timeZone: string;
  statusByEmployee: Record<string, SessionStatus | undefined>;
  emptyTitle: string;
  emptyBody: string;
}) {
  if (events.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1.5 rounded-[8px] bg-canvas px-4 py-8 text-center">
        <p className="text-sm font-medium text-navy">{emptyTitle}</p>
        <p className="max-w-xs text-xs leading-relaxed text-ink-soft">{emptyBody}</p>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-line-soft">
      {events.map((event) => {
        const isIn = event.type === "check_in";
        const Icon = isIn ? ArrowDownLeft : ArrowUpRight;
        const status = statusByEmployee[event.employeeId];

        return (
          <li key={event.id} className="flex items-center gap-3 py-2.5">
            <span
              className={`flex size-7 shrink-0 items-center justify-center rounded-full ${
                isIn ? "bg-cyan-tint text-cyan-deep" : "bg-navy/5 text-navy"
              }`}
            >
              <Icon className="size-3.5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <Link
                className="block truncate text-sm font-medium text-navy transition-colors hover:text-cyan-deep"
                href={`/dashboard/attendance/employees/${event.employeeId}`}
              >
                {event.employeeName}
              </Link>
              <p className="numeric truncate text-xs text-ink-soft">
                {event.employeeCode}
                {event.departmentName ? ` · ${event.departmentName}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="numeric text-xs text-ink-soft">
                {isIn ? "Check in" : "Check out"} · {formatClock(event.occurredAt, timeZone)}
              </span>
              {status ? <Badge tone={TONE[status]}>{SESSION_STATUS_LABEL[status]}</Badge> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
