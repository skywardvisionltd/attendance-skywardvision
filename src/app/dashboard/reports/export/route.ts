import { requireAdmin } from "@/lib/auth";
import { readEnumParam, readParam, toRawParams } from "@/lib/search-params";
import { isExportFormat, recordExport, sendReport } from "@/server/exports/download";
import { buildCompanyReport } from "@/server/exports/report-tables";
import { loadReportData, REPORT_STATUSES } from "@/server/reports/dataset";

/**
 * The company-wide download. It re-runs `loadReportData` with the query string the reports
 * screen used, so the file cannot disagree with the figures on screen, and the admin session is
 * checked before any row leaves the server.
 */
export async function GET(request: Request): Promise<Response> {
  const admin = await requireAdmin();

  const raw = toRawParams(new URL(request.url).searchParams);
  const format = readParam(raw, "format");
  if (!isExportFormat(format)) return new Response(null, { status: 400 });

  const filters = {
    from: readParam(raw, "from"),
    to: readParam(raw, "to"),
    employeeId: readParam(raw, "employee"),
    departmentId: readParam(raw, "department"),
    search: readParam(raw, "q"),
    status: readEnumParam(raw, "status", REPORT_STATUSES, "all"),
  };

  const dataset = await loadReportData(filters);

  await recordExport({
    adminId: admin.id,
    adminName: admin.fullName,
    kind: "report",
    format,
    entityId: "company",
    summary: "the company attendance report",
    details: { rows: dataset.matching.length, from: filters.from, to: filters.to },
  });

  return sendReport(buildCompanyReport(dataset), format);
}
