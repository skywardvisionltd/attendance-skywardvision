import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

/**
 * Tables are the densest part of this product, so every list page shares one shell: a bordered
 * card with a header row. The layout is `table-fixed` — column widths come from the `<Th>` hints,
 * never from the content — so a long designation wraps inside its column instead of forcing a
 * sideways scrollbar onto a phone. Every table therefore names its own breakpoints: a column that
 * cannot earn its width at a given size is hidden rather than squeezed.
 */
export function TableShell({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-[12px] border border-line bg-surface shadow-card ${className}`}
    >
      {children}
    </div>
  );
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <table className="numeric w-full table-fixed border-collapse text-left text-sm">
      {children}
    </table>
  );
}

export function THead({ children }: { children: ReactNode }) {
  return (
    <thead className="border-b border-line bg-canvas/70 text-[10px] uppercase tracking-[0.06em] text-ink-soft sm:text-[11px] sm:tracking-[0.08em]">
      <tr>{children}</tr>
    </thead>
  );
}

export function Th({
  children,
  className = "",
  scope = "col",
}: {
  children?: ReactNode;
  className?: string;
  scope?: "col" | "row";
}) {
  return (
    <th
      scope={scope}
      className={`break-words px-3 py-3 align-bottom font-semibold sm:px-4 ${className}`}
    >
      {children}
    </th>
  );
}

export function Td({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <td className={`break-words px-3 py-3 align-middle text-ink sm:px-4 ${className}`}>{children}</td>;
}

export function Tr({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <tr className={`border-b border-line-soft transition-colors last:border-b-0 hover:bg-canvas/70 ${className}`}>
      {children}
    </tr>
  );
}

export type SortDirection = "asc" | "desc";

export function SortHeader({
  label,
  field,
  activeField,
  direction,
  onSort,
  className = "",
}: {
  label: string;
  field: string;
  activeField: string;
  direction: SortDirection;
  onSort: (field: string) => void;
  className?: string;
}) {
  const active = activeField === field;
  const Icon = active ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <Th className={className}>
      <button
        type="button"
        onClick={() => onSort(field)}
        className={`-mx-1.5 inline-flex items-center gap-1.5 rounded px-1.5 py-1 uppercase tracking-[0.06em] transition-colors hover:text-navy sm:tracking-[0.08em] ${
          active ? "text-navy" : ""
        }`}
        aria-label={`Sort by ${label}`}
      >
        {label}
        <Icon className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
      </button>
    </Th>
  );
}

export function TableFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line bg-canvas/50 px-3 py-2.5 text-xs text-ink-soft sm:px-4">
      {children}
    </div>
  );
}
