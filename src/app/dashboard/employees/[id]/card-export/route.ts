import { requireAdmin } from "@/lib/auth";
import { isUuid } from "@/lib/search-params";
import { buildCardDocument } from "@/server/exports/builders";
import { cardPdf } from "@/server/exports/card";
import { pdfResponse, recordExport } from "@/server/exports/download";

/**
 * The printable ID card as a CR80 PDF. It runs through a handler rather than the page so the file
 * carries the same credential the scanner would accept, and the admin session is re-checked before
 * anything leaves the server.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const admin = await requireAdmin();

  if (!isUuid(id)) return new Response(null, { status: 404 });

  const card = await buildCardDocument(id);
  if (!card) return new Response(null, { status: 404 });

  // A printed card is a live attendance credential in the physical world, so its leaving the
  // server is a history entry in its own right.
  await recordExport({
    adminId: admin.id,
    adminName: admin.fullName,
    kind: "qr_card",
    format: "pdf",
    entityId: id,
    summary: `the printable QR card of ${card.employeeName}`,
  });

  const slug = card.employeeCode.replace(/[^A-Za-z0-9._-]/g, "-") || "employee";
  return pdfResponse(`skyward-${slug}-card.pdf`, await cardPdf(card));
}
