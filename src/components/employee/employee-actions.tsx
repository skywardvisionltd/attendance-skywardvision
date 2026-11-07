"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Power, UserRound } from "lucide-react";
import { ActionMenu, type MenuItem } from "@/components/ui/menu";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { setEmployeeStatusAction } from "@/server/actions/employees";

type Employee = {
  id: string;
  fullName: string;
  employeeCode: string;
  status: "active" | "inactive";
};

/**
 * Status changes are the only destructive-feeling action in the app, and they are not
 * destructive: the record and its attendance history stay in Neon. The confirmation is
 * there so a tap on a phone cannot silently retire someone.
 */
export function EmployeeActions({
  employee,
  menuLabel,
}: {
  employee: Employee;
  menuLabel?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<null | "active" | "inactive">(null);
  const [pending, startTransition] = useTransition();

  const next = employee.status === "active" ? "inactive" : "active";

  const run = () => {
    if (!confirming) return;
    const status = confirming;
    startTransition(async () => {
      await setEmployeeStatusAction(employee.id, status);
      setConfirming(null);
      router.refresh();
    });
  };

  const items: MenuItem[] = [
    {
      kind: "link",
      label: "View profile",
      href: `/dashboard/employees/${employee.id}`,
      icon: UserRound,
    },
    {
      kind: "link",
      label: "Edit details",
      href: `/dashboard/employees/${employee.id}/edit`,
      icon: Pencil,
    },
    {
      kind: "action",
      label: next === "active" ? "Activate employee" : "Deactivate employee",
      icon: Power,
      tone: next === "inactive" ? "danger" : "default",
      onSelect: () => setConfirming(next),
    },
  ];

  return (
    <>
      <ActionMenu items={items} label={menuLabel ?? `Actions for ${employee.fullName}`} />

      <ConfirmDialog
        description={
          next === "inactive" ? (
            <>
              <span className="font-semibold text-navy">{employee.fullName}</span> will be marked
              inactive. Their record, employee code and attendance history stay in the database.
            </>
          ) : (
            <>
              <span className="font-semibold text-navy">{employee.fullName}</span> will be marked
              active again, with the same record and history.
            </>
          )
        }
        footer={
          <>
            <Button onClick={() => setConfirming(null)} size="sm" variant="secondary">
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={run}
              size="sm"
              variant={next === "inactive" ? "danger" : "primary"}
            >
              {pending ? "Saving…" : next === "inactive" ? "Deactivate" : "Activate"}
            </Button>
          </>
        }
        onClose={() => setConfirming(null)}
        open={confirming !== null}
        title={next === "inactive" ? "Deactivate this employee?" : "Activate this employee?"}
      />
    </>
  );
}
