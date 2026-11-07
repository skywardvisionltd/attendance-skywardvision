import { connection } from "next/server";
import { NextResponse } from "next/server";
import { isShareToken } from "@/lib/share-secret";
import { readParam, toRawParams } from "@/lib/search-params";
import { resolvePublicProfile } from "@/server/profiles";
import { readPublicProfile } from "@/server/public-profile";
import { readPublicPeriod } from "@/server/validation";
import { buildPublicSummaryDocument } from "@/server/exports/builders";
import { pdfResponse } from "@/server/exports/download";
import { logInfo } from "@/server/log";
import { profilePdf } from "@/server/exports/profile-document";

/**
 * The visitor's download button on the attendance summary. It answers to exactly the same rules as
 * the page it belongs to: a locked or closed link is sent back to the page that explains it, and
 * only an approved summary is ever drawn on paper — the figures, never a day-by-day log.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  await connection();

  const { token } = await context.params;
  const url = new URL(request.url);
  const summaryPath = url.pathname.replace(/\/export$/, "");
  const profilePath = summaryPath.replace(/\/attendance$/, "");

  if (!isShareToken(token)) return NextResponse.redirect(new URL(profilePath, url), 307);

  const access = await resolvePublicProfile(token);
  if (access.kind === "unavailable") return NextResponse.redirect(new URL(profilePath, url), 307);
  if (access.kind === "locked") return NextResponse.redirect(new URL(summaryPath, url), 307);

  const profile = await readPublicProfile(access.profileId);
  if (!profile) return NextResponse.redirect(new URL(profilePath, url), 307);

  if (!profile.attendanceApproved) {
    return NextResponse.redirect(new URL(summaryPath, url), 307);
  }

  const raw = toRawParams(url.searchParams);
  const period = readPublicPeriod(readParam(raw, "period"));

  const document = await buildPublicSummaryDocument(profile, period);
  if (!document) return NextResponse.redirect(new URL(summaryPath, url), 307);

  // Deliberately not an audit entry: whoever holds the link could otherwise write a history row on
  // every request. The process log carries it, and the admin's own downloads are audited.
  logInfo("public.summary_downloaded", { profileId: access.profileId, period });

  const slug = (profile.displayName ?? "attendance").replace(/[^A-Za-z0-9._-]/g, "-");
  return pdfResponse(`skyward-${slug}-attendance.pdf`, await profilePdf(document));
}
