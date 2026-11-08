import type { Metadata } from "next";
import { connection } from "next/server";
import { ArrowLeft, UserRoundX } from "lucide-react";
import { isShareToken } from "@/lib/share-secret";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { ShareGateForm } from "@/components/public/share-gate-form";
import { AttendanceSummaryView } from "@/components/public/attendance-summary-view";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { requestTime, companyDayOf } from "@/lib/time";
import { readParam, type RawParams } from "@/lib/search-params";
import { resolvePublicProfile } from "@/server/profiles";
import { readAttendanceSummary, readPublicProfile } from "@/server/public-profile";
import { shareReference } from "@/server/share-links";
import { getSettings } from "@/server/queries";
import { readPublicPeriod } from "@/server/validation";

export const metadata: Metadata = {
  title: "Attendance summary — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

export default async function PublicAttendancePage(props: {
  params: Promise<{ token: string }>;
  searchParams: Promise<RawParams>;
}) {
  // Decided by the address and the visitor's cookie, so nothing here belongs in a prerendered shell.
  await connection();

  const [{ token }, raw] = await Promise.all([props.params, props.searchParams]);

  // Same shape as the profile page: a closed link is explained in the body, not by an empty 404.
  const closed = (
    <PublicShell>
      <ShareUnavailable />
    </PublicShell>
  );

  if (!isShareToken(token)) return closed;

  const access = await resolvePublicProfile(token);

  if (access.kind === "unavailable") return closed;

  if (access.kind === "locked") {
    return (
      <PublicShell>
        <ShareGateForm
          heading="This profile is password protected"
          hint="Enter the password for this link. It opens the whole profile, including the summary."
          reference={shareReference("profile", access.tokenId)}
        />
      </PublicShell>
    );
  }

  const profile = await readPublicProfile(access.profileId);
  if (!profile) return closed;

  // Held back by the admin switch, or revoked while the page was open: nothing to summarise.
  if (!profile.attendanceApproved) {
    return (
      <PublicShell>
        <EmptyState
          action={
            <ButtonLink href={`/p/${token}`} variant="secondary">
              <ArrowLeft className="size-4" aria-hidden />
              Back to profile
            </ButtonLink>
          }
          body="Attendance is not published on this profile. The portal administrator decides whether these figures appear at all."
          icon={UserRoundX}
          title="Attendance summary is not shared"
        />
      </PublicShell>
    );
  }

  const period = readPublicPeriod(readParam(raw, "period"));
  const [settings, now] = await Promise.all([getSettings(), requestTime()]);
  const summary = await readAttendanceSummary(
    profile.employeeId,
    period,
    companyDayOf(settings.timezone, now),
  );

  return (
    <PublicShell>
      <AttendanceSummaryView
        baseHref={`/p/${token}`}
        period={period}
        profile={profile}
        summary={summary}
        timeZone={settings.timezone}
      />
    </PublicShell>
  );
}
