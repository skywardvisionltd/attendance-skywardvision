import { requireAdmin } from "@/lib/auth";
import { isUuid, readParam, toRawParams } from "@/lib/search-params";
import { getEmployee } from "@/server/queries";
import { peekProfileAdminView } from "@/server/profiles";
import { readPublicProfile } from "@/server/public-profile";
import { buildProfileDocument, buildPublicProfileDocument } from "@/server/exports/builders";
import { pdfResponse, recordExport } from "@/server/exports/download";
import type { ProfileDocument } from "@/server/exports/profile-document";
import { profilePdf } from "@/server/exports/profile-document";

/**
 * Two documents about one person, and the choice is made here rather than inside the renderer:
 * `internal` prints the record as it stands, `public` prints only what the visibility switches
 * approve — the same projection the shared page is built from.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const admin = await requireAdmin();

  if (!isUuid(id)) return new Response(null, { status: 404 });

  const raw = toRawParams(new URL(request.url).searchParams);
  const scope = readParam(raw, "scope") || "internal";
  if (scope !== "internal" && scope !== "public") return new Response(null, { status: 400 });

  const employee = await getEmployee(id);
  if (!employee) return new Response(null, { status: 404 });

  const document =
    scope === "internal"
      ? await buildProfileDocument(employee.id)
      : await publicDocument(employee.id);

  // A public document only exists while the profile is published; the button is hidden until then.
  if (!document) return new Response(null, { status: scope === "internal" ? 404 : 409 });

  await recordExport({
    adminId: admin.id,
    adminName: admin.fullName,
    kind: "employee_profile",
    format: "pdf",
    entityId: employee.id,
    summary: `the ${scope === "internal" ? "internal record" : "public profile"} of ${employee.fullName}`,
    details: { scope },
  });

  const slug = employee.employeeCode.replace(/[^A-Za-z0-9._-]/g, "-") || "employee";
  return pdfResponse(`skyward-${slug}-${scope}-profile.pdf`, await profilePdf(document));
}

async function publicDocument(employeeId: string): Promise<ProfileDocument | null> {
  const profile = await peekProfileAdminView(employeeId);
  if (!profile || profile.status !== "published") return null;

  const view = await readPublicProfile(profile.profileId);
  return view ? buildPublicProfileDocument(view) : null;
}
