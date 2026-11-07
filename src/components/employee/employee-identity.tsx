import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import type { EmployeeRecord } from "@/server/queries";

/** The name + code pairing used in tables, cards and detail headers, linked to the record. */
export function EmployeeIdentity({
  employee,
  size = "md",
  href,
  meta,
  showCode = true,
}: {
  employee: Pick<EmployeeRecord, "id" | "fullName" | "employeeCode" | "photoUrl">;
  size?: "sm" | "md" | "lg";
  href?: string | null;
  meta?: string;
  /** Tables that already carry a dedicated code column set this to false. */
  showCode?: boolean;
}) {
  const link = href === null ? false : href ?? `/dashboard/employees/${employee.id}`;

  const secondary = showCode
    ? `${employee.employeeCode}${meta ? ` · ${meta}` : ""}`
    : (meta ?? "");

  const text = (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-semibold text-navy">{employee.fullName}</span>
      {secondary ? (
        <span className="numeric mt-0.5 block truncate text-xs text-ink-soft">{secondary}</span>
      ) : null}
    </span>
  );
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size={size} />
      {link ? (
        <Link
          className="flex min-w-0 flex-1 flex-col rounded transition-colors hover:text-cyan-deep"
          href={link}
        >
          {text}
        </Link>
      ) : (
        text
      )}
    </div>
  );
}
