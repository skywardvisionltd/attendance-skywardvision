import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { FaceRegistrationStatus } from "@/server/queries";

/**
 * One place for what a registration state means in words and in colour. The five states are the
 * four stored in `face_profile_status` plus the absent case the Faces query synthesises from a
 * missing row — an employee with no template is the normal line in this table, not an error.
 */
const PRESENTATION: Record<
  FaceRegistrationStatus,
  { label: string; tone: BadgeTone; dot: string }
> = {
  registered: { label: "Registered", tone: "positive", dot: "bg-positive" },
  pending: { label: "Pending", tone: "caution", dot: "bg-caution" },
  failed: { label: "Failed", tone: "negative", dot: "bg-negative" },
  disabled: { label: "Disabled", tone: "neutral", dot: "bg-ink-faint" },
  not_registered: { label: "Not registered", tone: "navy", dot: "bg-ink-faint" },
};

export function faceStatusLabel(status: FaceRegistrationStatus): string {
  return PRESENTATION[status].label;
}

export function FaceStatusBadge({ status }: { status: FaceRegistrationStatus }) {
  const presentation = PRESENTATION[status];

  return (
    <Badge tone={presentation.tone}>
      <span className={`size-1.5 rounded-full ${presentation.dot}`} aria-hidden />
      {presentation.label}
    </Badge>
  );
}
