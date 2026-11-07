import "server-only";
import ExcelJS from "exceljs";
import type { ExportReport, ExportTable } from "@/server/exports/report-tables";

const NAVY = "FF101727";
const CYAN = "FF0196C8";
const CANVAS = "FFF2F4F7";
const INK = "FF333333";

/**
 * ExcelJS keeps a leading `=` in a cell as a shared string, never a formula — the probe in
 * Phase 3 QA confirmed the written sheet carries `<c t="s">`, so hostile field values cannot
 * execute. Nothing here builds a `formula` cell.
 */
function writeCell(cell: ExcelJS.Cell, value: string | number | null, numeric: boolean) {
  if (value === null || value === "") {
    cell.value = "";
    if (numeric) cell.alignment = { horizontal: "right" };
    return;
  }
  cell.value = value;
  if (typeof value === "number") {
    cell.numFmt = "0.00";
    cell.alignment = { horizontal: "right" };
  } else if (numeric) {
    cell.alignment = { horizontal: "right" };
  }
}

function headerRow(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: NAVY } };
  row.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: CANVAS } };
    cell.border = { bottom: { style: "thin", color: { argb: "FFD7DCE5" } } };
    cell.alignment = { vertical: "middle", ...cell.alignment };
  });
  row.height = 20;
}

function writeTable(workbook: ExcelJS.Workbook, table: ExportTable) {
  const sheet = workbook.addWorksheet(table.name, {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = table.columns.map((column) => ({
    header: column.header,
    key: column.header,
    width: column.width,
  }));

  headerRow(sheet.getRow(1));

  for (const values of table.rows) {
    const row = sheet.addRow(values);
    values.forEach((value, index) => {
      writeCell(row.getCell(index + 1), value as string | number | null, Boolean(table.columns[index]?.numeric));
    });
  }

  if (table.rows.length > 0) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: table.columns.length },
    };
  }

  sheet.getRow(table.rows.length + 2).values = [table.description];
  sheet.getRow(table.rows.length + 2).font = { size: 9, italic: true, color: { argb: INK } };
}

/** Cover sheet: title, the filters the file was built with, and the headline figures. */
function writeCover(workbook: ExcelJS.Workbook, report: ExportReport) {
  const sheet = workbook.addWorksheet("Report Summary", { properties: { tabColor: { argb: CYAN } } });
  sheet.columns = [
    { width: 34 },
    { width: 52 },
  ];

  const title = sheet.getRow(1);
  title.values = [report.title, report.subtitle];
  title.font = { bold: true, size: 14, color: { argb: NAVY } };
  title.height = 24;

  const generated = sheet.getRow(2);
  generated.values = [report.company, ""];
  generated.font = { size: 10, color: { argb: INK } };

  const figures = [
    ...report.meta.map((line) => ({ ...line, group: "Report filters" })),
    ...report.summary.map((line) => ({ label: line.label, value: line.value, group: "Summary" })),
  ];

  let index = 4;
  let lastGroup = "";
  for (const line of figures) {
    if (line.group !== lastGroup) {
      const groupRow = sheet.getRow(index);
      groupRow.values = [line.group, ""];
      groupRow.font = { bold: true, color: { argb: CYAN } };
      index += 1;
      lastGroup = line.group;
    }
    const row = sheet.getRow(index);
    row.values = [line.label, line.value];
    row.getCell(1).font = { color: { argb: INK } };
    row.getCell(2).alignment = { wrapText: false };
    index += 1;
  }

  const note = sheet.getRow(index + 1);
  note.values = [
    "Every figure comes from the attendance sessions stored for this period.",
    "",
  ];
  note.font = { size: 9, italic: true, color: { argb: INK } };
}

/** Real .xlsx: a zip workbook built by ExcelJS, never a renamed CSV. */
export async function xlsxBuffer(report: ExportReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = report.company;
  workbook.created = report.generatedAt;
  workbook.title = report.title;

  writeCover(workbook, report);
  for (const table of report.tables) writeTable(workbook, table);

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
