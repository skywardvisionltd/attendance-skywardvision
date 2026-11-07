import "server-only";

export type CsvCell = string | number | null | undefined;

const BOM = "﻿";

/**
 * A cell that starts with a formula marker is handed to the spreadsheet reader as text, so a
 * name or designation typed by an admin can never become a formula when the file is opened.
 */
function neutralise(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (/^[=+@-]/.test(value) || /^[\t\r\n]/.test(value)) return `'${value}`;
  return value;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const line = (cells: readonly CsvCell[]) =>
    cells.map((cell) => `"${neutralise(cell).replace(/"/g, '""')}"`).join(",");

  // BOM first so Excel opens a UTF-8 file with the names intact.
  return `${BOM}${[headers, ...rows].map(line).join("\r\n")}\r\n`;
}

function safeFilename(filename: string): string {
  return filename.replace(/[^\w.-]+/g, "_").slice(0, 120);
}

export function attachmentHeader(filename: string): string {
  const safe = safeFilename(filename);
  return `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

export function csvResponse(filename: string, body: string): Response {
  return new Response(body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": attachmentHeader(filename),
      "Content-Type": "text/csv; charset=utf-8",
    },
  });
}
