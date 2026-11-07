import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardHeader, DefinitionGrid } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { requireAdmin } from "@/lib/auth";
import { isUuid } from "@/lib/search-params";
import { formatInstant } from "@/lib/time";
import { getSettings } from "@/server/queries/settings";
import {
  AUDIT_CATEGORY_LABEL,
  AUDIT_OUTCOME_LABEL,
  getAuditDetail,
} from "@/server/queries/audit";
import type { AuditOutcome } from "@/server/queries/audit";

export const metadata = { title: "Activity Detail — Skyward Vision" };
export const instant = false;

const OUTCOME_TONE: Record<AuditOutcome, BadgeTone> = {
  success: "neutral",
  failure: "caution",
  denied: "caution",
  error: "negative",
};

/**
 * One stored event, exactly as the history holds it. There is no edit or delete control anywhere on
 * this page by design: the record is the company's evidence, and the only thing an admin may do with
 * a past entry is read it.
 */
export default async function AuditDetailPage(props: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await props.params;

  const settings = await getSettings();
  const entry = isUuid(id) ? await getAuditDetail(id) : null;

  if (!entry) {
    return (
      <PageContainer>
        <PageHeader
          breadcrumbs={[
            { href: "/dashboard", label: "Dashboard" },
            { href: "/dashboard/audit-logs", label: "Activity history" },
            { label: "Event" },
          ]}
          title="Activity detail"
        />
        <EmptyState
          body="This id is not in the history table. Either the address is mistyped or the event predates the record keeping."
          title="No such event"
          action={
            <Link
              className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-line bg-surface px-3 text-sm font-medium text-navy transition-colors hover:border-cyan hover:text-cyan-deep"
              href="/dashboard/audit-logs"
            >
              <ArrowLeft className="size-4" aria-hidden />
              Back to the history
            </Link>
          }
        />
      </PageContainer>
    );
  }

  const details = entry.details ? Object.entries(entry.details) : [];

  return (
    <PageContainer>
      <PageHeader
        breadcrumbs={[
          { href: "/dashboard", label: "Dashboard" },
          { href: "/dashboard/audit-logs", label: "Activity history" },
          { label: "Event" },
        ]}
        description={formatInstant(entry.createdAt, settings.timezone)}
        title={AUDIT_CATEGORY_LABEL[entry.category]}
      />

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader
            action={
              <Link
                className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-line bg-surface px-3 text-sm font-medium text-navy transition-colors hover:border-cyan hover:text-cyan-deep"
                href="/dashboard/audit-logs"
              >
                <ArrowLeft className="size-4" aria-hidden />
                All events
              </Link>
            }
            description="What happened, who did it, and which record it touched."
            title="Event"
          />

          <p className="mb-5 text-[15px] leading-relaxed text-navy">{entry.summary}</p>

          <DefinitionGrid
            columns="md"
            items={[
              {
                label: "Recorded at",
                value: <span className="numeric">{formatInstant(entry.createdAt, settings.timezone)}</span>,
              },
              {
                label: "Administrator",
                value: entry.adminName
                  ? `${entry.adminName}${entry.adminUsername ? ` · @${entry.adminUsername}` : ""}`
                  : "No administrator attached",
              },
              { label: "Category", value: AUDIT_CATEGORY_LABEL[entry.category] },
              { label: "Action code", value: <span className="numeric">{entry.action}</span> },
              {
                label: "Result",
                value: (
                  <Badge tone={OUTCOME_TONE[entry.outcome]}>{AUDIT_OUTCOME_LABEL[entry.outcome]}</Badge>
                ),
              },
              {
                label: "Target record",
                value: (
                  <span className="numeric">
                    {entry.entityType.replace(/_/g, " ")} · {entry.entityId}
                  </span>
                ),
              },
            ]}
          />
        </Card>

        <Card>
          <CardHeader
            description="Stored with the event when the action had more than one outcome."
            title="Metadata"
          />

          {details.length === 0 ? (
            <p className="text-sm text-ink-soft">
              This event kept no extra metadata — the summary above is the whole record.
            </p>
          ) : (
            <dl className="divide-y divide-line-soft">
              {details.map(([key, value]) => (
                <div key={key} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5">
                  <dt className="numeric min-w-0 flex-1 text-sm text-ink-soft">
                    {key.replace(/_/g, " ")}
                  </dt>
                  <dd className="numeric max-w-full break-words text-sm font-medium text-navy">
                    {render(value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-ink-faint">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Passwords, tokens, credential secrets, cookies and connection strings are dropped before
            an entry is written, so nothing on this page can be lifted into a session. Signed in as{" "}
            {admin.fullName}.
          </p>
        </Card>
      </div>
    </PageContainer>
  );
}

/** A stored value is always a scalar or a short list of scalars; nothing here is HTML. */
function render(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join(", ");
  if (value === null || value === undefined) return "—";
  return String(value);
}
