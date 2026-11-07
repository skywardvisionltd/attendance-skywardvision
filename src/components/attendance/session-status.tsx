import { Badge } from "@/components/ui/badge";
import type { SessionStatus } from "@/server/queries";

const tone: Record<SessionStatus, "positive" | "cyan" | "caution"> = {
  complete: "positive",
  open: "cyan",
  missing_check_out: "caution",
};

const label: Record<SessionStatus, string> = {
  complete: "Checked out",
  open: "Checked in",
  missing_check_out: "Missing check-out",
};

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  return <Badge tone={tone[status]}>{label[status]}</Badge>;
}
