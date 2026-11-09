import { connection } from "next/server";
import { NextResponse } from "next/server";
import { employeePath } from "@/lib/public-url";
import { readParam, toRawParams } from "@/lib/search-params";
import { buildPublicSummaryDocument } from "@/server/exports/builders";
import { pdfResponse } from "@/server/exports/download";
import { profilePdf } from "@/server/exports/profile-document";
import { logInfo } from "@/server/log";
import { readPublicProfileBySlug } from "@/server/public-profile";
import { readPublicPeriod } from "@/server/validation";

/**
 * The download beside the slug attendance page. It answers to the same rules as the page: an
 * unpublished, protected or unapproved profile is sent back to the page that explains it, and
 * only aggregate figures are ever drawn. A locked profile is sent to the page as well — the gate
 * lives there, and nothing is drawn until the same password has been passed.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  await connection();

  const { slug } = await context.params;
  const url = new URL(request.url);
  const summaryPath = `${employeePath(slug)}/attendance`;
  const profilePath = employeePath(slug);

  const resolved = await readPublicProfileBySlug(slug);
  if (resolved.kind === "moved") {
    return NextResponse.redirect(new URL(`${employeePath(resolved.toSlug)}/attendance/export${url.search}`, url), 307);
  }
  if (resolved.kind !== "ok") {
    return NextResponse.redirect(new URL(profilePath, url), 307);
  }

  const profile = resolved.profile;
  if (!profile.attendanceApproved) {
    return NextResponse.redirect(new URL(summaryPath, url), 307);
  }

  const raw = toRawParams(url.searchParams);
  const period = readPublicPeriod(readParam(raw, "period"));

  const document = await buildPublicSummaryDocument(profile, period);
  if (!document) return NextResponse.redirect(new URL(summaryPath, url), 307);

  // Same reasoning as the token-backed download: the visitor holds no admin account, so the
  // process log is what carries this request.
  logInfo("public.slug_summary_downloaded", { employeeId: profile.employeeId, period });

  const name = (profile.displayName ?? "attendance").replace(/[^A-Za-z0-9._-]/g, "-");
  return pdfResponse(`skyward-${name}-attendance.pdf`, await profilePdf(document));
}
