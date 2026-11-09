import "server-only";
import { logInfo } from "@/server/log";
import { pdfBuffer } from "@/server/exports/document";
import type { ExportReport } from "@/server/exports/report-tables";
import { attachmentHeader, csvResponse, toCsv } from "@/server/exports/csv";
import { xlsxBuffer } from "@/server/exports/workbook";

export const EXPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export function isExportFormat(value: string | null | undefined): value is ExportFormat {
  return EXPORT_FORMATS.includes(value as ExportFormat);
}

const CONTENT_TYPE: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

/**
 * One report, three real file formats. A spreadsheet gets every table as its own worksheet, a
 * CSV gets the row-level records, and the PDF gets the same tables paginated with headers.
 */
export async function sendReport(
  report: ExportReport,
  format: ExportFormat,
): Promise<Response> {
  const filename = `${report.filename}.${format}`;

  if (format === "csv") {
    return csvResponse(
      filename,
      toCsv(
        report.csvTable.columns.map((column) => column.header),
        report.csvTable.rows,
      ),
    );
  }

  const body = format === "pdf" ? await pdfBuffer(report) : await xlsxBuffer(report);

  return new Response(new Uint8Array(body), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": attachmentHeader(filename),
      "Content-Length": String(body.byteLength),
      "Content-Type": CONTENT_TYPE[format],
    },
  });
}

/**
 * A PDF the browser saves instead of opening in the tab. Never cached: a card or profile document
 * mirrors the record at the moment of the request, and revoking a link has to take effect on the
 * very next download.
 */
export function pdfResponse(filename: string, body: Buffer): Response {
  return new Response(new Uint8Array(body), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": attachmentHeader(filename),
      "Content-Length": String(body.byteLength),
      "Content-Type": CONTENT_TYPE.pdf,
    },
  });
}

/**
 * Every file that leaves the portal is a disclosure, so every download is written to the process
 * log before the bytes are returned: which report, which format, which record it was about and the
 * window it covered. Nothing personal from the file itself reaches the log — the row counts and the
 * window are enough to see what went out.
 *
 * `adminName` and `summary` exist for the callers' sake: they describe the file in the admin's own
 * words, and neither belongs in a deployment log.
 */
export async function recordExport(input: {
  adminId: string;
  adminName: string;
  kind: string;
  format: ExportFormat;
  entityId: string;
  summary: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  const context: Record<string, string | number | boolean> = {
    action: `export.${input.kind}.${input.format}`,
    entity_id: input.entityId,
    admin_id: input.adminId,
  };

  for (const [key, value] of Object.entries(input.details ?? {})) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      context[key] = value;
    }
  }

  logInfo("export.downloaded", context);
}
