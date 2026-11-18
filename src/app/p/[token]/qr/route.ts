import { NextResponse, connection } from "next/server";
import { profilePath } from "@/lib/public-url";
import { logInfo } from "@/server/log";
import {
  publicDownloadsByToken,
  publicQrResponse,
  type PublicQrFormat,
} from "@/server/public-downloads";

/**
 * The attendance code beside a private share address — the same file, the same rules and the same
 * payload as the readable address serves, because both are one page with two entrances. A link whose
 * password has not been passed is sent back to the dialog that asks for it.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  await connection();

  const { token } = await context.params;
  const url = new URL(request.url);
  const back = new URL(profilePath(token), url);

  const resolved = await publicDownloadsByToken(token);
  if (resolved.kind !== "ok") return NextResponse.redirect(back, 307);

  const format: PublicQrFormat = url.searchParams.get("format") === "svg" ? "svg" : "png";
  const response = await publicQrResponse(resolved.profile, resolved.credential, format);
  if (!response) return NextResponse.redirect(back, 307);

  logInfo("public.qr_downloaded", { employeeId: resolved.profile.employeeId, format, surface: "token" });

  return response;
}
