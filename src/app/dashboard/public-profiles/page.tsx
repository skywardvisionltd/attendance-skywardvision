import { Suspense } from "react";
import Link from "next/link";
import { Contact, Eye, Globe2, ShieldOff, XCircle } from "lucide-react";
import { ProfileRowActions } from "@/components/public-profile/profile-actions";
import { CopyLinkButton } from "@/components/ui/copy-link";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { controlClass } from "@/components/ui/field";
import { FilterChoice, SearchBox } from "@/components/ui/filter-controls";
import { EmptyState } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { readParam, type RawParams } from "@/lib/search-params";
import { requireAdmin } from "@/lib/auth";
import { formatDay } from "@/lib/time";
import { getSettings } from "@/server/queries";
import { listProfileAdminViews, type ProfileRosterRow, type ProfileStatus } from "@/server/profiles";

export const metadata = { title: "Public profiles — Skyward Vision" };
export const instant = false;

const statusBadge = {
  draft: <Badge tone="neutral">Draft</Badge>,
  published: <Badge tone="positive">Public</Badge>,
  revoked: <Badge tone="negative">Revoked</Badge>,
} as const;

function readStatus(value: string): ProfileStatus | "all" {
  return value === "published" || value === "draft" || value === "revoked" ? value : "all";
}

function matches(row: ProfileRosterRow, search: string) {
  if (!search) return true;
  const needle = search.toLowerCase();
  return (
    row.employeeName.toLowerCase().includes(needle) ||
    row.employeeCode.toLowerCase().includes(needle) ||
    (row.departmentName?.toLowerCase().includes(needle) ?? false)
  );
}

function LinkCell({ row }: { row: ProfileRosterRow }) {
  // The readable address is what gets handed out, so it is the field the copy button fills. The
  // token link stays reachable underneath — it is the only unguessable door to the same page.
  const address = row.address?.url ?? null;
  const tokenUrl = row.link.state === "live" ? row.link.url : null;

  if (address) {
    return (
      <>
        <div className="flex min-w-0 items-center gap-1.5" data-share-link>
          <input
            aria-label={`Public address for ${row.employeeName}`}
            className={`${controlClass} numeric h-9 min-w-0 flex-1 text-xs`}
            readOnly
            value={address}
          />
          <CopyLinkButton />
        </div>
        {tokenUrl ? (
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
            <input
              aria-label={`Private link for ${row.employeeName}`}
              className={`${controlClass} numeric h-8 min-w-0 flex-1 text-[11px] text-ink-soft`}
              readOnly
              value={tokenUrl}
            />
            <CopyLinkButton size="sm" />
          </div>
        ) : null}
      </>
    );
  }

  if (tokenUrl) {
    return (
      <div className="flex min-w-0 items-center gap-1.5" data-share-link>
        <input
          aria-label={`Public link for ${row.employeeName}`}
          className={`${controlClass} numeric h-9 min-w-0 flex-1 text-xs`}
          readOnly
          value={tokenUrl}
        />
        <CopyLinkButton />
      </div>
    );
  }

  return row.link.state === "unreadable" ? (
    <Badge tone="caution">Stored link unreadable</Badge>
  ) : (
    <span className="text-sm text-ink-faint">No link yet</span>
  );
}

function ProfileRow({ row, timeZone }: { row: ProfileRosterRow; timeZone: string }) {
  return (
    <Tr>
      <Td>
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={row.employeeName} photoUrl={row.photoUrl} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-navy">{row.employeeName}</p>
            <p className="numeric mt-0.5 truncate text-xs text-ink-soft">
              <span className="md:hidden">{row.employeeCode}</span>
              {row.departmentName ? (
                <>
                  <span className="md:hidden"> · </span>
                  {row.departmentName}
                </>
              ) : null}
            </p>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 md:hidden">
          {statusBadge[row.status]}
          {row.directoryListing ? <Badge tone="cyan">Listed</Badge> : null}
        </div>
      </Td>

      <Td className="hidden w-[12%] md:table-cell">
        <p className="numeric text-sm text-navy">{row.employeeCode}</p>
      </Td>

      <Td className="hidden w-[22%] md:table-cell">
        <div className="flex flex-wrap items-center gap-1.5">
          {statusBadge[row.status]}
          {row.directoryListing ? <Badge tone="cyan">Listed</Badge> : null}
          {row.passwordProtected ? <Badge tone="navy">Password</Badge> : null}
        </div>
      </Td>

      <Td className="w-[30%] max-w-md md:w-[34%]">
        <LinkCell row={row} />
        <p className="numeric mt-1.5 text-xs text-ink-faint">Updated {formatDay(row.updatedAt, timeZone)}</p>
      </Td>

      <Td className="w-[8%] text-right">
        <div className="flex justify-end">
          <ProfileRowActions
            directoryListing={row.directoryListing}
            facts={{
              employeeId: row.employeeId,
              employeeName: row.employeeName,
              hasLink: row.link.state === "live",
              status: row.status,
            }}
          />
        </div>
      </Td>
    </Tr>
  );
}

async function ProfileRoster({ raw }: { raw: RawParams }) {
  // Suspense children can render before the layout's auth check resolves, so gate the queries here.
  await requireAdmin();

  const [rows, settings] = await Promise.all([listProfileAdminViews(), getSettings()]);
  const search = readParam(raw, "q");
  const status = readStatus(readParam(raw, "status"));
  const filtered = search !== "" || status !== "all";

  const visible = rows.filter(
    (row) => matches(row, search) && (status === "all" || row.status === status),
  );

  const published = rows.filter((row) => row.status === "published").length;
  const listed = rows.filter((row) => row.directoryListing && row.status === "published").length;
  const revoked = rows.filter((row) => row.status === "revoked").length;

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Globe2} label="Profiles on file" tone="navy" value={rows.length} />
        <StatCard icon={Eye} label="Published" tone="cyan" value={published} />
        <StatCard icon={Contact} label="Listed in directory" value={listed} />
        <StatCard icon={ShieldOff} label="Link revoked" value={revoked} />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="min-w-0 max-w-md flex-1">
          <SearchBox label="Search profiles" placeholder="Search by name, code or department" />
        </div>
        <FilterChoice
          allLabel="All statuses"
          label="Publishing status"
          options={[
            { value: "published", label: "Public" },
            { value: "draft", label: "Draft" },
            { value: "revoked", label: "Revoked" },
          ]}
          paramKey="status"
        />
        {filtered ? (
          <Link
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
            href="/dashboard/public-profiles"
          >
            <XCircle className="size-4" aria-hidden />
            Clear filters
          </Link>
        ) : null}
        {filtered ? (
          <p className="numeric text-xs text-ink-soft" role="status">
            {visible.length} of {rows.length} profile{rows.length === 1 ? "" : "s"}
            {search ? ` matching “${search}”` : ""}
            {status === "all" ? "" : ` · ${status} only`}
          </p>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          action={
            filtered ? (
              <Link
                className="text-sm font-semibold text-cyan-deep hover:text-cyan-press hover:underline"
                href="/dashboard/public-profiles"
              >
                Clear the filters
              </Link>
            ) : (
              <ButtonLink href="/dashboard/employees" size="sm" variant="secondary">
                <Contact className="size-4" aria-hidden />
                Pick an employee
              </ButtonLink>
            )
          }
          body={
            filtered
              ? "No profile matches the current search and status filter."
              : "A profile is created the first time you open the Public profile section on an employee record and save something there."
          }
          icon={Globe2}
          title={filtered ? "No matching profiles" : "No public profiles yet"}
        />
      ) : (
        <TableShell>
          <Table>
            <THead>
              <Th className="w-[40%] md:w-[34%]">Employee</Th>
              <Th className="hidden w-[12%] md:table-cell">Code</Th>
              <Th className="hidden w-[22%] md:table-cell">State</Th>
              <Th>Public link</Th>
              <Th className="w-[8%] text-right">
                <span className="sr-only">Actions</span>
              </Th>
            </THead>
            <tbody>
              {visible.map((row) => (
                <ProfileRow key={row.profileId} row={row} timeZone={settings.timezone} />
              ))}
            </tbody>
          </Table>
        </TableShell>
      )}

      <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-faint">
        <Eye className="mt-0.5 size-4 shrink-0 text-cyan-deep" aria-hidden />
        <span>
          A link resolves only while its profile is published and this address is still the active
          one. Revoking or regenerating never deletes the profile text.
        </span>
      </p>
    </>
  );
}

export default async function PublicProfilesPage(props: { searchParams: Promise<RawParams> }) {
  const raw = await props.searchParams;

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink href="/dashboard/directory" variant="secondary">
            <Globe2 className="size-4" aria-hidden />
            Directory settings
          </ButtonLink>
        }
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Public profiles" }]}
        description="Every profile an admin has prepared, with its address, who is listed publicly, and one-click publish or revoke."
        title="Public profiles"
      />
      <Suspense fallback={<div className="h-64 rounded-[12px] bg-line-soft" />}>
        <ProfileRoster raw={raw} />
      </Suspense>
    </PageContainer>
  );
}
