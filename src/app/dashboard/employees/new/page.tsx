import { EmployeeForm } from "@/components/employee/employee-form";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { ButtonLink } from "@/components/ui/button";
import { Users } from "lucide-react";
import { departmentChoices } from "@/server/queries";
import { requireAdmin } from "@/lib/auth";

export const metadata = { title: "Add employee — Skyward Vision" };
export const instant = false;

export default async function NewEmployeePage() {
  await requireAdmin();

  const departments = await departmentChoices();

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink href="/dashboard/employees" variant="secondary">
            <Users className="size-4" aria-hidden />
            Employee list
          </ButtonLink>
        }
        breadcrumbs={[
          { href: "/dashboard", label: "Dashboard" },
          { href: "/dashboard/employees", label: "Employees" },
          { label: "Add employee" },
        ]}
        description="Create a persistent employee record. It is stored in the linked Neon database as soon as you save."
        title="Add employee"
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <EmployeeForm cancelHref="/dashboard/employees" departments={departments} />

        <aside className="flex flex-col gap-4">
          <div className="rounded-[12px] border border-line bg-surface p-4 shadow-card">
            <h2 className="text-[13px] font-semibold text-navy">What you need</h2>
            <p className="mt-2 text-xs leading-relaxed text-ink-soft">
              Only the employee code and full name are required. The code is the key that ties a
              record to its attendance history, so keep it stable and unique.
            </p>
          </div>
          <div className="rounded-[12px] border border-line bg-surface p-4 shadow-card">
            <h2 className="text-[13px] font-semibold text-navy">QR code included</h2>
            <p className="mt-2 text-xs leading-relaxed text-ink-soft">
              Saving this form creates the record and issues its credential in the same step, so the
              profile you land on already carries a downloadable QR and a printable card.
            </p>
          </div>
        </aside>
      </div>
    </PageContainer>
  );
}
