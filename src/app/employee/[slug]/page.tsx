import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { PublicProfileCard } from "@/components/public/public-profile-card";
import { employeePath } from "@/lib/public-url";
import { getSettings } from "@/server/queries";
import { readPublicProfileBySlug } from "@/server/public-profile";

export const metadata: Metadata = {
  title: "Employee profile — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

/**
 * The readable address for one employee. It is not a secret and carries no token: only the fields
 * the administrator approved are projected, and a profile with a private-link password is not
 * served here at all. A renamed employee's old address forwards to the current one.
 */
export default async function EmployeeProfilePage(props: {
  params: Promise<{ slug: string }>;
}) {
  await connection();

  const { slug } = await props.params;
  const resolved = await readPublicProfileBySlug(slug);

  if (resolved.kind === "moved") redirect(employeePath(resolved.toSlug));
  if (resolved.kind === "unavailable") {
    return (
      <PublicShell>
        <ShareUnavailable detail="This employee profile is not published, has been removed, or is only reachable through a private link." />
      </PublicShell>
    );
  }

  const settings = await getSettings();

  return (
    <PublicShell>
      <PublicProfileCard
        baseHref={employeePath(slug)}
        profile={resolved.profile}
        timeZone={settings.timezone}
      />
    </PublicShell>
  );
}
