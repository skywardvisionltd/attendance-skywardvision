import Link from "next/link";
import { CalendarDays, Mail, Phone, UserRoundSearch } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDay } from "@/lib/time";
import { ProfileDownloads } from "@/components/public/profile-downloads";
import type { PublicCredentialState } from "@/server/public-downloads";
import type { PublicProfileView } from "@/server/public-profile";

/**
 * The whole approved profile, rendered the same way for a private share token and a readable
 * `/employee/<slug>` address. Only `PublicProfileView` fields exist here — there is no free-text
 * section and no contact detail the admin did not explicitly approve — plus the downloads section,
 * which is told the credential's state and never the token behind it.
 */
export function PublicProfileCard({
  profile,
  baseHref,
  credentialState,
  timeZone,
}: {
  profile: PublicProfileView;
  /** Same-origin prefix for the summary and download links: `/employee/<slug>` or `/p/<token>`. */
  baseHref: string;
  credentialState: PublicCredentialState;
  timeZone: string;
}) {
  const hasIdentity = Boolean(
    profile.displayName ||
      profile.designation ||
      profile.department ||
      profile.photograph ||
      profile.employeeCode,
  );
  const hasContact = Boolean(profile.email || profile.phone);
  const hasAnything = hasIdentity || hasContact || profile.attendanceApproved;

  return (
    <article className="flex flex-col gap-4 sm:gap-5">
      {hasAnything ? null : (
        <Card>
          <div className="flex items-start gap-3">
            <UserRoundSearch className="mt-0.5 size-5 shrink-0 text-ink-faint" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-navy">No public details approved</p>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                This address points at a profile, but every field on it is currently held back by
                the portal administrator.
              </p>
            </div>
          </div>
        </Card>
      )}

      {hasIdentity ? (
        <header className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-card">
          <div className="h-1.5 bg-cyan" />
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:gap-5 sm:p-6">
            <Avatar
              name={profile.displayName ?? "Employee"}
              photoUrl={profile.photograph}
              size="xl"
              tone="solid"
            />
            <div className="min-w-0 flex-1">
              {profile.displayName ? (
                <h1 className="text-balance text-xl font-semibold tracking-tight text-navy sm:text-2xl">
                  {profile.displayName}
                </h1>
              ) : null}
              {profile.employeeCode ? (
                <p className="numeric mt-1 text-sm font-medium text-cyan-deep">
                  {profile.employeeCode}
                </p>
              ) : null}
              {profile.designation || profile.department ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {profile.designation ? <Badge tone="cyan">{profile.designation}</Badge> : null}
                  {profile.department ? <Badge tone="navy">{profile.department}</Badge> : null}
                </div>
              ) : null}
            </div>
          </div>
        </header>
      ) : null}

      {hasContact ? (
        <Card>
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
            Contact
          </h2>
          <ul className="mt-3 flex flex-col divide-y divide-line-soft">
            {profile.email ? (
              <li className="flex min-w-0 items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <Mail className="size-4 shrink-0 text-cyan" aria-hidden />
                <a
                  className="min-w-0 truncate text-sm font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                  href={`mailto:${encodeURIComponent(profile.email)}`}
                >
                  {profile.email}
                </a>
              </li>
            ) : null}
            {profile.phone ? (
              <li className="flex min-w-0 items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <Phone className="size-4 shrink-0 text-cyan" aria-hidden />
                <a
                  className="numeric min-w-0 truncate text-sm font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                  href={`tel:${profile.phone.replace(/[^\d+]/g, "")}`}
                >
                  {profile.phone}
                </a>
              </li>
            ) : null}
          </ul>
        </Card>
      ) : null}

      {profile.attendanceApproved ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="flex min-w-0 items-start gap-3">
              <CalendarDays className="mt-0.5 size-5 shrink-0 text-cyan" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-navy">Attendance summary</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                  Totals for days present and hours worked. No clock-in times and no day-by-day log.
                </p>
              </div>
            </div>
            <ButtonLink href={`${baseHref}/attendance`} size="sm" className="shrink-0">
              Show attendance
            </ButtonLink>
          </div>
        </Card>
      ) : null}

      <ProfileDownloads baseHref={baseHref} profile={profile} state={credentialState} />

      <p className="px-1 text-xs text-ink-faint">
        Profile updated {formatDay(profile.updatedAt, timeZone)} · Information shared by the portal
        administrator.
      </p>

      <p className="px-1 text-xs leading-relaxed text-ink-faint">
        <Link className="font-medium text-ink-soft hover:text-navy" href="/">
          Employee directory
        </Link>
      </p>
    </article>
  );
}
