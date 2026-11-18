import "server-only";
import { isShareToken } from "@/lib/share-secret";
import { qrPng, qrSvg } from "@/lib/qr-art";
import { formatDay } from "@/lib/time";
import { cardPdf, type CardDocument } from "@/server/exports/card";
import { pdfResponse } from "@/server/exports/download";
import { readPhotograph } from "@/server/exports/photo";
import { resolvePublicProfile } from "@/server/profiles";
import {
  readPublicProfile,
  readPublicProfileBySlug,
  type PublicProfileView,
} from "@/server/public-profile";
import { getQrCredentialView, type QrCredentialView } from "@/server/qr";
import { getSettings } from "@/server/queries";

/**
 * The QR code and the printed card, handed to whoever is standing on the profile page itself rather
 * than to a signed-in admin. Everything here resolves the person from the address the visitor
 * already holds — the readable slug or the share token — so an employee id is never an input and
 * these routes cannot be walked one record at a time.
 *
 * The attendance credential is a bearer code: this module draws it server-side into image bytes and
 * never puts the payload into HTML, a client prop, a redirect or a log line.
 */

export type PublicDownloadsResult =
  | { kind: "ok"; profile: PublicProfileView; credential: QrCredentialView }
  | { kind: "moved"; toSlug: string }
  | { kind: "locked" }
  | { kind: "unavailable" };

/** What the page is told about the credential: a state, never the payload behind it. */
export type PublicCredentialState = QrCredentialView["state"];

export async function publicDownloadState(employeeId: string): Promise<PublicCredentialState> {
  return (await getQrCredentialView(employeeId)).state;
}

/** The downloads beside `/employee/<slug>`, answered by the same gate as the page. */
export async function publicDownloadsBySlug(slug: string): Promise<PublicDownloadsResult> {
  const resolved = await readPublicProfileBySlug(slug);

  if (resolved.kind === "moved") return { kind: "moved", toSlug: resolved.toSlug };
  if (resolved.kind !== "ok") return { kind: resolved.kind };

  return {
    kind: "ok",
    profile: resolved.profile,
    credential: await getQrCredentialView(resolved.profile.employeeId),
  };
}

/** The same downloads beside `/p/<token>`, so both entrances offer one page's worth of files. */
export async function publicDownloadsByToken(token: string): Promise<PublicDownloadsResult> {
  if (!isShareToken(token)) return { kind: "unavailable" };

  const access = await resolvePublicProfile(token);
  if (access.kind === "locked") return { kind: "locked" };
  if (access.kind !== "ok") return { kind: "unavailable" };

  const profile = await readPublicProfile(access.profileId);
  if (!profile) return { kind: "unavailable" };

  return { kind: "ok", profile, credential: await getQrCredentialView(profile.employeeId) };
}

export type PublicQrFormat = "png" | "svg";

/**
 * The credential as a file. `null` when there is nothing live to draw, which the caller answers by
 * sending the visitor back to the page that says why.
 */
export async function publicQrResponse(
  profile: PublicProfileView,
  credential: QrCredentialView,
  format: PublicQrFormat,
): Promise<Response | null> {
  if (!credential.payload) return null;

  const filename = `skyward-${fileNameOf(profile)}-qr.${format}`;
  // Revocation has to take effect on the next request, so a rendered credential is never cacheable.
  const headers = {
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store",
  } as const;

  if (format === "svg") {
    return new Response(await qrSvg(credential.payload), {
      headers: { ...headers, "Content-Type": "image/svg+xml; charset=utf-8" },
    });
  }

  return new Response(new Uint8Array(await qrPng(credential.payload)), {
    headers: { ...headers, "Content-Type": "image/png" },
  });
}

/**
 * The CR80 card, drawn from the fields this profile is allowed to show. `hireDate` has no public
 * slot at all, so the Joined row prints its blank; the profile-address plate is left off because the
 * visitor is standing on that address already.
 */
export async function publicCardResponse(
  profile: PublicProfileView,
  credential: QrCredentialView,
): Promise<Response | null> {
  if (!credential.payload) return null;

  const [settings, photograph, attendanceQr] = await Promise.all([
    getSettings(),
    readPhotograph(profile.photograph),
    qrPng(credential.payload, 520),
  ]);

  const card: CardDocument = {
    company: settings.companyName,
    employeeName: profile.displayName ?? "Employee",
    employeeCode: profile.employeeCode ?? "—",
    designation: profile.designation,
    department: profile.department,
    hireDate: null,
    issuedOn: credential.issuedAt ? formatDay(credential.issuedAt, settings.timezone) : null,
    photograph,
    attendanceQr,
    profileQr: null,
  };

  return pdfResponse(`skyward-${fileNameOf(profile)}-card.pdf`, await cardPdf(card));
}

function fileNameOf(profile: PublicProfileView): string {
  return (profile.employeeCode ?? profile.displayName ?? "employee").replace(/[^A-Za-z0-9._-]/g, "-");
}
