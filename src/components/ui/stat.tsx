import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "neutral",
  className = "",
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: LucideIcon;
  tone?: "neutral" | "cyan" | "navy";
  className?: string;
}) {
  const iconWrap = {
    neutral: "bg-canvas text-ink-soft ring-line",
    cyan: "bg-cyan-tint text-cyan-deep ring-cyan/20",
    navy: "bg-navy/5 text-navy ring-navy/10",
  }[tone];

  return (
    <div
      className={`flex min-w-0 flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 shadow-card sm:p-5 ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
          {label}
        </p>
        {Icon ? (
          <span
            className={`flex size-8 shrink-0 items-center justify-center rounded-full ring-1 ring-inset ${iconWrap}`}
          >
            <Icon className="size-4" aria-hidden />
          </span>
        ) : null}
      </div>
      <p className="numeric text-2xl font-semibold leading-none tracking-tight text-navy sm:text-[28px]">
        {value}
      </p>
      {hint ? <p className="text-xs leading-relaxed text-ink-soft">{hint}</p> : null}
    </div>
  );
}

export function MiniStat({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  tone?: "neutral" | "cyan" | "navy";
}) {
  const valueColor = { neutral: "text-navy", cyan: "text-cyan-deep", navy: "text-navy" }[tone];

  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 py-2.5">
      <span className="min-w-0 truncate text-sm text-ink-soft">{label}</span>
      <span className={`numeric shrink-0 text-sm font-semibold ${valueColor}`}>{value}</span>
    </div>
  );
}
