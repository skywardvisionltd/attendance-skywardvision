import { Suspense } from "react";
import Link from "next/link";
import { Mail, Phone, Plus, SearchX, Users } from "lucide-react";
import { EmployeeActions } from "@/components/employee/employee-actions";
import { EmployeeCard } from "@/components/employee/employee-card";
import { EmployeeFilters } from "@/components/employee/employee-filters";
import { EmployeeIdentity } from "@/components/employee/employee-identity";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, FlashMessage } from "@/components/ui/states";
import { Pagination, SortHeaderLink, hrefWith } from "@/components/ui/pagination";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { formatCalendarDate } from "@/lib/time";
import { requireAdmin } from "@/lib/auth";
import {
  readEnumParam,
  readIntParam,
  readParam,
  toLinkParams,
  type RawParams,
} from "@/lib/search-params";
import {
  countEmployees,
  departmentOptions,
  queryEmployees,
} from "@/server/queries";
import { listEmployeesWithoutCredential } from "@/server/qr";

export const metadata = { title: "Employees — Skyward Vision" };
export const instant = false;

const SORT_FIELDS = ["name", "department", "designation", "hireDate", "status"] as const;
const PAGE_SIZE = 12;

const BASE = "/dashboard/employees";

async function Roster({ raw }: { raw: RawParams }) {
  // Suspense children can render before the layout's auth check resolves, so gate the queries here.
  await requireAdmin();

  const search = readParam(raw, "q");
  const status = readEnumParam(raw, "status", ["all", "active", "inactive"] as const, "all");
  const department = readParam(raw, "department");
  const sort = readEnumParam(raw, "sort", SORT_FIELDS, "name");
  const direction = readEnumParam(raw, "dir", ["asc", "desc"] as const, "asc");
  const page = Math.max(1, readIntParam(raw, "page", 1));

  const [result, departments, rosterTotal, withoutCredential] = await Promise.all([
    queryEmployees({
      search,
      status,
      department: department || "all",
      sort,
      direction,
      page,
      pageSize: PAGE_SIZE,
    }),
    departmentOptions(),
    countEmployees(),
    listEmployeesWithoutCredential(),
  ]);

  const params = toLinkParams(raw);
  const isFiltered = Boolean(search) || status !== "all" || Boolean(department);

  const resultLabel = isFiltered
    ? `${result.total} of ${rosterTotal} employees match these filters.`
    : `${result.total} employee${result.total === 1 ? "" : "s"} in the roster.`;

  return (
    <>
      {withoutCredential.length ? (
        <div className="rounded-[12px] border border-caution/25 bg-caution-tint px-4 py-3.5">
          <p className="text-sm font-semibold text-navy">
            {withoutCredential.length === 1
              ? "1 employee on the roster still has no QR credential."
              : `${withoutCredential.length} employees on the roster still have no QR credential.`}
          </p>
          <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5">
            {withoutCredential.slice(0, 8).map((employee) => (
              <li key={employee.id}>
                <Link
                  className="text-sm font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                  href={`/dashboard/employees/${employee.id}#qr-code`}
                >
                  {employee.fullName}
                  <span className="numeric ml-1 text-xs text-ink-soft">{employee.employeeCode}</span>
                </Link>
              </li>
            ))}
          </ul>
          {withoutCredential.length > 8 ? (
            <p className="mt-2 text-xs text-ink-soft">
              Plus {withoutCredential.length - 8} more — open any profile to issue a code.
            </p>
          ) : null}
        </div>
      ) : null}

      <EmployeeFilters
        departments={departments.map((item) => ({ value: item.id, label: item.name }))}
        resultLabel={resultLabel}
      />

      {result.rows.length === 0 ? (
        isFiltered ? (
          <EmptyState
            action={
              <ButtonLink href={hrefWith(BASE, params, { q: undefined, status: undefined, department: undefined, page: undefined })} variant="secondary">
                <SearchX className="size-4" aria-hidden />
                Clear all filters
              </ButtonLink>
            }
            body="No employee record matches the current search and filters. Widen the criteria to see more of the roster."
            icon={SearchX}
            title="No matching employees"
          />
        ) : (
          <EmptyState
            action={
              <ButtonLink href="/dashboard/employees/new">
                <Plus className="size-4" aria-hidden />
                Add employee
              </ButtonLink>
            }
            body="Add the first employee record to start building the roster. Everything is stored in the linked Neon database."
            icon={Users}
            title="No employees yet"
          />
        )
      ) : (
        <>
          {/* Desktop: the full table. Below lg the same rows become cards. */}
          <div className="hidden lg:block">
            <TableShell>
              <Table>
                <THead>
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[26%]"
                    direction={direction}
                    field="name"
                    label="Employee"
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
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[18%]"
                    direction={direction}
                    field="designation"
                    label="Designation"
                    params={params}
                    sort={sort}
                  />
                  <Th className="hidden w-[18%] xl:table-cell">Contact</Th>
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[12%]"
                    direction={direction}
                    field="hireDate"
                    label="Hire date"
                    params={params}
                    sort={sort}
                  />
                  <SortHeaderLink
                    basePath={BASE}
                    className="w-[12%]"
                    direction={direction}
                    field="status"
                    label="Status"
                    params={params}
                    sort={sort}
                  />
                  <Th className="w-[8%] text-right">
                    <span className="sr-only">Actions</span>
                  </Th>
                </THead>
                <tbody>
                  {result.rows.map((employee) => (
                    <Tr key={employee.id}>
                      <Td>
                        <EmployeeIdentity employee={employee} size="md" />
                      </Td>
                      <Td>
                        {employee.departmentName ?? <span className="text-ink-faint">—</span>}
                      </Td>
                      <Td>
                        {employee.designation ?? <span className="text-ink-faint">—</span>}
                      </Td>
                      <Td className="hidden xl:table-cell">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          {employee.email ? (
                            <Link
                              className="inline-flex min-w-0 items-center gap-1.5 text-xs text-cyan-deep transition-colors hover:text-cyan-press"
                              href={`mailto:${employee.email}`}
                            >
                              <Mail className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
                              <span className="truncate">{employee.email}</span>
                            </Link>
                          ) : null}
                          {employee.phone ? (
                            <span className="numeric inline-flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
                              <Phone className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
                              {employee.phone}
                            </span>
                          ) : null}
                          {!employee.email && !employee.phone ? (
                            <span className="text-xs text-ink-faint">Not recorded</span>
                          ) : null}
                        </div>
                      </Td>
                      <Td className="numeric">
                        {employee.hireDate ? formatCalendarDate(employee.hireDate) : "Not set"}
                      </Td>
                      <Td>
                        <StatusBadge active={employee.status === "active"} />
                      </Td>
                      <Td className="text-right">
                        <div className="flex justify-end">
                          {/* Only the four fields the menu uses cross into the browser payload. */}
                          <EmployeeActions
                            employee={{
                              id: employee.id,
                              fullName: employee.fullName,
                              employeeCode: employee.employeeCode,
                              status: employee.status,
                            }}
                          />
                        </div>
                      </Td>
                    </Tr>
                  ))}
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
            {result.rows.map((employee) => (
              <EmployeeCard key={employee.id} employee={employee} />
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

export default async function EmployeesPage(props: {
  searchParams: Promise<RawParams>;
}) {
  const raw = await props.searchParams;
  const deleted = readParam(raw, "deleted") === "1";

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink className="w-full sm:w-auto" href="/dashboard/employees/new">
            <Plus className="size-4" aria-hidden />
            Add employee
          </ButtonLink>
        }
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Employees" }]}
        description="Manage employee records, professional information, and employment status."
        title="Employees"
      />
      {deleted ? (
        <FlashMessage>
          Employee deleted, with their attendance history, credential and public profile.
        </FlashMessage>
      ) : null}
      <Suspense fallback={<div className="h-64 rounded-[12px] bg-line-soft" />}>
        <Roster raw={raw} />
      </Suspense>
    </PageContainer>
  );
}
