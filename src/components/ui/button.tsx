import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "dark" | "danger";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-cyan-deep text-surface hover:bg-cyan-press active:bg-cyan-press",
  secondary:
    "bg-surface text-navy ring-1 ring-line hover:ring-navy/25 hover:bg-canvas active:bg-canvas",
  ghost: "bg-transparent text-ink hover:bg-navy/5 hover:text-navy",
  dark: "bg-navy text-surface hover:bg-navy-soft active:bg-navy",
  danger: "bg-surface text-negative ring-1 ring-negative/30 hover:bg-negative-tint",
};

const sizes = {
  sm: "h-9 gap-1.5 px-3 text-[13px]",
  md: "h-10 gap-2 px-4 text-sm",
} as const;

/** `min-h-10` on the md size keeps every primary control a comfortable touch target. */
export function buttonClass(
  variant: ButtonVariant = "primary",
  size: keyof typeof sizes = "md",
  className = "",
) {
  return [
    "inline-flex shrink-0 select-none items-center justify-center rounded-[8px] font-semibold",
    "transition-colors disabled:pointer-events-none disabled:opacity-55",
    variants[variant],
    sizes[size],
    className,
  ].join(" ");
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: keyof typeof sizes }) {
  return (
    <button className={buttonClass(variant, size, className)} {...props}>
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: keyof typeof sizes }) {
  return (
    <Link className={buttonClass(variant, size, className)} href={href} {...props}>
      {children}
    </Link>
  );
}

export function IconButton({
  label,
  children,
  className = "",
  ...props
}: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={`inline-flex size-10 items-center justify-center rounded-[8px] text-ink transition-colors hover:bg-navy/5 hover:text-navy disabled:pointer-events-none disabled:opacity-55 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function TextLink({
  href,
  children,
  className = "",
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      className={`font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline ${className}`}
      href={href}
    >
      {children}
    </Link>
  );
}
