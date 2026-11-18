import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { PublicProfileCard } from "@/components/public/public-profile-card";
import { ShareGateForm } from "@/components/public/share-gate-form";
import { employeePath } from "@/lib/public-url";
import { getSettings } from "@/server/queries";
import { publicDownloadState } from "@/server/public-downloads";
import { readPublicProfileBySlug } from "@/server/public-profile";

export const metadata: Metadata = {
  title: "Employee profile — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

/**
 * The readable address for one employee. It is not a secret and carries no token: only the fields the
 * administrator approved are projected, and a renamed employee's old address forwards to the current
 * one. Where the profile has a gate password this address asks for it — the same dialog, the same
 * password and the same unlock cookie as the private link, so neither address is a way around the
 * other. A profile with no password stays open here, exactly as it was.
 */
export default async function EmployeeProfilePage(props: {
  params: Promise<{ slug: string }>;
}) {
  // Decided by the address and the visitor's cookie, so nothing here belongs in a prerendered shell.
  await connection();

  const { slug } = await props.params;
  const resolved = await readPublicProfileBySlug(slug);

  if (resolved.kind === "moved") redirect(employeePath(resolved.toSlug));

  if (resolved.kind === "locked") {
    return (
      <PublicShell>
        <ShareGateForm
          heading="This profile is password protected"
          hint="Enter the password the portal administrator set for this profile. It opens this page and the summary beside it."
          reference={resolved.reference}
        />
      </PublicShell>
    );
  }

  if (resolved.kind === "unavailable") {
    return (
      <PublicShell>
        <ShareUnavailable detail="This employee profile is not published, has been removed, or is only reachable through a private link." />
      </PublicShell>
    );
  }

  const [settings, credentialState] = await Promise.all([
    getSettings(),
    publicDownloadState(resolved.profile.employeeId),
  ]);

  return (
    <PublicShell>
      <PublicProfileCard
        baseHref={employeePath(slug)}
        credentialState={credentialState}
        profile={resolved.profile}
        timeZone={settings.timezone}
      />
    </PublicShell>
  );
}
