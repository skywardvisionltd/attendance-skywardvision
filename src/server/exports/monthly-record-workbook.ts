import "server-only";
import ExcelJS from "exceljs";
import { logoPng } from "@/server/exports/brand";
import type {
  MonthlyRecordDirection,
  MonthlyRecordMatrix,
} from "@/lib/monthly-attendance-record";

/*
 * Colours and metrics lifted straight out of the owner's `docs/reference/Monthly_Attendance_Records_Template.xlsx`
 * — the blue is the workbook's own `FF007FDE`, not the portal's cyan, because this file is the
 * paper register the company already keeps and it has to look like it. Row heights, column widths
 * and the merged name cell are the template's too.
 */
const BLUE = "FF007FDE";
const TITLE_BAND = "FF262626";
const WHITE = "FFFFFFFF";
const BLACK = "FF000000";

const FONT = "Poppins";

const SPACER_WIDTH = 3.28515625;
const SERIAL_WIDTH = 6.5703125;
const NAME_WIDTH = 12.7109375;
const NAME_TAIL_WIDTH = 11.7109375;
const DAY_WIDTH = 7.5703125;
const WEEK_START_WIDTH = 8.5703125;

const ROW_HEIGHTS = { logo: 16.5, band: 22.5, bandTail: 21.75, title: 30, days: 18.75, weekdays: 18 };
const EMPLOYEE_ROW_HEIGHT = 20.25;

const TITLE = "DAILY EMPLOYEES ATTENDANCE RECORD";

const thinBlack = {
  top: { style: "thin", color: { argb: BLACK } },
  right: { style: "thin", color: { argb: BLACK } },
  bottom: { style: "thin", color: { argb: BLACK } },
  left: { style: "thin", color: { argb: BLACK } },
} as const;

const thinWhite = {
  top: { style: "thin", color: { argb: WHITE } },
  right: { style: "thin", color: { argb: WHITE } },
  bottom: { style: "thin", color: { argb: WHITE } },
  left: { style: "thin", color: { argb: WHITE } },
} as const;

const mediumBlack = {
  top: { style: "medium", color: { argb: BLACK } },
  right: { style: "medium", color: { argb: BLACK } },
  bottom: { style: "medium", color: { argb: BLACK } },
  left: { style: "medium", color: { argb: BLACK } },
} as const;

function colLetter(index: number): string {
  let letter = "";
  let rest = index;
  while (rest > 0) {
    const remainder = (rest - 1) % 26;
    letter = String.fromCharCode(65 + remainder) + letter;
    rest = Math.floor((rest - 1) / 26);
  }
  return letter;
}

function paint(
  sheet: ExcelJS.Worksheet,
  fromRow: number,
  toRow: number,
  fromCol: number,
  toCol: number,
  apply: (cell: ExcelJS.Cell) => void,
) {
  for (let row = fromRow; row <= toRow; row += 1) {
    for (let col = fromCol; col <= toCol; col += 1) apply(sheet.getRow(row).getCell(col));
  }
}

/**
 * One worksheet — `IN` or `OUT` — laid out cell for cell the way the template is: a blank band for
 * the lockup, a dark title bar, then the bright blue header block with S.No, the merged employee
 * name, and one column per real calendar date in the month.
 */
function writeSheet(
  workbook: ExcelJS.Workbook,
  args: {
    sheetName: string;
    direction: MonthlyRecordDirection;
    matrix: MonthlyRecordMatrix;
    company: string;
  },
) {
  const { sheetName, direction, matrix, company } = args;
  const { days, rows } = matrix;

  const lastCol = 4 + days.length;
  const lastRow = 6 + rows.length;
  const lastLetter = colLetter(lastCol);

  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ showGridLines: false, state: "frozen", xSplit: 4, ySplit: 6 }],
    pageSetup: {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });

  sheet.getColumn(1).width = SPACER_WIDTH;
  sheet.getColumn(2).width = SERIAL_WIDTH;
  sheet.getColumn(3).width = NAME_WIDTH;
  sheet.getColumn(4).width = NAME_TAIL_WIDTH;
  days.forEach((_, index) => {
    sheet.getColumn(5 + index).width = index % 7 === 0 ? WEEK_START_WIDTH : DAY_WIDTH;
  });

  sheet.getRow(1).height = ROW_HEIGHTS.logo;
  sheet.getRow(2).height = ROW_HEIGHTS.band;
  sheet.getRow(3).height = ROW_HEIGHTS.bandTail;
  sheet.getRow(4).height = ROW_HEIGHTS.title;
  sheet.getRow(5).height = ROW_HEIGHTS.days;
  sheet.getRow(6).height = ROW_HEIGHTS.weekdays;

  // The whole block is painted before anything is merged, so a merged range keeps its borders.
  paint(sheet, 5, 6, 2, lastCol, (cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
    cell.font = { name: FONT, size: 10, bold: true, color: { argb: WHITE } };
    cell.border = thinWhite;
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });

  paint(sheet, 7, lastRow, 2, 4, (cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
    cell.font = { name: FONT, size: 10, color: { argb: WHITE } };
    cell.border = thinWhite;
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });

  paint(sheet, 7, lastRow, 5, lastCol, (cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: WHITE } };
    cell.font = { name: FONT, size: 9, color: { argb: BLACK } };
    cell.border = thinBlack;
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });

  paint(sheet, 4, 4, 2, lastCol, (cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TITLE_BAND } };
    cell.border = mediumBlack;
  });

  sheet.getRow(4).getCell(2).value = TITLE;
  sheet.getRow(4).getCell(2).font = { name: FONT, size: 18, bold: true, color: { argb: WHITE } };
  sheet.mergeCells(`B4:${lastLetter}4`);

  const logo = logoPng();
  if (logo) {
    // Base64 rather than the raw Buffer: ExcelJS declares its own Node buffer type, and the two
    // disagree at compile time for the same value.
    const imageId = workbook.addImage({ base64: logo.toString("base64"), extension: "png" });
    sheet.addImage(imageId, "P1:T4");
  }

  sheet.getRow(5).getCell(2).value = "S.No";
  sheet.mergeCells("B5:B6");

  sheet.getRow(5).getCell(3).value = matrix.monthLabel.toUpperCase();
  sheet.getRow(5).getCell(4).value = matrix.year;

  sheet.getRow(6).getCell(3).value = "EMPLOYEE NAME";
  sheet.getRow(6).getCell(3).alignment = { horizontal: "left", vertical: "middle" };
  sheet.mergeCells("C6:D6");

  days.forEach((day, index) => {
    const column = 5 + index;
    const dayCell = sheet.getRow(5).getCell(column);
    dayCell.value = day.dayNumber;
    dayCell.numFmt = "0";

    const weekdayCell = sheet.getRow(6).getCell(column);
    weekdayCell.value = day.weekday;
    weekdayCell.font = { name: FONT, size: 9, bold: true, color: { argb: WHITE } };
  });

  rows.forEach((row, rowIndex) => {
    const sheetRow = 7 + rowIndex;
    sheet.getRow(sheetRow).height = EMPLOYEE_ROW_HEIGHT;

    sheet.getRow(sheetRow).getCell(2).value = row.serialNumber;

    const nameCell = sheet.getRow(sheetRow).getCell(3);
    nameCell.value = row.employee.name;
    nameCell.alignment = { horizontal: "left", vertical: "middle" };
    sheet.mergeCells(`C${sheetRow}:D${sheetRow}`);

    row.cells.forEach((cell, dayIndex) => {
      const entry = direction === "IN" ? cell.inEntry : cell.outEntry;
      const target = sheet.getRow(sheetRow).getCell(5 + dayIndex);
      // A day with nothing recorded stays empty, exactly as the paper register does. No dash, no
      // "A", no invented status — the absence of a punch is not a finding about the person.
      if (entry) target.value = entry.time;
    });
  });

  // The template rules the block it prints with a medium edge on both sides.
  for (let r = 4; r <= lastRow; r += 1) {
    const left = sheet.getRow(r).getCell(2);
    left.border = { ...left.border, left: { style: "medium", color: { argb: BLACK } } };
    const right = sheet.getRow(r).getCell(lastCol);
    right.border = { ...right.border, right: { style: "medium", color: { argb: BLACK } } };
  }

  sheet.headerFooter = {
    ...sheet.headerFooter,
    oddFooter: `&8&L${company}&R${matrix.monthLabel} ${matrix.year}`,
  };
}

/**
 * The monthly record as the owner files it: two worksheets, `IN` and `OUT`, one grid each.
 * Times arrive already rendered by the portal's own clock formatter, so a cell in the workbook
 * says exactly what the same cell says on screen.
 */
export async function monthlyRecordXlsx(args: {
  matrix: MonthlyRecordMatrix;
  company: string;
  generatedAt: Date;
}): Promise<Buffer> {
  const { matrix, company, generatedAt } = args;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = company;
  workbook.created = generatedAt;
  workbook.title = `Daily Employees Attendance Record ${matrix.monthLabel} ${matrix.year}`;

  writeSheet(workbook, { sheetName: "IN", direction: "IN", matrix, company });
  writeSheet(workbook, { sheetName: "OUT", direction: "OUT", matrix, company });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
