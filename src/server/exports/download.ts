import "server-only";
import { recordAudit } from "@/server/audit";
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
 * Every file that leaves the portal is a disclosure, so every download is written to the history
 * before the bytes are returned: which report, which format, which window, and the record it was
 * about. Nothing personal from the file itself is copied into the entry — the row counts are enough
 * to see what went out.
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
  await recordAudit({
    adminId: input.adminId,
    category: "export",
    action: `export.${input.kind}.${input.format}`,
    entityType: input.kind,
    entityId: input.entityId,
    summary: `${input.adminName} downloaded ${input.summary} (${input.format.toUpperCase()}).`,
    details: { format: input.format, ...(input.details ?? {}) },
  });
}
