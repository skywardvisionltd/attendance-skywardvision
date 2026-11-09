import { Suspense } from "react";
import Link from "next/link";
import {
  FaceSlightlySmiling,
  Hourglass,
  Plus,
  PowerOff,
  SearchX,
  ShieldQuestion,
  UserCheck,
  UserRoundSearch,
} from "lucide-react";
import { FaceFilters } from "@/components/face/face-filters";
import { FACE_ENROLLMENT_PATH, FaceRegistrationActions } from "@/components/face/face-registration-actions";
import { FaceRegistrationCard, faceActionRow } from "@/components/face/face-registration-card";
import { FaceStatusBadge } from "@/components/face/face-status";
import { Avatar } from "@/components/ui/avatar";
import { ButtonLink } from "@/components/ui/button";
import { StatCard } from "@/components/ui/stat";
import { EmptyState, FlashMessage } from "@/components/ui/states";
import { Pagination, SortHeaderLink, hrefWith } from "@/components/ui/pagination";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { formatInstant } from "@/lib/time";
import { requireAdmin } from "@/lib/auth";
import {
  readEnumParam,
  readIntParam,
  readParam,
  toLinkParams,
  type RawParams,
} from "@/lib/search-params";
import {
  departmentOptions,
  faceRegistrationStats,
  getSettings,
  queryFaceRegistrations,
} from "@/server/queries";
import type { FaceRegistrationStatus } from "@/server/queries";

export const metadata = { title: "Faces — Skyward Vision" };
export const instant = false;

const SORT_FIELDS = ["name", "code", "department", "registered"] as const;
const STATUS_FIELDS: readonly ["all", ...FaceRegistrationStatus[]] = [
  "all",
  "registered",
  "pending",
  "failed",
  "disabled",
  "not_registered",
] as const;
const PAGE_SIZE = 12;

const BASE = "/dashboard/face-scanner/faces";

async function Registrations({ raw }: { raw: RawParams }) {
  // Suspense children can render before the layout's auth check resolves, so gate the queries here.
  await requireAdmin();

  const search = readParam(raw, "q");
  const status = readEnumParam(raw, "status", STATUS_FIELDS, "all");
  const employeeStatus = readEnumParam(raw, "employee", ["all", "active", "inactive"] as const, "all");
  const department = readParam(raw, "department");
  const sort = readEnumParam(raw, "sort", SORT_FIELDS, "name");
  const direction = readEnumParam(raw, "dir", ["asc", "desc"] as const, "asc");
  const page = Math.max(1, readIntParam(raw, "page", 1));

  const [result, stats, departments, settings] = await Promise.all([
    queryFaceRegistrations({
      search,
      status,
      employeeStatus,
      department: department || "all",
      sort,
      direction,
      page,
      pageSize: PAGE_SIZE,
    }),
    faceRegistrationStats(),
    departmentOptions(),
    getSettings(),
  ]);

  const params = toLinkParams(raw);
  const isFiltered =
    Boolean(search) || status !== "all" || employeeStatus !== "all" || Boolean(department);

  const resultLabel = isFiltered
    ? `${result.total} of the roster match${result.total === 1 ? "es" : ""} these filters.`
    : `All ${result.total} employee${result.total === 1 ? "" : "s"} on the roster, registered or not.`;

  const dash = (value: Date | null): string =>
    value ? formatInstant(value, settings.timezone) : "—";

  return (
    <>
      {!settings.faceRecognitionEnabled ? (
        <div className="flex items-start gap-3 rounded-[12px] border border-caution/25 bg-caution-tint px-4 py-3.5">
          <ShieldQuestion className="mt-0.5 size-5 shrink-0 text-caution" aria-hidden />
          <p className="text-sm leading-relaxed text-ink">
            <span className="font-semibold text-navy">Face recognition is switched off.</span>{" "}
            Registrations can be managed here, but the scanner will refuse to match anyone until the
            feature is enabled under{" "}
            <Link
              className="font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
              href="/dashboard/settings#face-recognition"
            >
              Settings → Face recognition
            </Link>
            .
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          hint="Active employees with a template the scanner can match."
          icon={UserCheck}
          label="Registered faces"
          tone="cyan"
          value={stats.registeredFaces}
        />
        <StatCard
          hint="Active employees the scanner cannot yet recognize."
          icon={UserRoundSearch}
          label="Awaiting enrollment"
          value={stats.unenrolledEmployees}
        />
        <StatCard
          hint="Started captures that never produced a stored template."
          icon={Hourglass}
          label="Pending or failed"
          value={stats.awaitingAttention}
        />
        <StatCard
          hint="Switched off without deleting the person or their template."
          icon={PowerOff}
          label="Disabled"
          value={stats.disabledRegistrations}
        />
      </div>

      <FaceFilters
        departments={departments.map((item) => ({ value: item.id, label: item.name }))}
        resultLabel={resultLabel}
      />

      {result.rows.length === 0 ? (
        <EmptyState
          action={
            isFiltered ? (
              <ButtonLink
                href={hrefWith(BASE, params, {
                  q: undefined,
                  status: undefined,
                  employee: undefined,
                  department: undefined,
                  page: undefined,
                })}
                variant="secondary"
              >
                <SearchX className="size-4" aria-hidden />
                Clear all filters
              </ButtonLink>
            ) : (
              <ButtonLink href={FACE_ENROLLMENT_PATH}>
                <Plus className="size-4" aria-hidden />
                Register the first face
              </ButtonLink>
            )
          }
          body={
            isFiltered
              ? "No employee matches the current search and filters. Widen the criteria — the roster includes people who have never been registered."
              : "The face gallery is empty, so the scanner has nothing to compare a camera frame against. Registration starts from an active employee record."
          }
          icon={FaceSlightlySmiling}
          title={isFiltered ? "No matching registrations" : "No face registrations yet"}
        />
      ) : (
        <>
          {/* Desktop: the full table. Below lg the same rows become cards. */}
          <div className="hidden lg:block">
            <TableShell>
              <Table>
                <THead>
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[24%]"
                    direction={direction}
                    field="name"
                    label="Employee"
                    params={params}
                    sort={sort}
                  />
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[10%]"
                    direction={direction}
                    field="code"
                    label="Code"
                    params={params}
                    sort={sort}
                  />
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[14%]"
                    direction={direction}
                    field="department"
                    label="Department"
                    params={params}
                    sort={sort}
                  />
                  <Th className="hidden w-[16%] xl:table-cell">Designation</Th>
                  <Th className="w-[13%]">Registration</Th>
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[13%]"
                    direction={direction}
                    field="registered"
                    label="Registered"
                    params={params}
                    sort={sort}
                  />
                  <Th className="hidden w-[14%] xl:table-cell">Last updated</Th>
                  <Th className="w-[8%] text-right">
                    <span className="sr-only">Actions</span>
                  </Th>
                </THead>
                <tbody>
                  {result.rows.map((row) => {
                    const actionRow = faceActionRow(row, {
                      registeredOn: dash(row.registeredAt),
                      updatedOn: dash(row.updatedAt),
                      consentOn: dash(row.consentConfirmedAt),
                    });

                    return (
                      <Tr key={row.employeeId}>
                        <Td>
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={row.fullName} photoUrl={row.photoUrl} size="md" />
                            <Link
                              className="min-w-0 flex-1 rounded transition-colors hover:text-cyan-deep"
                              href={`/dashboard/employees/${row.employeeId}`}
                            >
                              <span className="block truncate text-sm font-semibold text-navy">
                                {row.fullName}
                              </span>
                              {row.sampleCount !== null ? (
                                <span className="numeric block truncate text-xs text-ink-soft">
                                  {row.sampleCount} sample
                                  {row.sampleCount === 1 ? "" : "s"} on file
                                </span>
                              ) : null}
                            </Link>
                          </div>
                        </Td>
                        <Td className="numeric">{row.employeeCode}</Td>
                        <Td>{row.departmentName ?? <span className="text-ink-faint">—</span>}</Td>
                        <Td className="hidden xl:table-cell">
                          {row.designation ?? <span className="text-ink-faint">—</span>}
                        </Td>
                        <Td>
                          <FaceStatusBadge status={row.status} />
                        </Td>
                        <Td className="numeric">
                          {row.registeredAt ? (
                            formatInstant(row.registeredAt, settings.timezone)
                          ) : (
                            <span className="text-ink-faint">Not registered</span>
                          )}
                        </Td>
                        <Td className="hidden xl:table-cell numeric">
                          {row.updatedAt ? (
                            formatInstant(row.updatedAt, settings.timezone)
                          ) : (
                            <span className="text-ink-faint">—</span>
                          )}
                        </Td>
                        <Td className="text-right">
                          <div className="flex justify-end">
                            <FaceRegistrationActions row={actionRow} />
                          </div>
                        </Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
              <Pagination
                basePath={BASE}
                itemLabel="employees"
                page={result.page}
                pageCount={result.pageCount}
                pageSize={result.pageSize}
                params={params}
                total={result.total}
              />
            </TableShell>
          </div>

          <div className="flex flex-col gap-3 lg:hidden">
            {result.rows.map((row) => (
              <FaceRegistrationCard
                key={row.employeeId}
                row={row}
                actionRow={faceActionRow(row, {
                  registeredOn: dash(row.registeredAt),
                  updatedOn: dash(row.updatedAt),
                  consentOn: dash(row.consentConfirmedAt),
                })}
              />
            ))}
            <div className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-card">
              <Pagination
                basePath={BASE}
                itemLabel="employees"
                page={result.page}
                pageCount={result.pageCount}
                pageSize={result.pageSize}
                params={params}
                total={result.total}
              />
            </div>
          </div>
        </>
      )}
    </>
  );
}

export default async function FacesPage(props: {
  searchParams: Promise<RawParams>;
}) {
  const raw = await props.searchParams;
  const saved = readParam(raw, "saved") === "1";

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink className="w-full sm:w-auto" href={FACE_ENROLLMENT_PATH}>
            <Plus className="size-4" aria-hidden />
            Add face
          </ButtonLink>
        }
        breadcrumbs={[
          { href: "/dashboard", label: "Dashboard" },
          { href: "/dashboard/face-scanner", label: "Face scanner" },
          { label: "Faces" },
        ]}
        description="Every employee, whether or not a face is on file for them. Templates are stored encrypted and never leave the server; this page manages who the scanner is allowed to match."
        title="Faces"
      />
      {saved ? (
        <FlashMessage>
          Face registered. The employee is now in the scanner&rsquo;s match gallery.
        </FlashMessage>
      ) : null}
      <Suspense fallback={<div className="h-64 rounded-[12px] bg-line-soft" />}>
        <Registrations raw={raw} />
      </Suspense>
    </PageContainer>
  );
}
