import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { SessionStatus } from "@/server/queries";

/** A daily row is either a stored session or the honest fact that there is none. */
export type DayRowStatus = SessionStatus | "not_checked_in";

const tone: Record<DayRowStatus, BadgeTone> = {
  complete: "positive",
  open: "cyan",
  missing_check_out: "caution",
  not_checked_in: "negative",
};

const label: Record<DayRowStatus, string> = {
  complete: "Checked out",
  open: "Checked in",
  missing_check_out: "Missing check-out",
  not_checked_in: "Not checked in",
};

export function DayStatusBadge({ status }: { status: DayRowStatus }) {
  return <Badge tone={tone[status]}>{label[status]}</Badge>;
}
