import { Suspense } from "react";
import Link from "next/link";
import {
  Activity,
  CalendarClock,
  Download,
  History,
  ShieldAlert,
  Users,
} from "lucide-react";
import { AuditFilterBar } from "@/components/audit/audit-filter-bar";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, SkeletonBlock } from "@/components/ui/states";
import { MiniStat, StatCard } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Pagination, hrefWith } from "@/components/ui/pagination";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { auditFilterKeys } from "@/lib/audit-filter-keys";
import { plural } from "@/lib/plural";
import { toLinkParams, type RawParams } from "@/lib/search-params";
import { requireAdmin } from "@/lib/auth";
import { formatInstant } from "@/lib/time";
import { getSettings } from "@/server/queries/settings";
import { readAuditFilters } from "./filters";
import {
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_LABEL,
  AUDIT_OUTCOMES,
  AUDIT_OUTCOME_LABEL,
  AUDIT_PAGE_SIZE,
  getAuditFacets,
  getAuditStats,
  listAuditHistory,
  type AuditOutcome,
} from "@/server/queries/audit";
import type { AuditCategory } from "@/server/audit";

export const metadata = { title: "Activity History — Skyward Vision" };
export const instant = false;

const BASE = "/dashboard/audit-logs";

/** A refusal is worth noticing; a completed action is not. Colour is never the only signal. */
const OUTCOME_TONE: Record<AuditOutcome, BadgeTone> = {
  success: "neutral",
  failure: "caution",
  denied: "caution",
  error: "negative",
};

const CATEGORY_TONE: Partial<Record<AuditCategory, BadgeTone>> = {
  security: "negative",
  authentication: "cyan",
  export: "navy",
};

function targetLabel(entityType: string, entityId: string): string {
  const short = entityId.length > 12 ? `${entityId.slice(0, 8)}…` : entityId;
  return `${entityType.replace(/_/g, " ")} · ${short}`;
}

async function HistoryArea({ raw }: { raw: RawParams }) {
  // A Suspense child can render before the layout's auth check lands, so the queries are gated here.
  await requireAdmin();

  const filters = readAuditFilters(raw);
  const settings = await getSettings();

  const [history, stats, facets] = await Promise.all([
    listAuditHistory(filters, settings.timezone),
    getAuditStats(),
    getAuditFacets(),
  ]);

  const params = toLinkParams(raw);
  const isFiltered = auditFilterKeys.some((key) => (params[key] ?? "") !== "");

  const resultLabel = isFiltered
    ? `${plural(history.total, "matching event")} in the history, newest first. Times shown in ${settings.timezone}.`
    : `${plural(history.total, "recorded event")} since this portal began keeping history. Times shown in ${settings.timezone}.`;

  return (
    <>
      <AuditFilterBar
        admins={facets.admins.map((admin) => ({ value: admin.id, label: admin.name }))}
        actions={facets.actions.map((action) => ({ value: action, label: action }))}
        categories={AUDIT_CATEGORIES.map((category) => ({
          value: category,
          label: AUDIT_CATEGORY_LABEL[category],
        }))}
        entityTypes={facets.entityTypes.map((entityType) => ({
          value: entityType,
          label: entityType.replace(/_/g, " "),
        }))}
        from={filters.from}
        outcomes={AUDIT_OUTCOMES.map((outcome) => ({
          value: outcome,
          label: AUDIT_OUTCOME_LABEL[outcome],
        }))}
        resultLabel={resultLabel}
        to={filters.to}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          hint="Every entry is a real action the portal recorded."
          icon={History}
          label="Events in history"
          value={stats.total}
        />
        <StatCard
          hint={
            stats.newestAt
              ? `Measured back from ${formatInstant(stats.newestAt, settings.timezone)}.`
              : "No events recorded yet."
          }
          icon={CalendarClock}
          label="Last 30 days"
          value={stats.last30Days}
        />
        <StatCard
          hint="Refusals, denials and failures — the ones worth reading."
          icon={ShieldAlert}
          label="Unsuccessful events"
          value={stats.warningsLast30Days}
        />
        <StatCard
          hint="Administrators with at least one recorded action."
          icon={Users}
          label="People in the log"
          value={stats.admins}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Card padded={false}>
          <CardHeader
            action={
              <Link
                className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-line bg-surface px-3 text-sm font-medium text-navy transition-colors hover:border-cyan hover:text-cyan-deep"
                href={hrefWith(`${BASE}/export`, params, {})}
              >
                <Download className="size-4" aria-hidden />
                {isFiltered ? "Export this view" : "Export all events"}
              </Link>
            }
            className="px-4 pb-3 pt-4 sm:px-5"
            description="Newest first. Select any row for the stored values behind it."
            title="Event history"
          />

          {history.rows.length === 0 ? (
            <div className="px-4 pb-5 sm:px-5">
              <EmptyState
                body={
                  isFiltered
                    ? "Nothing in the history matches those filters. Widen the dates or clear a filter."
                    : "The portal has not recorded an event yet. Actions appear here as soon as they happen."
                }
                title="No matching events"
              />
            </div>
          ) : (
            <>
              {/* Desktop and tablet: one row per event, six columns, the whole width used. */}
              <div className="hidden sm:block">
                <TableShell>
                  <Table>
                    <THead>
                      <Th className="w-[17%]">Timestamp</Th>
                      <Th className="w-[17%]">Administrator</Th>
                      <Th className="w-[23%]">Action</Th>
                      <Th className="w-[15%]">Category</Th>
                      <Th className="w-[17%]">Target</Th>
                      <Th className="w-[11%]">Result</Th>
                    </THead>
                    <tbody>
                      {history.rows.map((row) => (
                        <Tr key={row.id}>
                          <Td>
                            <Link
                              className="numeric block truncate text-sm text-navy hover:text-cyan-deep"
                              href={`${BASE}/${row.id}`}
                            >
                              {formatInstant(row.createdAt, settings.timezone)}
                            </Link>
                          </Td>
                          <Td>
                            <span className="block truncate">
                              {row.adminName ?? "No administrator"}
                            </span>
                            {row.adminUsername ? (
                              <span className="block truncate text-xs text-ink-faint">
                                @{row.adminUsername}
                              </span>
                            ) : null}
                          </Td>
                          <Td>
                            <span className="block truncate" title={row.summary}>
                              {row.summary}
                            </span>
                            <span className="numeric block truncate text-xs text-ink-faint">
                              {row.action}
                            </span>
                          </Td>
                          <Td>
                            <Badge tone={CATEGORY_TONE[row.category] ?? "neutral"}>
                              {AUDIT_CATEGORY_LABEL[row.category]}
                            </Badge>
                          </Td>
                          <Td>
                            <span className="numeric block truncate text-xs text-ink-soft">
                              {targetLabel(row.entityType, row.entityId)}
                            </span>
                          </Td>
                          <Td>
                            <Badge tone={OUTCOME_TONE[row.outcome]}>
                              {AUDIT_OUTCOME_LABEL[row.outcome]}
                            </Badge>
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </TableShell>
              </div>

              {/* Phones: the same rows as cards, with the two facts that matter on the first line. */}
              <ul className="flex flex-col gap-2.5 px-4 pb-4 sm:hidden">
                {history.rows.map((row) => (
                  <li key={row.id}>
                    <Link
                      className="block rounded-[10px] border border-line bg-canvas/60 p-3 transition-colors hover:border-cyan"
                      href={`${BASE}/${row.id}`}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="numeric min-w-0 text-xs text-ink-soft">
                          {formatInstant(row.createdAt, settings.timezone)}
                        </span>
                        <Badge tone={OUTCOME_TONE[row.outcome]}>
                          {AUDIT_OUTCOME_LABEL[row.outcome]}
                        </Badge>
                      </span>
                      <span className="mt-1.5 block text-sm text-navy">{row.summary}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone={CATEGORY_TONE[row.category] ?? "neutral"}>
                          {AUDIT_CATEGORY_LABEL[row.category]}
                        </Badge>
                        <span className="min-w-0 truncate text-xs text-ink-faint">
                          {row.adminName ?? "No administrator"}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>

              <Pagination
                basePath={BASE}
                itemLabel="events"
                page={history.page}
                pageCount={history.pageCount}
                pageSize={AUDIT_PAGE_SIZE}
                params={params}
                total={history.total}
              />
            </>
          )}
        </Card>

        <Card>
          <CardHeader
            description="Counts straight from the history table, all time."
            title="By category"
          />
          {stats.byCategory.length === 0 ? (
            <p className="text-sm text-ink-soft">Nothing has been recorded yet.</p>
          ) : (
            <div className="divide-y divide-line-soft">
              {stats.byCategory.map((row) => (
                <MiniStat
                  key={row.category}
                  label={AUDIT_CATEGORY_LABEL[row.category]}
                  value={row.count}
                />
              ))}
            </div>
          )}
          <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-ink-faint">
            <Activity className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Select any row to read the stored values behind it — who acted, what changed, and the
            safe metadata kept with it. Entries are append-only: nothing on this screen can edit or
            delete one.
          </p>
        </Card>
      </div>
    </>
  );
}

export default async function AuditLogsPage(props: { searchParams: Promise<RawParams> }) {
  const raw = await props.searchParams;

  return (
    <PageContainer>
      <PageHeader
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Activity history" }]}
        description="Every administrative action, credential change, export and refused attempt, kept as an append-only record."
        title="Activity History"
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-4">
            <SkeletonBlock className="h-10 w-full rounded-[8px]" />
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <SkeletonBlock className="h-28 rounded-[12px]" key={index}
                />
              ))}
            </div>
            <SkeletonBlock className="h-72 rounded-[12px]" />
          </div>
        }
      >
        <HistoryArea raw={raw} />
      </Suspense>
    </PageContainer>
  );
}
