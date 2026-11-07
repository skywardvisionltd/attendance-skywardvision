import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { CalendarDays, ExternalLink, Link2, Sparkles, UserRoundSearch } from "lucide-react";
import { isShareToken } from "@/lib/share-secret";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { ShareGateForm } from "@/components/public/share-gate-form";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { resolvePublicProfile } from "@/server/profiles";
import { readPublicProfile } from "@/server/public-profile";
import { shareReference } from "@/server/share-links";
import { getSettings } from "@/server/queries";
import { formatDay } from "@/lib/time";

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

  const [profile, settings] = await Promise.all([
    readPublicProfile(access.profileId),
    getSettings(),
  ]);
  if (!profile) return closed;

  const hasIdentity = Boolean(
    profile.displayName || profile.designation || profile.department || profile.photograph,
  );
  const hasAnything =
    hasIdentity ||
    Boolean(profile.biography) ||
    profile.skills.length > 0 ||
    profile.links.length > 0 ||
    profile.attendanceApproved;

  return (
    <PublicShell>
      <article className="flex flex-col gap-4 sm:gap-5">
        {hasAnything ? null : (
          <Card>
            <div className="flex items-start gap-3">
              <UserRoundSearch className="mt-0.5 size-5 shrink-0 text-ink-faint" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-navy">No public details approved</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                  This link points at a profile, but every field on it is currently held back by
                  the portal administrator.
                </p>
              </div>
            </div>
          </Card>
        )}

        {hasIdentity ? (
          <header className="flex flex-col gap-4 rounded-[12px] border border-line bg-surface p-5 shadow-card sm:flex-row sm:items-center sm:gap-5 sm:p-6">
            <Avatar
              name={profile.displayName ?? "Employee"}
              photoUrl={profile.photograph}
              size="xl"
              tone="solid"
            />
            <div className="min-w-0 flex-1">
              {profile.displayName ? (
                <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
                  {profile.displayName}
                </h1>
              ) : null}
              {profile.designation || profile.department ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {profile.designation ? <Badge tone="cyan">{profile.designation}</Badge> : null}
                  {profile.department ? <Badge tone="navy">{profile.department}</Badge> : null}
                </div>
              ) : null}
            </div>
          </header>
        ) : null}

        {profile.biography ? (
          <Card>
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
              About
            </h2>
            <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-ink">
              {profile.biography}
            </p>
          </Card>
        ) : null}

        {profile.skills.length ? (
          <Card>
            <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
              <Sparkles className="size-3.5 text-cyan" aria-hidden />
              Skills
            </h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {profile.skills.map((skill) => (
                <li key={skill}>
                  <Badge tone="neutral">{skill}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {profile.links.length ? (
          <Card>
            <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
              <Link2 className="size-3.5 text-cyan" aria-hidden />
              Links
            </h2>
            <ul className="mt-3 flex flex-col divide-y divide-line-soft">
              {profile.links.map((link) => (
                <li key={`${link.label}-${link.url}`} className="py-2 first:pt-0 last:pb-0">
                  <Link
                    className="inline-flex min-w-0 items-center gap-1.5 text-sm font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                    href={link.url}
                    rel="noreferrer noopener nofollow"
                    target="_blank"
                  >
                    <span className="truncate">{link.label}</span>
                    <ExternalLink className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
                  </Link>
                </li>
              ))}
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
                    Totals for days present and hours worked. No clock-in times and no day-by-day
                    log.
                  </p>
                </div>
              </div>
              <ButtonLink href={`/p/${token}/attendance`} size="sm" className="shrink-0">
                Show attendance
              </ButtonLink>
            </div>
          </Card>
        ) : null}

        <p className="px-1 text-xs text-ink-faint">
          Profile updated {formatDay(profile.updatedAt, settings.timezone)} · Information shared by
          the portal administrator.
        </p>
      </article>
    </PublicShell>
  );
}
