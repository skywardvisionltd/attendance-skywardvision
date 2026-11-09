import Link from "next/link";
import { Mail, Phone } from "lucide-react";
import { EmployeeActions } from "@/components/employee/employee-actions";
import { EmployeeIdentity } from "@/components/employee/employee-identity";
import { StatusBadge } from "@/components/ui/badge";
import { formatCalendarDate } from "@/lib/time";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import type { EmployeeRecord } from "@/server/queries";

/**
 * Phones get a card instead of a squeezed table: the identity block leads, the details
 * that matter follow, and the action menu stays a comfortable tap target.
 */
export function EmployeeCard({ employee }: { employee: EmployeeRecord }) {
  return (
    <article className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <EmployeeIdentity employee={employee} size="md" />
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

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge active={employee.status === "active"} />
        {employee.departmentName ? (
          <span className="truncate text-xs font-medium text-ink-soft">{employee.departmentName}</span>
        ) : (
          <span className="text-xs text-ink-faint">{UNTITLED_DEPARTMENT}</span>
        )}
      </div>

      <dl className="grid gap-2 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-ink-faint">Designation</dt>
          <dd className="min-w-0 truncate text-right text-ink">
            {employee.designation ?? <span className="text-ink-faint">Not set</span>}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-ink-faint">Hire date</dt>
          <dd className="numeric text-right text-ink">
            {employee.hireDate ? formatCalendarDate(employee.hireDate) : "Not set"}
          </dd>
        </div>
        {employee.email || employee.phone ? (
          <div className="flex flex-wrap items-center justify-end gap-3 pt-0.5">
            {employee.email ? (
              <Link
                className="inline-flex min-h-9 min-w-0 max-w-full items-center gap-1.5 text-xs font-medium text-cyan-deep transition-colors hover:text-cyan-press"
                href={`mailto:${employee.email}`}
              >
                <Mail className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{employee.email}</span>
              </Link>
            ) : null}
            {employee.phone ? (
              <Link
                className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-ink transition-colors hover:text-navy"
                href={`tel:${employee.phone.replace(/[^\d+]/g, "")}`}
              >
                <Phone className="size-3.5 shrink-0" aria-hidden />
                {employee.phone}
              </Link>
            ) : null}
          </div>
        ) : null}
      </dl>
    </article>
  );
}
