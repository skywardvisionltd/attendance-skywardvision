import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft, UserRoundX } from "lucide-react";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { AttendanceSummaryView } from "@/components/public/attendance-summary-view";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { companyDayOf, requestTime } from "@/lib/time";
import { employeePath } from "@/lib/public-url";
import { readParam, type RawParams } from "@/lib/search-params";
import { getSettings } from "@/server/queries";
import { readAttendanceSummary, readPublicProfileBySlug } from "@/server/public-profile";
import { readPublicPeriod } from "@/server/validation";

export const metadata: Metadata = {
  title: "Attendance summary — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

/**
 * The same aggregate summary the private profile link offers, at the readable address. It is only
 * reachable while the profile is published, the attendance switch is on, and the page is not
 * password-protected.
 */
export default async function EmployeeAttendancePage(props: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawParams>;
}) {
  await connection();

  const [{ slug }, raw] = await Promise.all([props.params, props.searchParams]);
  const resolved = await readPublicProfileBySlug(slug);

  if (resolved.kind === "moved") redirect(`${employeePath(resolved.toSlug)}/attendance`);
  if (resolved.kind === "unavailable") {
    return (
      <PublicShell>
        <ShareUnavailable detail="This employee profile is not published, has been removed, or is only reachable through a private link." />
      </PublicShell>
    );
  }

  const profile = resolved.profile;

  if (!profile.attendanceApproved) {
    return (
      <PublicShell>
        <EmptyState
          action={
            <ButtonLink href={employeePath(slug)} variant="secondary">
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
        baseHref={employeePath(slug)}
        period={period}
        profile={profile}
        summary={summary}
        timeZone={settings.timezone}
      />
    </PublicShell>
  );
}
