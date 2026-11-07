import { AvatarPhoto } from "@/components/ui/avatar-photo";
import { AvatarInitials, type AvatarSize, type AvatarTone } from "@/components/ui/avatar-frame";

export { initialsOf } from "@/components/ui/avatar-frame";
export type { AvatarSize, AvatarTone } from "@/components/ui/avatar-frame";

/**
 * Employee photos come from `employees.photo_url`, which the admin form stores as a plain
 * https address — nothing is uploaded or hosted here. Blank and unreachable URLs both end up
 * as the initials avatar, so every surface that shows a person looks the same shape.
 */
export function Avatar({
  name,
  photoUrl,
  size = "md",
  tone = "cyan",
  className = "",
}: {
  name: string;
  photoUrl?: string | null;
  size?: AvatarSize;
  tone?: AvatarTone;
  className?: string;
}) {
  const src = photoUrl?.trim();

  if (!src) {
    return <AvatarInitials className={className} name={name} size={size} tone={tone} />;
  }

  return <AvatarPhoto className={className} name={name} size={size} src={src} tone={tone} />;
}
