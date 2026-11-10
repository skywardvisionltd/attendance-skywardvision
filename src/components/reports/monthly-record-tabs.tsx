import Link from "next/link";
import { hrefWith, type Params } from "@/components/ui/pagination";

export const MONTHLY_RECORD_DIRECTIONS = ["in", "out"] as const;
export type MonthlyRecordDirectionParam = (typeof MONTHLY_RECORD_DIRECTIONS)[number];

const TABS: { value: MonthlyRecordDirectionParam; label: string; description: string }[] = [
  { value: "in", label: "IN", description: "Check-in times" },
  { value: "out", label: "OUT", description: "Check-out times" },
];

export function isMonthlyRecordDirection(
  value: string,
): value is MonthlyRecordDirectionParam {
  return (MONTHLY_RECORD_DIRECTIONS as readonly string[]).includes(value);
}

/**
 * The two worksheets of the paper record, kept as plain links: `IN` is the default and drops the
 * param, so a shared link and a refreshed page land on the same sheet the admin was already on.
 */
export function MonthlyRecordTabs({
  basePath,
  params,
  direction,
}: {
  basePath: string;
  params: Params;
  direction: MonthlyRecordDirectionParam;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Attendance sheet">
      {TABS.map((tab) => {
        const active = tab.value === direction;

        return (
          <Link
            aria-current={active ? "true" : undefined}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold uppercase tracking-[0.06em] transition-colors ${
              active
                ? "border-navy bg-navy text-surface"
                : "border-line bg-surface text-ink hover:border-cyan hover:text-cyan-deep"
            }`}
            href={hrefWith(basePath, params, { view: tab.value === "in" ? undefined : tab.value })}
            key={tab.value}
            role="tab"
            title={tab.description}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
