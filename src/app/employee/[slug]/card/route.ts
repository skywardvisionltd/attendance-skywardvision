import { NextResponse, connection } from "next/server";
import { employeePath } from "@/lib/public-url";
import { logInfo } from "@/server/log";
import {
  publicCardResponse,
  publicDownloadsBySlug,
} from "@/server/public-downloads";

/**
 * The printable ID card at the readable address. Same CR80 sheet the admin prints, drawn only from
 * the fields this profile is approved to show, and only while a credential is live: a card whose code
 * the scanner would refuse is never handed out.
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

  const response = await publicCardResponse(resolved.profile, resolved.credential);
  if (!response) return NextResponse.redirect(back, 307);

  logInfo("public.card_downloaded", { employeeId: resolved.profile.employeeId, surface: "slug" });

  return response;
}
