import type { ReactNode } from "react";

export function Card({
  children,
  className = "",
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section
      className={`rounded-[12px] border border-line bg-surface shadow-card ${
        padded ? "p-4 sm:p-5 lg:p-6" : ""
      } ${className}`}
    >
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  description,
  action,
  className = "",
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-2 ${
        className || "mb-4"
      }`}
    >
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-navy">{title}</h2>
        {description ? <p className="mt-1 text-sm text-ink-soft">{description}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/** A titled block of key/value readouts, used on detail pages. */
export function DefinitionGrid({
  items,
  columns = "sm",
}: {
  items: { label: string; value: ReactNode }[];
  columns?: "sm" | "md" | "lg";
}) {
  const grid = {
    sm: "sm:grid-cols-2",
    md: "sm:grid-cols-2 lg:grid-cols-3",
    lg: "sm:grid-cols-2 lg:grid-cols-4",
  }[columns];

  return (
    <dl className={`grid gap-x-6 gap-y-5 ${grid}`}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
            {item.label}
          </dt>
          <dd className="mt-1.5 text-sm text-navy">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
