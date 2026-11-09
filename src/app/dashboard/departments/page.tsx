import { Suspense } from "react";
import Link from "next/link";
import { Building2, Plus, XCircle } from "lucide-react";
import {
  CreateDepartmentForm,
  DepartmentRowActions,
} from "@/components/department/department-actions";
import { FilterChoice, SearchBox } from "@/components/ui/filter-controls";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, FlashMessage } from "@/components/ui/states";
import { MiniStat } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { readParam, type RawParams } from "@/lib/search-params";
import { requireAdmin } from "@/lib/auth";
import { formatDay } from "@/lib/time";
import { departmentTotals, getSettings, listDepartments, type DepartmentStatusFilter } from "@/server/queries";

export const metadata = { title: "Departments — Skyward Vision" };
export const instant = false;

/** Anything the URL carries is treated as “all” unless it names a status we filter on. */
function readStatus(value: string): DepartmentStatusFilter {
  return value === "active" || value === "inactive" ? value : "all";
}

function DepartmentRow({
  department,
  timeZone,
}: {
  department: Awaited<ReturnType<typeof listDepartments>>[number];
  timeZone: string;
}) {
  return (
    <Tr>
      <Td>
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-cyan-tint text-cyan-deep">
            <Building2 className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-navy">{department.name}</p>
            <p className="numeric mt-0.5 text-xs text-ink-soft">
              Added {formatDay(department.createdAt, timeZone)}
            </p>
          </div>
        </div>
      </Td>
      <Td>
        {/* Below sm the Status column is folded into this cell; two nowrap columns will not fit a phone. */}
        <div className="flex flex-col items-start gap-1.5">
          {department.employeeCount === 0 ? (
            <span className="text-ink-faint">No employees</span>
          ) : (
            <Link
              className="numeric font-semibold text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
              href={`/dashboard/employees?department=${department.id}`}
            >
              {department.employeeCount} employee{department.employeeCount === 1 ? "" : "s"}
            </Link>
          )}
          <span className="sm:hidden">
            <StatusBadge active={department.active} />
          </span>
        </div>
      </Td>
      <Td className="hidden sm:table-cell">
        <StatusBadge active={department.active} />
      </Td>
      <Td className="text-right">
        <div className="flex justify-end">
          <DepartmentRowActions department={department} />
        </div>
      </Td>
    </Tr>
  );
}

async function DepartmentList({ raw }: { raw: RawParams }) {
  // Suspense children can render before the layout's auth check resolves, so gate the queries here.
  await requireAdmin();

  const search = readParam(raw, "q");
  const status = readStatus(readParam(raw, "status"));
  const filtered = search !== "" || status !== "all";

  const [departments, totals, settings] = await Promise.all([
    listDepartments(search, status),
    departmentTotals(),
    getSettings(),
  ]);
  const created = readParam(raw, "created") === "1";
  const saved = readParam(raw, "saved") === "1";
  const deleted = readParam(raw, "deleted") === "1";

  const shownAssigned = departments.reduce((total, item) => total + item.employeeCount, 0);

  return (
    <>
      {created ? <FlashMessage>Department added to the database.</FlashMessage> : null}
      {saved ? <FlashMessage>Department updated.</FlashMessage> : null}
      {deleted ? (
        <FlashMessage>
          Department deleted. Any employee who was in it is now listed under Untitled.
        </FlashMessage>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            description="Departments group employees and drive the filters used across the portal."
            title="Add a department"
          />
          <CreateDepartmentForm />
        </Card>

        <Card>
          <CardHeader title="At a glance" />
          <div className="divide-y divide-line-soft">
            <MiniStat label="Departments" value={totals.total} />
            <MiniStat label="Active" value={totals.active} />
            <MiniStat label="Inactive" value={totals.inactive} />
            <MiniStat label="Employees assigned" value={totals.assigned} />
          </div>
          <p className="mt-3 text-xs text-ink-faint">
            Counts cover every department, whatever the filters below currently show.
          </p>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="min-w-0 max-w-md flex-1">
          <SearchBox label="Search departments" placeholder="Search by department name" />
        </div>
        <FilterChoice
          allLabel="All statuses"
          label="Status"
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
          paramKey="status"
        />
        {filtered ? (
          <Link
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
            href="/dashboard/departments"
          >
            <XCircle className="size-4" aria-hidden />
            Clear filters
          </Link>
        ) : null}
        {filtered ? (
          <p className="numeric text-xs text-ink-soft" role="status">
            {departments.length} match{departments.length === 1 ? "" : "es"}
            {search ? ` for “${search}”` : ""}
            {status === "all" ? "" : status === "active" ? " · active only" : " · inactive only"} ·{" "}
            {shownAssigned} employee{shownAssigned === 1 ? "" : "s"} in view
          </p>
        ) : null}
      </div>

      {departments.length === 0 ? (
        <EmptyState
          action={
            filtered ? (
              <Link
                className="text-sm font-semibold text-cyan-deep hover:text-cyan-press hover:underline"
                href="/dashboard/departments"
              >
                Clear the filters
              </Link>
            ) : (
              <Badge tone="cyan">
                <Plus className="size-3.5" aria-hidden />
                Use the form above
              </Badge>
            )
          }
          body={
            filtered
              ? "No department matches the current search and status filter."
              : "Create a department above, then assign employees to it from the employee form."
          }
          icon={Building2}
          title={filtered ? "No matching departments" : "No departments yet"}
        />
      ) : (
        <TableShell>
          <Table>
            <THead>
              <Th className="w-[44%] sm:w-[42%]">Department</Th>
              <Th className="w-[34%] sm:w-[22%]">Employees</Th>
              <Th className="hidden w-[20%] sm:table-cell">Status</Th>
              <Th className="w-[16%] text-right">
                <span className="sr-only">Actions</span>
              </Th>
            </THead>
            <tbody>
              {departments.map((department) => (
                <DepartmentRow department={department} key={department.id} timeZone={settings.timezone} />
              ))}
            </tbody>
          </Table>
        </TableShell>
      )}
    </>
  );
}

export default async function DepartmentsPage(props: {
  searchParams: Promise<RawParams>;
}) {
  const raw = await props.searchParams;

  return (
    <PageContainer>
      <PageHeader
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Departments" }]}
        description="Organise the teams employees belong to. Changes here are stored in the linked Neon database."
        title="Departments"
      />
      <Suspense fallback={<div className="h-64 rounded-[12px] bg-line-soft" />}>
        <DepartmentList raw={raw} />
      </Suspense>
    </PageContainer>
  );
}
