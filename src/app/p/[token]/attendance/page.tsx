import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { ArrowLeft, CalendarDays, Clock3, Download, TimerReset, UserRoundX } from "lucide-react";
import { isShareToken } from "@/lib/share-secret";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { ShareGateForm } from "@/components/public/share-gate-form";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat";
import { formatCalendarDate, formatDuration, requestTime, companyDayOf } from "@/lib/time";
import { readParam, type RawParams } from "@/lib/search-params";
import { resolvePublicProfile } from "@/server/profiles";
import { readAttendanceSummary, readPublicProfile } from "@/server/public-profile";
import { shareReference } from "@/server/share-links";
import { getSettings } from "@/server/queries";
import { PUBLIC_PERIODS, readPublicPeriod, type PublicPeriod } from "@/server/validation";

export const metadata: Metadata = {
  title: "Attendance summary — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

const PERIOD_ORDER: PublicPeriod[] = ["month", "quarter", "year", "all"];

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

  const caption =
    period === "all"
      ? "Everything recorded for this employee."
      : `${PUBLIC_PERIODS[period]} · ${formatCalendarDate(summary.fromDay)} to ${formatCalendarDate(summary.toDay)}`;

  return (
    <PublicShell>
      <div className="flex flex-col gap-4 sm:gap-5">
        <nav className="flex items-center gap-3">
          <Link
            className="inline-flex items-center gap-1.5 rounded px-1 py-1 text-sm font-medium text-ink-soft transition-colors hover:text-navy"
            href={`/p/${token}`}
          >
            <ArrowLeft className="size-4" aria-hidden />
            {profile.displayName ?? "Profile"}
          </Link>
        </nav>

        <header className="flex flex-col gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
            Attendance summary
          </h1>
          <p className="text-sm leading-relaxed text-ink-soft">{caption}</p>
        </header>

        <div className="no-print flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="Choose a period"
          >
            {PERIOD_ORDER.map((key) => {
              const active = key === period;
              return (
                <Link
                  key={key}
                  aria-current={active ? "page" : undefined}
                  className={
                    active
                      ? "inline-flex h-9 items-center rounded-[8px] bg-navy px-3.5 text-[13px] font-semibold text-surface"
                      : "inline-flex h-9 items-center rounded-[8px] bg-surface px-3.5 text-[13px] font-semibold text-ink ring-1 ring-line transition-colors hover:text-navy hover:ring-navy/25"
                  }
                  href={key === "month" ? `/p/${token}/attendance` : `/p/${token}/attendance?period=${key}`}
                >
                  {PUBLIC_PERIODS[key]}
                </Link>
              );
            })}
          </div>

          <ButtonLink
            href={`/p/${token}/attendance/export?period=${period}`}
            size="sm"
            variant="secondary"
            className="shrink-0"
          >
            <Download className="size-4" aria-hidden />
            Download PDF
          </ButtonLink>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            icon={CalendarDays}
            label="Days present"
            tone="cyan"
            value={summary.presentDays}
            hint={`${summary.completedDays} completed ${summary.completedDays === 1 ? "day" : "days"}, ${summary.openDays} still open`}
          />
          <StatCard
            icon={TimerReset}
            label="Late arrivals"
            value={summary.lateDays}
            hint="Days checked in after the shift start"
          />
          <StatCard
            icon={Clock3}
            label="Hours worked"
            tone="navy"
            value={formatDuration(summary.workedMinutes)}
            hint={`Across ${summary.measuredDays} ${summary.measuredDays === 1 ? "day" : "days"} with a check-out`}
          />
          <StatCard
            icon={Clock3}
            label="Average day"
            value={formatDuration(summary.averageWorkedMinutes)}
            hint="Across days with a recorded check-out"
          />
        </div>

        {summary.presentDays === 0 ? (
          <Card>
            <CardHeader
              description="The window above holds no attendance sessions for this employee."
              title="Nothing recorded yet"
            />
            <p className="text-sm leading-relaxed text-ink-soft">
              Try a wider period, or check back once shifts have been scanned.
            </p>
          </Card>
        ) : null}

        <p className="px-1 text-xs leading-relaxed text-ink-faint">
          Figures come from the company attendance record for {settings.timezone.replace("_", " ")}{" "}
          and count whole days only — this page never shows when someone arrived or left.
        </p>
      </div>
    </PublicShell>
  );
}
