import "server-only";
import PDFDocument from "pdfkit";
import SVGtoPDF from "svg-to-pdfkit";
import { A4, PALETTE, logoSvg, pdfText as text } from "@/server/exports/brand";
import type { ExportReport, ExportTable } from "@/server/exports/report-tables";

const PAGE_WIDTH = A4.width;
const PAGE_HEIGHT = A4.height;
const MARGIN = { left: 40, right: 40, top: 40, bottom: 58 };
const CONTENT = PAGE_WIDTH - MARGIN.left - MARGIN.right;

const SURFACE = PALETTE.surface;
const NAVY = PALETTE.navy;
const CYAN = PALETTE.cyan;
const INK = PALETTE.ink;
const INK_SOFT = PALETTE.inkSoft;
const INK_FAINT = PALETTE.inkFaint;
const CANVAS = PALETTE.canvas;
const LINE = PALETTE.line;

const ROW_HEIGHT = 14;
const LINE_HEIGHT = 13;

type Context = { doc: PDFKit.PDFDocument; y: number; report: ExportReport };

function ensureSpace(ctx: Context, needed: number) {
  if (ctx.y + needed > PAGE_HEIGHT - MARGIN.bottom) {
    ctx.doc.addPage();
    ctx.y = MARGIN.top;
  }
}

function sectionLabel(ctx: Context, label: string) {
  ensureSpace(ctx, LINE_HEIGHT + 6);
  const { doc } = ctx;
  doc
    .font("Helvetica-Bold")
    .fontSize(8)
    .fillColor(CYAN)
    .text(text(label.toUpperCase()), MARGIN.left, ctx.y + 8, { characterSpacing: 0.8 });
  ctx.y += LINE_HEIGHT + 6;
}

function keyValues(ctx: Context, lines: { label: string; value: string }[], columns = 1) {
  const { doc } = ctx;
  const columnWidth = columns === 2 ? CONTENT / 2 - 8 : CONTENT;
  const labelWidth = columns === 2 ? 100 : 150;

  for (let index = 0; index < lines.length; index += columns) {
    ensureSpace(ctx, LINE_HEIGHT);
    for (let column = 0; column < columns; column += 1) {
      const line = lines[index + column];
      if (!line) continue;
      const x = MARGIN.left + column * (columnWidth + 16);

      doc.font("Helvetica").fontSize(8.5).fillColor(INK_SOFT).text(text(line.label), x, ctx.y, {
        width: labelWidth,
      });
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(NAVY)
        .text(text(line.value), x + labelWidth + 4, ctx.y, {
          width: columnWidth - labelWidth - 4,
          align: "right",
          ellipsis: true,
          lineBreak: false,
        });
    }
    ctx.y += LINE_HEIGHT;
  }
}

function columnWidths(table: ExportTable): number[] {
  const total = table.columns.reduce((sum, column) => sum + column.width, 0);
  const scaled = table.columns.map((column) => (column.width / total) * CONTENT);
  const floor = Math.min(38, CONTENT / table.columns.length);

  return scaled.map((width) => Math.max(width, floor));
}

function drawTableHead(ctx: Context, table: ExportTable, widths: number[], fontSize: number) {
  const { doc } = ctx;
  ensureSpace(ctx, ROW_HEIGHT * 2);

  doc.rect(MARGIN.left, ctx.y, CONTENT, ROW_HEIGHT).fill(NAVY);
  let x = MARGIN.left;
  table.columns.forEach((column, index) => {
    doc
      .font("Helvetica-Bold")
      .fontSize(fontSize)
      .fillColor(SURFACE)
      .text(text(column.header), x + 4, ctx.y + 3.5, {
        width: widths[index]! - 8,
        align: column.numeric || column.align === "right" ? "right" : "left",
        ellipsis: true,
        lineBreak: false,
        baseline: "top",
      });
    x += widths[index]!;
  });
  ctx.y += ROW_HEIGHT;
}

function drawRows(ctx: Context, table: ExportTable, widths: number[], fontSize: number) {
  const { doc } = ctx;

  table.rows.forEach((row, rowIndex) => {
    if (ctx.y + ROW_HEIGHT > PAGE_HEIGHT - MARGIN.bottom) {
      doc.addPage();
      ctx.y = MARGIN.top;
      drawTableHead(ctx, table, widths, fontSize);
    }

    if (rowIndex % 2 === 1) doc.rect(MARGIN.left, ctx.y, CONTENT, ROW_HEIGHT).fill(CANVAS);

    let x = MARGIN.left;
    row.forEach((value, index) => {
      const column = table.columns[index];
      const cell = value === null || value === "" ? "—" : String(value);
      doc
        .font("Helvetica")
        .fontSize(fontSize)
        .fillColor(INK)
        .text(text(cell), x + 4, ctx.y + 3.5, {
          width: widths[index]! - 8,
          align: column?.numeric || column?.align === "right" ? "right" : "left",
          ellipsis: true,
          lineBreak: false,
          baseline: "top",
        });
      x += widths[index]!;
    });

    doc
      .moveTo(MARGIN.left, ctx.y + ROW_HEIGHT)
      .lineTo(MARGIN.left + CONTENT, ctx.y + ROW_HEIGHT)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();

    ctx.y += ROW_HEIGHT;
  });

  if (table.rows.length === 0) {
    doc
      .font("Helvetica-Oblique")
      .fontSize(fontSize)
      .fillColor(INK_FAINT)
      .text("Nothing recorded inside this period.", MARGIN.left + 4, ctx.y + 3.5, {
        width: CONTENT - 8,
      });
    ctx.y += ROW_HEIGHT;
  }
}

function tableBlock(ctx: Context, table: ExportTable) {
  const { doc } = ctx;
  const fontSize = table.columns.length > 7 ? 7 : 8;
  const widths = columnWidths(table);

  ensureSpace(ctx, ROW_HEIGHT * 4);
  doc
    .font("Helvetica-Bold")
    .fontSize(11)
    .fillColor(NAVY)
    .text(text(table.name), MARGIN.left, ctx.y);
  ctx.y += 14;
  doc
    .font("Helvetica-Oblique")
    .fontSize(8)
    .fillColor(INK_SOFT)
    .text(text(table.description), MARGIN.left, ctx.y, { width: CONTENT });
  ctx.y += 12;

  drawTableHead(ctx, table, widths, fontSize);
  drawRows(ctx, table, widths, fontSize);
  ctx.y += 16;
}

function header(ctx: Context) {
  const { doc, report } = ctx;
  const logo = logoSvg();
  const top = MARGIN.top;

  if (logo) {
    SVGtoPDF(doc, logo, MARGIN.left, top, { width: 148, height: 53 });
  } else {
    doc.font("Helvetica-Bold").fontSize(14).fillColor(NAVY).text(text(report.company), MARGIN.left, top + 8);
  }

  const rightColumn = 210;
  doc
    .font("Helvetica-Bold")
    .fontSize(15)
    .fillColor(NAVY)
    .text(text(report.title), rightColumn, top + 2, { width: PAGE_WIDTH - MARGIN.right - rightColumn, align: "right" });
  doc
    .font("Helvetica")
    .fontSize(9)
    .fillColor(INK)
    .text(text(report.subtitle), rightColumn, top + 21, {
      width: PAGE_WIDTH - MARGIN.right - rightColumn,
      align: "right",
    });
  doc
    .font("Helvetica")
    .fontSize(8)
    .fillColor(INK_SOFT)
    .text(text(`${report.company} · ${report.timezone}`), rightColumn, top + 34, {
      width: PAGE_WIDTH - MARGIN.right - rightColumn,
      align: "right",
    });

  ctx.y = top + 60;
  doc
    .moveTo(MARGIN.left, ctx.y)
    .lineTo(PAGE_WIDTH - MARGIN.right, ctx.y)
    .lineWidth(1)
    .strokeColor(CYAN)
    .stroke();
  ctx.y += 14;
}

/** Page numbers are stamped once the whole document is buffered, so the total is real. */
function stampFooters(doc: PDFKit.PDFDocument, report: ExportReport) {
  const range = doc.bufferedPageRange();

  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    const y = PAGE_HEIGHT - 40;

    doc
      .moveTo(MARGIN.left, y - 8)
      .lineTo(PAGE_WIDTH - MARGIN.right, y - 8)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();

    doc
      .font("Helvetica")
      .fontSize(7.5)
      .fillColor(INK_FAINT)
      .text(text(`${report.company} · ${report.title}`), MARGIN.left, y, { width: CONTENT - 90 });

    doc
      .font("Helvetica")
      .fontSize(7.5)
      .fillColor(INK_FAINT)
      .text(`Page ${index - range.start + 1} of ${range.count}`, PAGE_WIDTH - MARGIN.right - 90, y, {
        width: 90,
        align: "right",
      });
  }
}

/** A real PDF (Helvetica text, vector logo, page-buffered footers) built for this report. */
export function pdfBuffer(report: ExportReport): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    margin: 0,
    bufferPages: true,
    info: {
      Title: report.title,
      Author: report.company,
      Creator: `${report.company} attendance portal`,
      Subject: report.subtitle,
    },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));

  const ctx: Context = { doc, y: 0, report };
  doc.fillOpacity(1);

  header(ctx);
  sectionLabel(ctx, "Report filters");
  keyValues(ctx, report.meta);
  ctx.y += 10;
  sectionLabel(ctx, "Summary");
  keyValues(ctx, report.summary, 2);
  ctx.y += 14;
  for (const table of report.tables) tableBlock(ctx, table);

  stampFooters(doc, report);

  return new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}
