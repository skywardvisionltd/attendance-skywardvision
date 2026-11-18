import { NextResponse, connection } from "next/server";
import { profilePath } from "@/lib/public-url";
import { logInfo } from "@/server/log";
import { publicCardResponse, publicDownloadsByToken } from "@/server/public-downloads";

/**
 * The printable ID card at the private share address, for the visitor holding that link. Resolved
 * from the token in the path alone: nothing here accepts an employee id, so the address is the
 * permission and a revoked link stops serving files on its next request.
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

  const response = await publicCardResponse(resolved.profile, resolved.credential);
  if (!response) return NextResponse.redirect(back, 307);

  logInfo("public.card_downloaded", { employeeId: resolved.profile.employeeId, surface: "token" });

  return response;
}
