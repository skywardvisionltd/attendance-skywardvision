import { requireAdmin } from "@/lib/auth";
import { readParam, toRawParams } from "@/lib/search-params";
import { attachmentHeader } from "@/server/exports/csv";
import { monthlyRecordXlsx } from "@/server/exports/monthly-record-workbook";
import { recordExport } from "@/server/exports/download";
import { loadMonthlyRecord } from "@/server/reports/monthly-record";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * The workbook is the owner's paper register, so it is the one export that does not go through
 * `sendReport`: that path builds tabular sheets, and this file has to keep a merged title band, a
 * floating lockup and two identically laid out `IN` / `OUT` worksheets. Everything else is the
 * same contract — the admin is re-checked, the month is re-queried, and the download is logged.
 */
export async function GET(request: Request): Promise<Response> {
  const admin = await requireAdmin();

  const raw = toRawParams(new URL(request.url).searchParams);
  if (readParam(raw, "format") !== "xlsx") return new Response(null, { status: 400 });

  const record = await loadMonthlyRecord({
    year: readParam(raw, "year"),
    month: readParam(raw, "month"),
  });

  const { matrix } = record;
  const period = `${matrix.year}-${String(matrix.month).padStart(2, "0")}`;

  await recordExport({
    adminId: admin.id,
    adminName: admin.fullName,
    kind: "monthly_record",
    format: "xlsx",
    entityId: "company",
    summary: `the ${matrix.monthLabel} ${matrix.year} employees monthly record`,
    details: { employees: matrix.rows.length, days: matrix.days.length, records: record.sessions.length },
  });

  const body = await monthlyRecordXlsx({
    matrix,
    company: record.settings.companyName,
    generatedAt: new Date(),
  });

  const filename = `skyward-monthly-record_${period}.xlsx`;

  return new Response(new Uint8Array(body), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": attachmentHeader(filename),
      "Content-Length": String(body.byteLength),
      "Content-Type": XLSX_TYPE,
    },
  });
}
