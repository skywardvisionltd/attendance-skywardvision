import Link from "next/link";
import { hrefWith, type Params } from "@/components/ui/pagination";

export const REPORT_VIEWS = ["summary", "employees", "departments", "exceptions"] as const;
export type ReportsView = (typeof REPORT_VIEWS)[number];

const TABS: { value: ReportsView; label: string }[] = [
  { value: "summary", label: "Summary" },
  { value: "employees", label: "By employee" },
  { value: "departments", label: "By department" },
  { value: "exceptions", label: "Exceptions" },
];

export function isReportsView(value: string): value is ReportsView {
  return (REPORT_VIEWS as readonly string[]).includes(value);
}

/**
 * Plain links again: the view decides which of the already-fetched rollups is drawn, so the
 * totals never disagree with the period that was queried.
 */
export function ReportsViewTabs({
  basePath,
  params,
  view,
  counts,
}: {
  basePath: string;
  params: Params;
  view: ReportsView;
  counts: Partial<Record<ReportsView, number>>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="tablist">
      {TABS.map((tab) => {
        const active = tab.value === view;
        const count = counts[tab.value];

        return (
          <Link
            aria-current={active ? "true" : undefined}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors ${
              active
                ? "border-navy bg-navy text-surface"
                : "border-line bg-surface text-ink hover:border-cyan hover:text-cyan-deep"
            }`}
            href={hrefWith(basePath, params, { view: tab.value === "summary" ? undefined : tab.value, page: undefined })}
            key={tab.value}
            role="tab"
          >
            {tab.label}
            {count !== undefined ? (
              <span className={`numeric text-xs ${active ? "text-surface/80" : "text-ink-faint"}`}>
                {count}
              </span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
