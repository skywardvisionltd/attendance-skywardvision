import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Users } from "lucide-react";
import { isShareToken } from "@/lib/share-secret";
import { readParam, type RawParams } from "@/lib/search-params";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { ShareGateForm } from "@/components/public/share-gate-form";
import { DirectoryCard } from "@/components/directory/directory-card";
import { DirectoryFilters } from "@/components/directory/directory-filters";
import { EmptyState, SkeletonRows } from "@/components/ui/states";
import { shareReference } from "@/server/share-links";
import {
  directoryDepartments,
  listDirectoryEntries,
  resolvePublicDirectory,
  type DirectoryFilters as DirectoryQueryFilters,
} from "@/server/directory";
import { publicDirectoryFilterSchema } from "@/server/validation";

export const metadata: Metadata = {
  title: "Employee directory — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

const RESULT_LIMIT = 200;

async function DirectoryBoard({ raw }: { raw: RawParams }) {
  const parsed = publicDirectoryFilterSchema.safeParse({
    q: readParam(raw, "q"),
    department: readParam(raw, "department") || undefined,
  });

  const filters: DirectoryQueryFilters = parsed.success
    ? {
        search: parsed.data.q ?? "",
        departmentId: parsed.data.department || undefined,
      }
    : {};

  const [entries, departments] = await Promise.all([
    listDirectoryEntries(filters, RESULT_LIMIT),
    directoryDepartments(),
  ]);

  const isFiltered = Boolean(filters.search) || Boolean(filters.departmentId);
  const truncated = entries.length === RESULT_LIMIT;
  const departmentLabel =
    filters.departmentId === "none"
      ? "No department"
      : departments.find((department) => department.id === filters.departmentId)?.name;

  const people = `${entries.length} ${entries.length === 1 ? "person" : "people"}`;
  const resultLabel = isFiltered
    ? `Showing ${people}${filters.search ? ` matching “${filters.search}”` : ""}${
        departmentLabel ? ` in ${departmentLabel}` : ""
      }.`
    : `Showing ${people} listed publicly.`;

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <DirectoryFilters
        departments={departments.map((department) => ({
          value: department.id,
          label: `${department.name} (${department.listed})`,
        }))}
        resultLabel={resultLabel}
      />

      {entries.length === 0 ? (
        isFiltered ? (
          <EmptyState
            body="Nobody in the public directory matches those criteria. Try a shorter search term or a different department."
            icon={Users}
            title="No matching people"
          />
        ) : (
          <EmptyState
            body="Listing someone here is the admin's decision, and each person also needs a published profile. Neither has happened yet."
            icon={Users}
            title="Nothing is listed yet"
          />
        )
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map((entry) => (
              <li key={entry.profileId}>
                <DirectoryCard entry={entry} />
              </li>
            ))}
          </ul>
          {truncated ? (
            <p className="px-1 text-xs text-ink-faint">
              Showing the first {RESULT_LIMIT} matches — narrow the search to see the rest.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

export default async function PublicDirectoryPage(props: {
  params: Promise<{ token: string }>;
  searchParams: Promise<RawParams>;
}) {
  // The whole page hinges on the address and the visitor's cookie, so it is rendered per request
  // rather than baked into a shell a stranger could be handed.
  await connection();

  const [{ token }, raw] = await Promise.all([props.params, props.searchParams]);

  // A closed directory says so in the page body; see the profile page for why not `notFound()`.
  const closed = (
    <PublicShell wide>
      <ShareUnavailable />
    </PublicShell>
  );

  if (!isShareToken(token)) return closed;

  const access = await resolvePublicDirectory(token);

  if (access.kind === "unavailable") return closed;

  if (access.kind === "locked") {
    return (
      <PublicShell wide>
        <ShareGateForm
          heading="This directory is password protected"
          hint="Enter the password the person who shared this link gave you."
          reference={shareReference("directory", access.tokenId)}
        />
      </PublicShell>
    );
  }

  return (
    <PublicShell wide>
      <div className="flex flex-col gap-5">
        <header className="flex flex-col gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
            Employee directory
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-ink-soft">
            {access.description ??
              "People the team has chosen to list publicly. Each card opens that person's profile page."}
          </p>
        </header>

        <Suspense fallback={<SkeletonRows rows={6} />}>
          <DirectoryBoard raw={raw} />
        </Suspense>
      </div>
    </PublicShell>
  );
}
