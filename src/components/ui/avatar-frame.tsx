export const sizes = {
  sm: "size-8 text-[11px]",
  md: "size-10 text-xs",
  lg: "size-14 text-sm",
  xl: "size-16 text-base sm:size-20 sm:text-lg",
} as const;

export const tones = {
  cyan: "bg-cyan-tint text-cyan-deep ring-cyan/15",
  navy: "bg-navy/5 text-navy ring-navy/10",
  solid: "bg-cyan-deep text-surface ring-cyan/25",
} as const;

export type AvatarSize = keyof typeof sizes;
export type AvatarTone = keyof typeof tones;

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function frameClass(
  size: AvatarSize,
  tone: AvatarTone,
  className: string,
): string {
  return `relative shrink-0 overflow-hidden rounded-full ring-1 ring-inset ${sizes[size]} ${tones[tone]} ${className}`;
}

export function AvatarInitials({
  name,
  size,
  tone,
  className = "",
}: {
  name: string;
  size: AvatarSize;
  tone: AvatarTone;
  className?: string;
}) {
  return (
    <span
      className={`${frameClass(size, tone, className)} flex items-center justify-center font-semibold`}
      aria-hidden
    >
      {initialsOf(name)}
    </span>
  );
}
