import { Download } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { SectionHeading } from "@/components/ui/page";
import {
  ProfileAudienceActions,
  ProfileLinkActions,
} from "@/components/public-profile/profile-actions";
import {
  ProfilePasswordForm,
  ProfileVisibilityForm,
} from "@/components/public-profile/profile-forms";
import { ShareLinkPanel, type ShareLinkView } from "@/components/public-profile/share-link-panel";
import { formatInstant } from "@/lib/time";
import { DEFAULT_PROFILE_VISIBILITY } from "@/server/validation";
import type { ProfileAdminView } from "@/server/profiles";

const statusBadge = {
  draft: <Badge tone="neutral">Not published</Badge>,
  published: <Badge tone="positive">Public</Badge>,
  revoked: <Badge tone="negative">Link revoked</Badge>,
} as const;

const noLink: ShareLinkView = { state: "none", url: null, issuedAt: null };

/**
 * The whole public-facing side of one employee, on their record. Text, visibility and access are
 * edited here; the address itself only ever appears in server-rendered markup.
 *
 * `profile` is null until the first write creates the row, so opening an employee never leaves a
 * blank profile behind on the roster.
 */
export function PublicProfileSection({
  profile,
  employee,
  publicAddress,
  timeZone,
}: {
  profile: ProfileAdminView | null;
  employee: { id: string; fullName: string; status: "active" | "inactive" };
  /** The readable `/employee/<slug>` address, already absolute. */
  publicAddress: string | null;
  timeZone: string;
}) {
  const facts = {
    employeeId: employee.id,
    employeeName: employee.fullName,
    hasLink: profile?.link.state === "live",
    status: profile?.status ?? "draft",
  };

  return (
    <div className="flex flex-col gap-4">
      <SectionHeading
        description="The profile an employee can be given out as a link. Contact details stay hidden unless this page's visibility switches approve them."
        title="Public profile"
      />

      <Card>
        <CardHeader
          action={profile ? statusBadge[profile.status] : <Badge tone="neutral">Not started</Badge>}
          description="Anyone holding the address sees exactly the fields ticked below."
          title="Share link"
        />
        <div className="flex flex-col gap-4">
          <ShareLinkPanel
            description={
              profile?.passwordProtected
                ? "This link is password protected, so visitors are asked for the password set below."
                : "Anyone with this address can open the profile — no password is set."
            }
            label="Public address"
            link={profile?.link ?? noLink}
            timeZone={timeZone}
          />
          <ProfileLinkActions facts={facts} />

          {publicAddress ? (
            <div className="rounded-[8px] border border-line bg-canvas px-3 py-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-soft">
                Readable address
              </p>
              <p className="numeric mt-1 break-all text-xs font-medium text-navy">{publicAddress}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-faint">
                Works while this profile is published — it needs no share link or password.
              </p>
            </div>
          ) : null}

          {!profile ? (
            <p className="text-xs leading-relaxed text-ink-faint">
              Nothing is stored for this person yet — saving any form below creates the profile.
            </p>
          ) : null}

          {employee.status === "inactive" ? (
            <p className="text-xs leading-relaxed text-ink-faint">
              This employee is inactive, so they stay off the public directory. Deactivating a record
              unpublished its profile; publishing it again is a deliberate choice.
            </p>
          ) : null}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            description="A field is public only when its box is ticked and this form is saved."
            title="What visitors see"
          />
          <ProfileVisibilityForm
            employeeId={employee.id}
            visibility={profile?.visibility ?? DEFAULT_PROFILE_VISIBILITY}
          />
        </Card>

        <Card>
          <CardHeader
            description="Whether this person appears on the company directory page, and whether their printed card carries the profile code."
            title="Where the profile goes"
          />
          <ProfileAudienceActions
            cardProfileQr={profile?.cardProfileQr ?? false}
            employeeId={employee.id}
            employeeName={employee.fullName}
            directoryListing={profile?.directoryListing ?? false}
          />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            description="A gate for this one link. Changing it signs out visitors who already opened the page."
            title="Link password"
          />
          <ProfilePasswordForm
            employeeId={employee.id}
            passwordProtected={Boolean(profile?.passwordProtected)}
          />
          {profile ? (
            <p className="mt-4 border-t border-line-soft pt-3 text-xs text-ink-faint">
              Last saved {formatInstant(profile.updatedAt, timeZone)} {timeZone}
            </p>
          ) : null}
        </Card>
      </div>
      <Card>
        <CardHeader
          description="Printable PDFs of this person, drawn from the live record at the moment of the download."
          title="Profile documents"
        />
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink
              href={`/dashboard/employees/${employee.id}/profile-export?scope=internal`}
              size="sm"
              variant="secondary"
            >
              <Download className="size-4" aria-hidden />
              Internal profile PDF
            </ButtonLink>

            {profile?.status === "published" ? (
              <ButtonLink
                href={`/dashboard/employees/${employee.id}/profile-export?scope=public`}
                size="sm"
                variant="secondary"
              >
                <Download className="size-4" aria-hidden />
                Public profile PDF
              </ButtonLink>
            ) : null}

            <ButtonLink
              href={`/dashboard/employees/${employee.id}/card-export`}
              size="sm"
              variant="secondary"
            >
              <Download className="size-4" aria-hidden />
              Employee card PDF
            </ButtonLink>
          </div>

          <p className="text-xs leading-relaxed text-ink-faint">
            {profile?.status === "published"
              ? "The internal document carries contact details and every stored field. The public one is built from the same projection the shared page uses, so it cannot show more than a visitor already sees."
              : "The internal document carries contact details and every stored field. A public PDF is offered once this profile is published, and it can never contain more than the shared page shows."}
          </p>
        </div>
      </Card>
    </div>
  );
}
