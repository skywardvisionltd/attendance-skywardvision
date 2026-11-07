import { requireAdmin } from "@/lib/auth";
import { toRawParams } from "@/lib/search-params";
import { formatInstant } from "@/lib/time";
import { csvResponse, toCsv } from "@/server/exports/csv";
import { recordExport } from "@/server/exports/download";
import { getSettings } from "@/server/queries/settings";
import {
  AUDIT_CATEGORY_LABEL,
  AUDIT_EXPORT_CAP,
  AUDIT_OUTCOME_LABEL,
  listAuditExportRows,
} from "@/server/queries/audit";
import { readAuditFilters } from "../filters";

/**
 * The history as a spreadsheet, filtered exactly the way the screen is filtered. The download is
 * itself an event in the history — a file of administrative actions leaving the portal is a
 * disclosure the company should be able to see afterwards — and it is capped rather than exhaustive,
 * because a table that grows on every action must never be dumped in one request.
 */
export async function GET(request: Request): Promise<Response> {
  const admin = await requireAdmin();

  const raw = toRawParams(new URL(request.url).searchParams);
  const filters = readAuditFilters(raw);
  const settings = await getSettings();

  const rows = await listAuditExportRows(filters, settings.timezone);

  const body = toCsv(
    [
      "Timestamp (company time)",
      "Timestamp (UTC)",
      "Administrator",
      "Category",
      "Action",
      "Target type",
      "Target id",
      "Result",
      "Summary",
      "Metadata",
    ],
    rows.map((row) => [
      formatInstant(row.createdAt, settings.timezone),
      row.createdAt.toISOString(),
      row.adminName ?? row.adminUsername ?? "No administrator",
      AUDIT_CATEGORY_LABEL[row.category],
      row.action,
      row.entityType,
      row.entityId,
      AUDIT_OUTCOME_LABEL[row.outcome],
      row.summary,
      renderDetails(row.details),
    ]),
  );

  await recordExport({
    adminId: admin.id,
    adminName: admin.fullName,
    kind: "audit_history",
    format: "csv",
    entityId: "audit_entries",
    summary: `${rows.length} of the activity history events`,
    details: {
      rows: rows.length,
      capped: rows.length >= AUDIT_EXPORT_CAP,
      category: filters.category,
      outcome: filters.outcome,
      from: filters.from,
      to: filters.to,
    },
  });

  return csvResponse(`skyward-activity-history-${new Date().toISOString().slice(0, 10)}.csv`, body);
}

/**
 * The stored metadata, flattened into one cell. Whatever is in this column already passed the
 * history writer's sanitiser, so no password, token, cookie or connection string can appear here.
 */
function renderDetails(details: Record<string, unknown> | null): string {
  if (!details) return "";
  return Object.entries(details)
    .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join("|") : String(value ?? "")}`)
    .join("; ");
}
