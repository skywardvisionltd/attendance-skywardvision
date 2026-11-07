import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export const controlClass =
  "h-10 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-navy " +
  "transition-colors placeholder:text-ink-faint " +
  "focus:border-cyan focus:outline-none focus:ring-2 focus:ring-cyan/20 " +
  "disabled:cursor-not-allowed disabled:bg-canvas disabled:text-ink-soft";

export const selectClass = `${controlClass} appearance-none bg-[url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%235f6b7d' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")] bg-[length:16px] bg-[position:right_0.75rem_center] bg-no-repeat pr-10`;

export function Field({
  label,
  htmlFor,
  required,
  hint,
  errors,
  children,
  className = "",
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  hint?: string;
  errors?: string[];
  children: ReactNode;
  className?: string;
}) {
  const describedBy = hint ? `${htmlFor}-hint` : undefined;

  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <label
        htmlFor={htmlFor}
        className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft"
      >
        {label}
        {required ? <span className="ml-1 text-cyan-deep">*</span> : null}
      </label>
      {children}
      {hint ? (
        <p id={describedBy} className="text-xs text-ink-faint">
          {hint}
        </p>
      ) : null}
      {errors?.length ? (
        <p className="text-xs font-medium text-negative" role="alert">
          {errors[0]}
        </p>
      ) : null}
    </div>
  );
}

export function Input({
  className = "",
  invalid,
  ...props
}: ComponentProps<"input"> & { invalid?: boolean }) {
  return (
    <input
      className={`${controlClass} ${invalid ? "border-negative/60 focus:border-negative focus:ring-negative/15" : ""} ${className}`}
      {...props}
    />
  );
}

export function Select({
  className = "",
  invalid,
  children,
  ...props
}: ComponentProps<"select"> & { invalid?: boolean }) {
  return (
    <select
      className={`${selectClass} ${invalid ? "border-negative/60" : ""} ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function FormActions({
  cancelHref,
  children,
}: {
  cancelHref?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-5">
      {children}
      {cancelHref ? (
        <Link
          href={cancelHref}
          className="inline-flex h-10 items-center rounded-[8px] px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
        >
          Cancel
        </Link>
      ) : null}
    </div>
  );
}
