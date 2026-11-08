import "server-only";
import PDFDocument from "pdfkit";
import SVGtoPDF from "svg-to-pdfkit";
import { CARD, PALETTE, logoSvg, pdfText as t } from "@/server/exports/brand";
import type { Photograph } from "@/server/exports/photo";
import { initialsOf } from "@/components/ui/avatar-frame";

const W = CARD.width;
const H = CARD.height;
const PAD = 9;

/**
 * The printable ID card at ISO CR80 (54 × 85.6 mm) — the size a card printer expects, so the PDF
 * can go straight to a plastic run or print at 100% on paper and be cut to the trim.
 *
 * Nothing here is decorative. The credential code is what the scanner reads, the optional profile
 * code is what a visitor opens, and every other line is a field the person holding the card can
 * compare against the record.
 */
export type CardDocument = {
  company: string;
  employeeName: string;
  employeeCode: string;
  designation: string | null;
  department: string | null;
  /** Company-local `yyyy-mm-dd`, formatted by the caller. */
  hireDate: string | null;
  /** Formatted issue date of the QR credential, or null when none is live. */
  issuedOn: string | null;
  photograph: Photograph | null;
  /** PNG of the attendance credential. Null renders the honest "no credential" note instead. */
  attendanceQr: Buffer | null;
  /** PNG of the public profile address, only when the admin switched it onto the card. */
  profileQr: Buffer | null;
};

const BAND = 30;

function band(doc: PDFKit.PDFDocument, card: CardDocument) {
  doc.rect(0, 0, W, BAND).fill(PALETTE.navy);

  // The lockup is the card's one brand mark: centred and large enough to stay legible after
  // printing at 54 mm wide. The status is deliberately absent — it belongs in the admin record.
  const logoW = 48;
  const logoH = (logoW * 180) / 500;
  const logo = logoSvg("SKYWARD_LOGO_Dark_MODE");
  if (logo) {
    SVGtoPDF(doc, logo, (W - logoW) / 2, (BAND - logoH) / 2, { width: logoW, height: logoH });
  } else {
    doc
      .font("Helvetica-Bold")
      .fontSize(8)
      .fillColor(PALETTE.surface)
      .text(t(card.company), 0, (BAND - 8) / 2, { width: W, align: "center" });
  }
}

function portrait(doc: PDFKit.PDFDocument, card: CardDocument, top: number) {
  const size = 46;
  const x = (W - size) / 2;

  doc.roundedRect(x, top, size, size, 6).fill(PALETTE.cyanTint);
  if (card.photograph) {
    doc.save();
    doc.roundedRect(x, top, size, size, 6).clip();
    doc.image(card.photograph.buffer, x, top, { fit: [size, size], align: "center", valign: "center" });
    doc.restore();
  }

  if (!card.photograph) {
    doc
      .font("Helvetica-Bold")
      .fontSize(14)
      .fillColor(PALETTE.cyanDeep)
      .text(t(initialsOf(card.employeeName)), x, top + size / 2 - 8, { width: size, align: "center" });
  }

  doc.roundedRect(x, top, size, size, 6).lineWidth(0.7).stroke(PALETTE.line);
  return top + size + 7;
}

function identity(doc: PDFKit.PDFDocument, card: CardDocument, top: number) {
  const width = W - PAD * 2;
  const length = card.employeeName.length;

  // The name takes at most two lines at a size that still fits; pdfkit tracks `doc.y` after
  // text, so the code below lands wherever the longest name ends. `height` keeps a pathological
  // name from pushing the field rows into the code plate.
  doc
    .font("Helvetica-Bold")
    .fontSize(length > 48 ? 7.6 : length > 26 ? 8.6 : 9.6)
    .fillColor(PALETTE.navy)
    .text(t(card.employeeName), PAD, top, {
      width,
      align: "center",
      height: 23,
      ellipsis: true,
    });

  doc
    .font("Helvetica-Bold")
    .fontSize(6.2)
    .fillColor(PALETTE.cyanDeep)
    .text(t(card.employeeCode), PAD, doc.y + 2.5, {
      width,
      align: "center",
      characterSpacing: 0.9,
      lineBreak: false,
    });

  return doc.y + 6;
}

function fieldRows(doc: PDFKit.PDFDocument, rows: { label: string; value: string }[], top: number) {
  // Wide enough for the longest label ("DESIGNATION" at 4.4pt with letterspacing) so a word never
  // splits across the card.
  const labelWidth = 38;
  const valueWidth = W - PAD * 2 - labelWidth;
  let y = top;

  for (const row of rows) {
    doc
      .font("Helvetica")
      .fontSize(4.4)
      .fillColor(PALETTE.inkFaint)
      .text(t(row.label.toUpperCase()), PAD, y + 1.4, {
        width: labelWidth,
        characterSpacing: 0.4,
        lineBreak: false,
      });

    doc.font("Helvetica-Bold").fontSize(6);
    let value = t(row.value);
    if (doc.widthOfString(value) > valueWidth) {
      while (value.length > 1 && doc.widthOfString(`${value}…`) > valueWidth) {
        value = value.slice(0, -1);
      }
      value += "…";
    }
    // Right-aligned without a width option: PDFKit wraps whenever a width is present, and a
    // wrapped value would run into the next field's row.
    const valueX = PAD + labelWidth + valueWidth - doc.widthOfString(value);
    doc.fillColor(PALETTE.navy).text(value, valueX, y, { lineBreak: false });
    y += 10.5;
    doc
      .moveTo(PAD, y - 3.5)
      .lineTo(W - PAD, y - 3.5)
      .lineWidth(0.4)
      .strokeColor(PALETTE.lineSoft)
      .stroke();
  }

  return y;
}

function code(doc: PDFKit.PDFDocument, png: Buffer, x: number, y: number, size: number) {
  // The white plate behind the modules: a QR needs its own quiet zone to stay readable.
  doc.roundedRect(x, y, size, size, 3).fill(PALETTE.surface);
  doc.image(png, x + 2, y + 2, { fit: [size - 4, size - 4] });
  doc.roundedRect(x, y, size, size, 3).lineWidth(0.6).stroke(PALETTE.line);
}

function caption(doc: PDFKit.PDFDocument, text: string, x: number, y: number, width: number) {
  doc
    .font("Helvetica")
    .fontSize(4.4)
    .fillColor(PALETTE.inkSoft)
    .text(t(text), x, y, { width, align: "center", characterSpacing: 0.3, lineBreak: false });
}

function codes(doc: PDFKit.PDFDocument, card: CardDocument, top: number) {
  if (!card.attendanceQr && !card.profileQr) {
    const height = 40;
    doc.roundedRect(PAD, top, W - PAD * 2, height, 5).fill(PALETTE.canvas);
    doc
      .font("Helvetica")
      .fontSize(5.6)
      .fillColor(PALETTE.inkSoft)
      .text(
        t("No active QR credential. Generate one from the employee record before printing this card."),
        PAD + 6,
        top + 9,
        { width: W - PAD * 2 - 12, align: "center" },
      );
    return top + height + 6;
  }

  // Whatever vertical room the fields left, minus the caption line and the gap above the footer.
  // Sizes shrink instead of the plate creeping into the last field row.
  const room = H - 21 - 4 - top - 9;

  if (card.attendanceQr && card.profileQr) {
    const size = Math.min(42, Math.max(30, room));
    const gap = (W - PAD * 2 - size * 2) / 2;
    const left = PAD;
    const right = PAD + size + gap;

    code(doc, card.attendanceQr, left, top, size);
    code(doc, card.profileQr, right, top, size);
    caption(doc, "Attendance", left, top + size + 3.5, size);
    caption(doc, "My profile", right, top + size + 3.5, size);
    return top + size + 12;
  }

  const size = Math.min(50, Math.max(32, room));
  const x = (W - size) / 2;
  code(doc, (card.attendanceQr ?? card.profileQr)!, x, top, size);
  caption(
    doc,
    card.attendanceQr ? "Attendance check-in / check-out" : "Open this profile",
    PAD,
    top + size + 3.5,
    W - PAD * 2,
  );
  return top + size + 12;
}

function footer(doc: PDFKit.PDFDocument, card: CardDocument) {
  const top = H - 21;
  doc.rect(0, top, W, 21).fill(PALETTE.canvas);
  doc.moveTo(0, top).lineTo(W, top).lineWidth(0.5).strokeColor(PALETTE.line).stroke();

  doc
    .font("Helvetica-Bold")
    .fontSize(4.6)
    .fillColor(PALETTE.inkSoft)
    .text(t(card.company), PAD, top + 5.5, { width: W / 2, characterSpacing: 0.3, lineBreak: false, ellipsis: true });
  doc
    .font("Helvetica")
    .fontSize(4.6)
    .fillColor(PALETTE.inkFaint)
    .text(t(card.issuedOn ? `Issued ${card.issuedOn}` : "Not issued"), W / 2, top + 5.5, {
      width: W / 2 - PAD,
      align: "right",
      lineBreak: false,
      ellipsis: true,
    });

  caption(doc, "Skyward Vision attendance portal", PAD, top + 12, W - PAD * 2);
}

/** A real, correctly sized CR80 PDF: vector brand, raster QR, embedded photograph when reachable. */
export function cardPdf(card: CardDocument): Promise<Buffer> {
  const doc = new PDFDocument({
    size: [W, H],
    margin: 0,
    info: {
      Title: `${card.employeeName} — ${card.company} employee card`,
      Author: card.company,
      Creator: `${card.company} attendance portal`,
      Subject: `Employee ID card ${card.employeeCode}`,
    },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));

  doc.rect(0, 0, W, H).fill(PALETTE.surface);

  band(doc, card);
  let y = portrait(doc, card, BAND + 7);
  y = identity(doc, card, y);

  const rows = [
    { label: "Designation", value: card.designation ?? "—" },
    { label: "Department", value: card.department ?? "—" },
    { label: "Joined", value: card.hireDate ?? "—" },
  ];
  y = fieldRows(doc, rows, y + 2);

  // The code plate takes whatever room is left; a long name shrinks it rather than overlapping it.
  codes(doc, card, y + 3);
  footer(doc, card);

  return new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}
