import type { Metadata } from "next";
import { connection } from "next/server";
import { isShareToken } from "@/lib/share-secret";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { ShareGateForm } from "@/components/public/share-gate-form";
import { PublicProfileCard } from "@/components/public/public-profile-card";
import { resolvePublicProfile } from "@/server/profiles";
import { publicDownloadState } from "@/server/public-downloads";
import { readPublicProfile } from "@/server/public-profile";
import { shareReference } from "@/server/share-links";
import { getSettings } from "@/server/queries";

export const metadata: Metadata = {
  title: "Employee profile — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

export default async function PublicProfilePage(props: { params: Promise<{ token: string }> }) {
  // A share page is decided entirely by the address and the cookie that comes with it, so it must
  // never be baked into a prerendered shell: this asks for the live request first.
  await connection();

  const { token } = await props.params;

  // A closed link is answered in the page itself rather than through `notFound()`: under Cache
  // Components a not-found render arrives as an empty shell with the sentence only in the streamed
  // payload, and a visitor without JavaScript would see a blank screen. One sentence, one shape,
  // whether the token was never issued, revoked, or the profile unpublished.
  const closed = (
    <PublicShell>
      <ShareUnavailable />
    </PublicShell>
  );

  // Never shaped like a token we issued: no query, no answer.
  if (!isShareToken(token)) return closed;

  const access = await resolvePublicProfile(token);

  if (access.kind === "unavailable") return closed;

  if (access.kind === "locked") {
    return (
      <PublicShell>
        <ShareGateForm
          heading="This profile is password protected"
          hint="Enter the password the person who shared this link gave you."
          reference={shareReference("profile", access.tokenId)}
        />
      </PublicShell>
    );
  }

  const profile = await readPublicProfile(access.profileId);
  if (!profile) return closed;

  const [settings, credentialState] = await Promise.all([
    getSettings(),
    publicDownloadState(profile.employeeId),
  ]);

  return (
    <PublicShell>
      <PublicProfileCard
        baseHref={`/p/${token}`}
        credentialState={credentialState}
        profile={profile}
        timeZone={settings.timezone}
      />
    </PublicShell>
  );
}
