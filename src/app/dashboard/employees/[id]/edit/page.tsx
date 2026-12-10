import { notFound } from "next/navigation";
import { EmployeeForm, type EmployeeDraft } from "@/components/employee/employee-form";
import { ButtonLink } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { calendarDateOf } from "@/lib/time";
import { requireAdmin } from "@/lib/auth";
import { isUuid } from "@/lib/search-params";
import { departmentChoices, getEmployee } from "@/server/queries";

export const metadata = { title: "Edit employee — Skyward Vision" };
export const instant = false;

export default async function EditEmployeePage(props: { params: Promise<{ id: string }> }) {
  await requireAdmin();

  const { id } = await props.params;
  // A malformed uuid would make Postgres throw; answer 404 like the sibling routes do.
  if (!isUuid(id)) notFound();

  const employee = await getEmployee(id);
  if (!employee) notFound();

  const departments = await departmentChoices(employee.departmentId);

  const draft: EmployeeDraft = {
    id: employee.id,
    employeeCode: employee.employeeCode,
    fullName: employee.fullName,
    departmentId: employee.departmentId ?? "",
    designation: employee.designation ?? "",
    email: employee.email ?? "",
    phone: employee.phone ?? "",
    photoUrl: employee.photoUrl ?? "",
    hireDate: calendarDateOf(employee.hireDate) ?? "",
    status: employee.status,
  };

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink href={`/dashboard/employees/${employee.id}`} variant="secondary">
            Back to profile
          </ButtonLink>
        }
        breadcrumbs={[
          { href: "/dashboard", label: "Dashboard" },
          { href: "/dashboard/employees", label: "Employees" },
          { href: `/dashboard/employees/${employee.id}`, label: employee.fullName },
          { label: "Edit" },
        ]}
        description="Update the employee record. Existing attendance history is never touched by these changes."
        title={`Edit ${employee.fullName}`}
      />

      <EmployeeForm
        cancelHref={`/dashboard/employees/${employee.id}`}
        departments={departments}
        employee={draft}
      />
    </PageContainer>
  );
}
