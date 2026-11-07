import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "cyan" | "positive" | "caution" | "negative" | "navy";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-canvas text-ink ring-line",
  cyan: "bg-cyan-tint text-cyan-deep ring-cyan/20",
  positive: "bg-positive-tint text-positive ring-positive/20",
  caution: "bg-caution-tint text-caution ring-caution/25",
  negative: "bg-negative-tint text-negative ring-negative/25",
  navy: "bg-navy/5 text-navy ring-navy/10",
};

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ active }: { active: boolean }) {
  return (
    <Badge tone={active ? "cyan" : "neutral"}>
      <span
        className={`size-1.5 rounded-full ${active ? "bg-cyan" : "bg-ink-faint"}`}
        aria-hidden
      />
      {active ? "Active" : "Inactive"}
    </Badge>
  );
}
