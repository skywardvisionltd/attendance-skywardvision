import type { ReactNode } from "react";
import { CircleAlert, Inbox } from "lucide-react";

export function EmptyState({
  title,
  body,
  action,
  icon: Icon = Inbox,
  className = "",
}: {
  title: string;
  body: string;
  action?: ReactNode;
  icon?: typeof Inbox;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-3 rounded-[12px] border border-dashed border-line bg-canvas/60 px-6 py-10 text-center ${className}`}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-surface ring-1 ring-line">
        <Icon className="size-5 text-ink-faint" aria-hidden />
      </span>
      <div className="max-w-md">
        <p className="text-sm font-semibold text-navy">{title}</p>
        <p className="mt-1 text-sm text-ink-soft">{body}</p>
      </div>
      {action}
    </div>
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div
      className="flex items-center gap-2 text-sm text-ink-soft"
      role="status"
      aria-live="polite"
    >
      <span className="size-3 animate-spin rounded-full border-2 border-line border-t-cyan" />
      {label}
    </div>
  );
}

export function SkeletonBlock({
  className = "",
  tone = "light",
}: {
  className?: string;
  tone?: "light" | "dark";
}) {
  return (
    <div
      className={`animate-pulse rounded-[8px] ${tone === "dark" ? "bg-navy-soft" : "bg-line-soft"} ${className}`}
      aria-hidden
    />
  );
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <ul className="divide-y divide-line-soft" aria-hidden>
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex items-center gap-3 py-3">
          <SkeletonBlock className="size-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <SkeletonBlock className="h-3 w-1/3" />
            <SkeletonBlock className="h-3 w-1/5" />
          </div>
          <SkeletonBlock className="h-6 w-16 rounded-full" />
        </li>
      ))}
    </ul>
  );
}

export function ErrorState({
  title = "Something went wrong",
  body,
  action,
}: {
  title?: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-[12px] border border-negative/25 bg-negative-tint px-5 py-4 sm:flex-row sm:items-center">
      <CircleAlert className="size-5 shrink-0 text-negative" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-navy">{title}</p>
        <p className="mt-1 text-sm text-ink">{body}</p>
      </div>
      {action}
    </div>
  );
}

/** Inline confirmation banner shown after a successful write. */
export function FlashMessage({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[8px] border border-cyan/25 bg-cyan-tint px-3.5 py-2.5 text-sm text-navy">
      {children}
    </p>
  );
}
