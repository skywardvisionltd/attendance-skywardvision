import { NextResponse, connection } from "next/server";
import { employeePath } from "@/lib/public-url";
import { logInfo } from "@/server/log";
import {
  publicDownloadsBySlug,
  publicQrResponse,
  type PublicQrFormat,
} from "@/server/public-downloads";

/**
 * The attendance code beside a readable profile address, for a visitor who is not signed in. It
 * answers to the page's own rules — unpublished, revoked, gated or credential-less addresses are sent
 * back to the page that explains them — and it writes the image and nothing else: the token behind
 * the code never enters the URL, a header or the log line.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  await connection();

  const { slug } = await context.params;
  const url = new URL(request.url);
  const back = new URL(employeePath(slug), url);

  const resolved = await publicDownloadsBySlug(slug);
  if (resolved.kind === "moved") {
    return NextResponse.redirect(new URL(employeePath(resolved.toSlug), url), 307);
  }
  if (resolved.kind !== "ok") return NextResponse.redirect(back, 307);

  const format: PublicQrFormat = url.searchParams.get("format") === "svg" ? "svg" : "png";
  const response = await publicQrResponse(resolved.profile, resolved.credential, format);
  if (!response) return NextResponse.redirect(back, 307);

  // The visitor holds no admin account, so the process log is the only trace a file went out.
  logInfo("public.qr_downloaded", { employeeId: resolved.profile.employeeId, format, surface: "slug" });

  return response;
}
