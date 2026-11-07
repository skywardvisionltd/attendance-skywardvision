import Link from "next/link";
import { ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import { Th } from "@/components/ui/table";

export type Params = Record<string, string | undefined>;

/** Keeps the current query while swapping in the values a control changed. */
export function hrefWith(
  basePath: string,
  params: Params,
  overrides: Params,
): string {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries({ ...params, ...overrides })) {
    if (value) search.set(key, value);
  }

  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function SortHeaderLink({
  label,
  field,
  sort,
  direction,
  basePath,
  params,
  className = "",
}: {
  label: string;
  field: string;
  sort?: string;
  direction: "asc" | "desc";
  basePath: string;
  params: Params;
  className?: string;
}) {
  const active = sort === field;
  const next = active ? (direction === "asc" ? "desc" : "asc") : "asc";

  return (
    <Th className={className}>
      <Link
        aria-current={active ? "true" : undefined}
        className={`-mx-1.5 inline-flex items-center gap-1.5 rounded px-1.5 py-1 uppercase tracking-[0.06em] transition-colors hover:text-navy sm:tracking-[0.08em] ${
          active ? "text-navy" : ""
        }`}
        href={hrefWith(basePath, params, {
          sort: field,
          dir: next,
          page: undefined,
        })}
      >
        {label}
        <ChevronsUpDown
          className={`size-3.5 shrink-0 ${active ? "text-cyan-deep" : "text-ink-faint"}`}
          aria-hidden
        />
      </Link>
    </Th>
  );
}

function windowed(page: number, pageCount: number): number[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
  const pages = new Set([1, pageCount, page - 1, page, page + 1]);
  const sorted = [...pages].filter((value) => value >= 1 && value <= pageCount).sort((a, b) => a - b);

  const withGaps: number[] = [];
  for (const value of sorted) {
    if (withGaps.length && value - (withGaps[withGaps.length - 1] ?? 0) > 1) withGaps.push(0);
    withGaps.push(value);
  }
  return withGaps;
}

export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  basePath,
  params,
  itemLabel = "records",
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  basePath: string;
  params: Params;
  itemLabel?: string;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  const cell =
    "inline-flex size-9 items-center justify-center rounded-[8px] text-sm font-medium transition-colors";

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line bg-canvas/50 px-3 py-2.5 sm:px-4"
    >
      <p className="numeric min-w-0 flex-1 truncate text-xs text-ink-soft sm:flex-none">
        Showing {from}–{to} of {total} {itemLabel}
      </p>

      <div className="flex min-w-0 flex-wrap items-center justify-end gap-1 sm:ml-auto">
        {page > 1 ? (
          <Link
            aria-label="Previous page"
            className={`${cell} text-ink hover:bg-surface hover:text-navy`}
            href={hrefWith(basePath, params, { page: String(page - 1) })}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Link>
        ) : (
          <span aria-disabled className={`${cell} text-ink-faint`}>
            <ChevronLeft className="size-4" aria-hidden />
          </span>
        )}

        {windowed(page, pageCount).map((value, index) =>
          value === 0 ? (
            <span key={`gap-${index}`} className="px-1 text-xs text-ink-faint">
              …
            </span>
          ) : (
            <Link
              aria-current={value === page ? "page" : undefined}
              className={`${cell} ${
                value === page
                  ? "bg-navy text-surface"
                  : "text-ink hover:bg-surface hover:text-navy"
              }`}
              href={hrefWith(basePath, params, { page: String(value) })}
              key={value}
            >
              {value}
            </Link>
          ),
        )}

        {page < pageCount ? (
          <Link
            aria-label="Next page"
            className={`${cell} text-ink hover:bg-surface hover:text-navy`}
            href={hrefWith(basePath, params, { page: String(page + 1) })}
          >
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : (
          <span aria-disabled className={`${cell} text-ink-faint`}>
            <ChevronRight className="size-4" aria-hidden />
          </span>
        )}
      </div>
    </nav>
  );
}
