import { Suspense } from "react";
import { Contact, FolderOpen } from "lucide-react";
import {
  DirectoryDescriptionForm,
  DirectoryPasswordForm,
  DirectorySwitches,
} from "@/components/directory/directory-admin-actions";
import { ShareLinkPanel } from "@/components/public-profile/share-link-panel";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DefinitionGrid } from "@/components/ui/card";
import { SkeletonBlock } from "@/components/ui/states";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { requireAdmin } from "@/lib/auth";
import { formatInstant } from "@/lib/time";
import { getDirectoryAdminView } from "@/server/directory";
import { getSettings } from "@/server/queries";

export const metadata = { title: "Public directory — Skyward Vision" };
export const instant = false;

async function DirectoryAdmin() {
  // Suspense children can render before the layout's auth check resolves, so gate the queries here.
  await requireAdmin();

  const [directory, settings] = await Promise.all([getDirectoryAdminView(), getSettings()]);
  const timeZone = settings.timezone;

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader
          action={
            directory.enabled ? (
              <Badge tone="positive">Open</Badge>
            ) : (
              <Badge tone="neutral">Closed</Badge>
            )
          }
          description="The switch, the address and the password all apply to this one page."
          title="Directory status"
        />

        <div className="flex flex-col gap-5">
          <DefinitionGrid
            columns="md"
            items={[
              {
                label: "People listed",
                value: (
                  <span className="numeric">
                    {directory.listedEmployees}
                    <span className="ml-1 text-xs font-normal text-ink-faint">approved listing{directory.listedEmployees === 1 ? "" : "s"}</span>
                  </span>
                ),
              },
              {
                label: "Link password",
                value: directory.passwordProtected ? (
                  <Badge tone="navy">Required</Badge>
                ) : (
                  <Badge tone="neutral">Not set</Badge>
                ),
              },
              {
                label: "Last change",
                value: (
                  <span className="numeric">
                    {formatInstant(directory.updatedAt, timeZone)} {timeZone}
                  </span>
                ),
              },
            ]}
          />

          <ShareLinkPanel
            description={
              directory.enabled
                ? directory.passwordProtected
                  ? "The page is open, and visitors need the password set below to read it."
                  : "The page is open to anyone holding this address."
                : "The directory is closed: this address shows visitors a closed notice until it is opened again."
            }
            label="Directory address"
            link={directory.link}
            timeZone={timeZone}
          />

          <DirectorySwitches
            enabled={directory.enabled}
            hasLink={directory.link.state === "live"}
          />
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            description="Who appears is decided per employee, not here — a person shows up only while their record is active, their profile is published, and they are approved for the listing."
            title="Who appears"
          />
          <ul className="flex flex-col gap-2.5 text-sm leading-relaxed text-ink-soft">
            <li className="flex items-start gap-2">
              <FolderOpen className="mt-0.5 size-4 shrink-0 text-cyan-deep" aria-hidden />
              Approval lives on each employee record, in its Public profile section.
            </li>
            <li className="flex items-start gap-2">
              <Contact className="mt-0.5 size-4 shrink-0 text-cyan-deep" aria-hidden />
              Cards carry only the fields approved for that profile, plus a link to open it.
            </li>
          </ul>
          <div className="mt-4 border-t border-line-soft pt-3">
            <ButtonLink href="/dashboard/public-profiles" size="sm" variant="secondary">
              <Contact className="size-4" aria-hidden />
              Review the roster
            </ButtonLink>
          </div>
        </Card>

        <Card>
          <CardHeader
            description="An optional line under the directory heading, visible to every visitor."
            title="Introduction"
          />
          <DirectoryDescriptionForm description={directory.description} />
        </Card>
      </div>

      <Card>
        <CardHeader
          description="A gate for the directory address itself. Changing it signs out visitors who already opened the page."
          title="Link password"
        />
        <DirectoryPasswordForm passwordProtected={directory.passwordProtected} />
      </Card>
    </div>
  );
}

export default function DirectoryPage() {
  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink href="/dashboard/public-profiles" variant="secondary">
            <Contact className="size-4" aria-hidden />
            Profile roster
          </ButtonLink>
        }
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Public directory" }]}
        description="One address that lists the people the company chose to publish. Closing it here turns the page off for every visitor at once."
        title="Public directory"
      />
      <Suspense fallback={<SkeletonBlock className="h-96 rounded-[12px]" />}>
        <DirectoryAdmin />
      </Suspense>
    </PageContainer>
  );
}
