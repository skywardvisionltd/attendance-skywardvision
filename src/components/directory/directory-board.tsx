import { Users } from "lucide-react";
import { readParam, type RawParams } from "@/lib/search-params";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { DirectoryCard } from "@/components/directory/directory-card";
import { DirectoryFilters } from "@/components/directory/directory-filters";
import { EmptyState } from "@/components/ui/states";
import {
  directoryDepartments,
  listDirectoryEntries,
  type DirectoryFilters as DirectoryQueryFilters,
} from "@/server/directory";
import { publicDirectoryFilterSchema } from "@/server/validation";

const RESULT_LIMIT = 200;

/**
 * The filtered roster shared by the open directory at `/` and the private `/directory/<token>`
 * address. Both entry points resolve their own access first; this component only ever receives
 * visitors who are allowed to see the listing.
 */
export async function DirectoryBoard({ raw }: { raw: RawParams }) {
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
      ? UNTITLED_DEPARTMENT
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
            body="Active employees appear here automatically, unless an administrator has removed them from the public directory."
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
