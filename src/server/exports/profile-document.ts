import "server-only";
import PDFDocument from "pdfkit";
import SVGtoPDF from "svg-to-pdfkit";
import { A4, PALETTE, logoSvg, pdfText as t } from "@/server/exports/brand";
import type { Photograph } from "@/server/exports/photo";
import { initialsOf } from "@/components/ui/avatar-frame";

const PAGE_WIDTH = A4.width;
const PAGE_HEIGHT = A4.height;
const MARGIN = { left: 46, right: 46, top: 46, bottom: 62 };
const CONTENT = PAGE_WIDTH - MARGIN.left - MARGIN.right;

export type ProfileField = { label: string; value: string };

export type ProfileDocument = {
  company: string;
  timezone: string;
  /** Decides the banner wording; the caller also picks which fields exist, so a private column has
   *  nowhere to leak through. */
  scope: "internal" | "public";
  title: string;
  subtitle: string;
  photograph: Photograph | null;
  name: string;
  fields: ProfileField[];
  biography: string | null;
  skills: string[];
  links: { label: string; url: string }[];
  summary: { caption: string; figures: ProfileField[] } | null;
  generatedOn: string;
  note: string;
};

type Ctx = { pdf: PDFKit.PDFDocument; y: number; page: ProfileDocument };

function ensureSpace(ctx: Ctx, needed: number) {
  if (ctx.y + needed > PAGE_HEIGHT - MARGIN.bottom) {
    ctx.pdf.addPage();
    ctx.y = MARGIN.top;
  }
}

function sectionLabel(ctx: Ctx, label: string) {
  ensureSpace(ctx, 22);
  ctx.pdf
    .font("Helvetica-Bold")
    .fontSize(8)
    .fillColor(PALETTE.cyan)
    .text(t(label.toUpperCase()), MARGIN.left, ctx.y + 6, { characterSpacing: 0.8 });
  ctx.y += 22;
}

function hairline(ctx: Ctx) {
  ctx.pdf
    .moveTo(MARGIN.left, ctx.y)
    .lineTo(PAGE_WIDTH - MARGIN.right, ctx.y)
    .lineWidth(0.5)
    .strokeColor(PALETTE.lineSoft)
    .stroke();
}

function header(ctx: Ctx) {
  const { pdf, page } = ctx;
  const top = MARGIN.top;
  const logo = logoSvg();

  if (logo) {
    SVGtoPDF(pdf, logo, MARGIN.left, top, { width: 132, height: 48 });
  } else {
    pdf.font("Helvetica-Bold").fontSize(13).fillColor(PALETTE.navy).text(t(page.company), MARGIN.left, top + 8);
  }

  const rightColumn = 200;
  const width = PAGE_WIDTH - MARGIN.right - rightColumn;

  pdf.font("Helvetica-Bold").fontSize(15).fillColor(PALETTE.navy).text(t(page.title), rightColumn, top, {
    width,
    align: "right",
  });
  pdf.font("Helvetica").fontSize(9).fillColor(PALETTE.ink).text(t(page.subtitle), rightColumn, top + 20, {
    width,
    align: "right",
  });
  pdf
    .font("Helvetica")
    .fontSize(8)
    .fillColor(PALETTE.inkSoft)
    .text(t(`Generated ${page.generatedOn}`), rightColumn, top + 34, { width, align: "right" });

  ctx.y = top + 56;
  pdf.moveTo(MARGIN.left, ctx.y).lineTo(PAGE_WIDTH - MARGIN.right, ctx.y).lineWidth(1).strokeColor(PALETTE.cyan).stroke();
  ctx.y += 16;
}

function scopeBanner(ctx: Ctx) {
  const { pdf, page } = ctx;
  const internal = page.scope === "internal";
  const label = internal ? "Internal record" : "Public record";
  const body = internal
    ? "Every field on this page comes from the employee record, including contact details that are never shared publicly."
    : "Only the fields the portal administrator approved for this profile appear here — the same content a visitor sees at the shared address.";

  ensureSpace(ctx, 46);
  pdf.roundedRect(MARGIN.left, ctx.y, CONTENT, 40, 6).fill(PALETTE.canvas);
  pdf.roundedRect(MARGIN.left, ctx.y, 3, 40, 1.5).fill(internal ? PALETTE.navy : PALETTE.cyanDeep);
  pdf
    .font("Helvetica-Bold")
    .fontSize(8)
    .fillColor(internal ? PALETTE.navy : PALETTE.cyanDeep)
    .text(t(label), MARGIN.left + 14, ctx.y + 9);
  pdf
    .font("Helvetica")
    .fontSize(8.2)
    .fillColor(PALETTE.inkSoft)
    .text(t(body), MARGIN.left + 14, ctx.y + 20, { width: CONTENT - 28 });
  ctx.y += 58;
}

function identity(ctx: Ctx) {
  const { pdf, page } = ctx;
  const plate = 92;
  ensureSpace(ctx, plate + 12);
  const top = ctx.y;

  pdf.roundedRect(MARGIN.left, top, plate, plate, 8).fill(PALETTE.cyanTint);
  if (page.photograph) {
    pdf.save();
    pdf.roundedRect(MARGIN.left, top, plate, plate, 8).clip();
    pdf.image(page.photograph.buffer, MARGIN.left, top, { fit: [plate, plate], align: "center", valign: "center" });
    pdf.restore();
  } else {
    pdf
      .font("Helvetica-Bold")
      .fontSize(30)
      .fillColor(PALETTE.cyanDeep)
      .text(t(initialsOf(page.name)), MARGIN.left, top + plate / 2 - 18, { width: plate, align: "center" });
  }
  pdf.roundedRect(MARGIN.left, top, plate, plate, 8).lineWidth(0.8).stroke(PALETTE.line);

  const textLeft = MARGIN.left + plate + 18;
  pdf
    .font("Helvetica-Bold")
    .fontSize(19)
    .fillColor(PALETTE.navy)
    .text(t(page.name), textLeft, top + 8, { width: PAGE_WIDTH - MARGIN.right - textLeft });

  ctx.y = top + plate + 16;
}

function fieldRows(ctx: Ctx, rows: ProfileField[]) {
  const { pdf } = ctx;
  const columns = 2;
  const columnWidth = CONTENT / columns;
  const labelWidth = 86;

  for (let index = 0; index < rows.length; index += columns) {
    ensureSpace(ctx, 24);
    for (let column = 0; column < columns; column += 1) {
      const row = rows[index + column];
      if (!row) continue;
      const x = MARGIN.left + column * (columnWidth + 10);

      pdf.font("Helvetica").fontSize(8).fillColor(PALETTE.inkFaint).text(t(row.label), x, ctx.y + 1, {
        width: labelWidth,
        lineBreak: false,
      });
      pdf
        .font("Helvetica-Bold")
        .fontSize(9)
        .fillColor(PALETTE.navy)
        .text(t(row.value), x + labelWidth + 8, ctx.y, {
          width: columnWidth - labelWidth - 18,
          align: "right",
          ellipsis: true,
          lineBreak: false,
        });
    }
    ctx.y += 21;
    hairline(ctx);
  }
  ctx.y += 12;
}

function paragraph(ctx: Ctx, body: string) {
  const { pdf } = ctx;
  pdf.font("Helvetica").fontSize(9.5).fillColor(PALETTE.ink);
  const height = pdf.heightOfString(t(body), { width: CONTENT, lineGap: 2.5 });
  ensureSpace(ctx, height + 4);
  pdf.text(t(body), MARGIN.left, ctx.y, { width: CONTENT, lineGap: 2.5 });
  ctx.y += height + 16;
}

function chipRows(ctx: Ctx, items: string[]) {
  const { pdf } = ctx;
  pdf.font("Helvetica-Bold").fontSize(8.5);

  const rows: { label: string; width: number }[][] = [];
  let row: { label: string; width: number }[] = [];
  let used = 0;

  for (const label of items) {
    const width = pdf.widthOfString(t(label)) + 16;
    if (used + width > CONTENT && row.length > 0) {
      rows.push(row);
      row = [];
      used = 0;
    }
    row.push({ label, width });
    used += width + 6;
  }
  if (row.length > 0) rows.push(row);

  for (const line of rows) {
    ensureSpace(ctx, 17);
    let x = MARGIN.left;
    for (const chip of line) {
      pdf.roundedRect(x, ctx.y, chip.width, 15, 7.5).fill(PALETTE.cyanTint);
      pdf
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(PALETTE.cyanDeep)
        .text(t(chip.label), x + 8, ctx.y + 4, { width: chip.width - 16, lineBreak: false });
      x += chip.width + 6;
    }
    ctx.y += 15 + 8;
  }
  ctx.y += 8;
}

function linkRows(ctx: Ctx, links: { label: string; url: string }[]) {
  const { pdf } = ctx;

  for (const link of links) {
    ensureSpace(ctx, 22);
    pdf
      .font("Helvetica-Bold")
      .fontSize(9)
      .fillColor(PALETTE.navy)
      .text(t(link.label), MARGIN.left, ctx.y, { width: 130, lineBreak: false, ellipsis: true });
    pdf
      .font("Helvetica")
      .fontSize(8.5)
      .fillColor(PALETTE.cyanDeep)
      .text(t(link.url), MARGIN.left + 140, ctx.y + 0.4, {
        width: CONTENT - 140,
        lineBreak: false,
        ellipsis: true,
        link: /^https?:\/\//i.test(link.url) ? link.url : undefined,
      });
    ctx.y += 19;
    hairline(ctx);
  }
  ctx.y += 12;
}

function summaryBlock(ctx: Ctx) {
  const { pdf, page } = ctx;
  const summary = page.summary;
  if (!summary || summary.figures.length === 0) return;

  sectionLabel(ctx, "Attendance summary");
  ensureSpace(ctx, 70);
  pdf
    .font("Helvetica-Oblique")
    .fontSize(8.5)
    .fillColor(PALETTE.inkSoft)
    .text(t(summary.caption), MARGIN.left, ctx.y, { width: CONTENT });
  ctx.y += 16;

  const gap = 8;
  const boxWidth = (CONTENT - (summary.figures.length - 1) * gap) / summary.figures.length;

  summary.figures.forEach((figure, index) => {
    const x = MARGIN.left + index * (boxWidth + gap);
    pdf.roundedRect(x, ctx.y, boxWidth, 50, 6).fill(PALETTE.canvas);
    pdf.rect(x, ctx.y, boxWidth, 2).fill(PALETTE.cyan);
    pdf
      .font("Helvetica-Bold")
      .fontSize(15)
      .fillColor(PALETTE.navy)
      .text(t(figure.value), x + 8, ctx.y + 14, { width: boxWidth - 16, lineBreak: false, ellipsis: true });
    pdf
      .font("Helvetica")
      .fontSize(7.2)
      .fillColor(PALETTE.inkSoft)
      .text(t(figure.label), x + 8, ctx.y + 34, { width: boxWidth - 16 });
  });
  ctx.y += 66;
}

function stampFooters(pdf: PDFKit.PDFDocument, page: ProfileDocument) {
  const range = pdf.bufferedPageRange();

  for (let index = range.start; index < range.start + range.count; index += 1) {
    pdf.switchToPage(index);
    const y = PAGE_HEIGHT - 44;

    pdf
      .moveTo(MARGIN.left, y - 10)
      .lineTo(PAGE_WIDTH - MARGIN.right, y - 10)
      .lineWidth(0.5)
      .strokeColor(PALETTE.line)
      .stroke();

    pdf.font("Helvetica").fontSize(7.5).fillColor(PALETTE.inkFaint).text(t(page.note), MARGIN.left, y, {
      width: CONTENT - 110,
    });
    pdf
      .font("Helvetica")
      .fontSize(7.5)
      .fillColor(PALETTE.inkFaint)
      .text(`Page ${index - range.start + 1} of ${range.count}`, PAGE_WIDTH - MARGIN.right - 110, y, {
        width: 110,
        align: "right",
      });
  }
}

/** An A4 employee profile document — internal record or the approved public view of the same person. */
export function profilePdf(page: ProfileDocument): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: "A4",
    margin: 0,
    bufferPages: true,
    info: {
      Title: page.title,
      Author: page.company,
      Creator: `${page.company} attendance portal`,
      Subject: page.subtitle,
    },
  });

  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));

  const ctx: Ctx = { pdf, y: 0, page };
  pdf.fillOpacity(1);

  header(ctx);
  scopeBanner(ctx);
  identity(ctx);

  if (page.fields.length) {
    sectionLabel(ctx, page.scope === "internal" ? "Record details" : "Shared details");
    fieldRows(ctx, page.fields);
  }

  if (page.biography) {
    sectionLabel(ctx, "About");
    paragraph(ctx, page.biography);
  }

  if (page.skills.length) {
    sectionLabel(ctx, "Skills");
    chipRows(ctx, page.skills);
  }

  if (page.links.length) {
    sectionLabel(ctx, "Links");
    linkRows(ctx, page.links);
  }

  summaryBlock(ctx);

  pdf
    .font("Helvetica")
    .fontSize(7.5)
    .fillColor(PALETTE.inkFaint)
    .text(
      t(`Timezone ${page.timezone.replace(/_/g, " ")} · figures and dates were read when this document was generated`),
      MARGIN.left,
      ctx.y,
      { width: CONTENT },
    );

  stampFooters(pdf, page);

  return new Promise((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
    pdf.end();
  });
}
