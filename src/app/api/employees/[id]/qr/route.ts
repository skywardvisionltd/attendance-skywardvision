import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { isUuid } from "@/lib/search-params";
import { qrPng, qrSvg } from "@/lib/qr-art";
import { getEmployee } from "@/server/queries";
import { peekProfileAdminView } from "@/server/profiles";
import { getQrCredentialView } from "@/server/qr";

type Format = "png" | "svg";
type Kind = "credential" | "profile";

/**
 * Draws an employee's QR codes. The secret stays on the server: the browser receives only the
 * rendered image, so a credential token or a share address never appears in the DOM, in a script
 * payload or in a log line.
 */
export async function GET(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  await requireAdmin();

  const { id } = await props.params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Unknown employee." }, { status: 404 });
  }

  const url = new URL(request.url);
  const format: Format = url.searchParams.get("format") === "svg" ? "svg" : "png";
  const kind: Kind = url.searchParams.get("kind") === "profile" ? "profile" : "credential";

  const employee = await getEmployee(id);
  if (!employee) {
    return NextResponse.json({ error: "Unknown employee." }, { status: 404 });
  }

  const payload = kind === "credential"
    ? (await getQrCredentialView(employee.id)).payload
    : await cardProfileUrl(employee.id);

  if (!payload) {
    return NextResponse.json(
      {
        error:
          kind === "credential"
            ? "This employee has no active QR credential."
            : "No public profile address is switched onto this card.",
      },
      { status: 409 },
    );
  }

  const slug = employee.employeeCode.replace(/[^A-Za-z0-9._-]/g, "-") || "employee";
  const filename = `skyward-${slug}-${kind}-qr.${format}`;

  // Revocation has to take effect immediately, so nothing about this response may be cached.
  const headers = {
    "Content-Disposition": `inline; filename="${filename}"`,
    "Cache-Control": "no-store",
  } as const;

  if (format === "svg") {
    return new Response(await qrSvg(payload), {
      headers: { ...headers, "Content-Type": "image/svg+xml; charset=utf-8" },
    });
  }

  return new Response(new Uint8Array(await qrPng(payload)), {
    headers: { ...headers, "Content-Type": "image/png" },
  });
}

/**
 * The address the card prints, and only when the admin put it there: switched onto the card,
 * published, and a live link still on file. `null` otherwise, which keeps a revoked or unpublished
 * profile from being redrawn onto a card that is still in someone's pocket.
 */
async function cardProfileUrl(employeeId: string): Promise<string | null> {
  const profile = await peekProfileAdminView(employeeId);
  if (!profile?.cardProfileQr) return null;
  if (profile.status !== "published" || profile.link.state !== "live") return null;

  return profile.link.url;
}
