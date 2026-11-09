"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Power, Trash2, UserRound } from "lucide-react";
import { ActionMenu, type MenuItem } from "@/components/ui/menu";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import {
  deleteEmployeeAction,
  setEmployeeStatusAction,
} from "@/server/actions/employees";

type Employee = {
  id: string;
  fullName: string;
  employeeCode: string;
  status: "active" | "inactive";
};

/**
 * Deactivating is reversible and keeps everything; deleting is the one action here that cannot be
 * undone, so it asks for the employee's full name typed out *and* the administrator password, and
 * the password check happens server-side before a single row is touched.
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
  const [deleting, setDeleting] = useState(false);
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
    {
      kind: "action",
      label: "Delete employee",
      icon: Trash2,
      tone: "danger",
      onSelect: () => setDeleting(true),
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

      <DeleteEmployeeDialog
        employee={employee}
        onClose={() => setDeleting(false)}
        open={deleting}
      />
    </>
  );
}

function DeleteEmployeeDialog({
  employee,
  onClose,
  open,
}: {
  employee: Employee;
  onClose: () => void;
  open: boolean;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);

    startTransition(async () => {
      const result = await deleteEmployeeAction(
        employee.id,
        String(data.get("password") ?? ""),
        String(data.get("confirmName") ?? ""),
      );

      if (result?.ok === false) {
        setMessage(
          result.errors?.password?.[0] ??
            result.errors?.confirmName?.[0] ??
            result.message ??
            "The employee was not deleted.",
        );
        return;
      }

      onClose();
      router.push("/dashboard/employees?deleted=1");
      router.refresh();
    });
  };

  return (
    <ConfirmDialog
      description={
        <>
          Deleting <span className="font-semibold text-navy">{employee.fullName}</span> (
          <span className="numeric">{employee.employeeCode}</span>) removes the employee record and
          everything attached to it: attendance history, the QR credential, the face registration
          and its template, the public profile, the profile card and every public address. There is
          no undo, and no archive to restore from.
        </>
      }
      footer={null}
      onClose={onClose}
      open={open}
      title="Delete this employee permanently?"
    >
      <form
        action={submit}
        className="flex flex-col gap-4"
        onSubmit={(event) => event.preventDefault()}
        ref={formRef}
      >
        <Field
          errors={message && !pending ? [message] : undefined}
          htmlFor={`confirm-name-${employee.id}`}
          label={`Type the full name to confirm: ${employee.fullName}`}
          required
        >
          <Input
            autoComplete="off"
            id={`confirm-name-${employee.id}`}
            name="confirmName"
            placeholder={employee.fullName}
          />
        </Field>

        <Field
          htmlFor={`confirm-password-${employee.id}`}
          label="Your password"
          hint="Checked before anything is removed."
          required
        >
          <Input
            autoComplete="current-password"
            id={`confirm-password-${employee.id}`}
            name="password"
            type="password"
          />
        </Field>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button disabled={pending} onClick={onClose} size="sm" variant="secondary">
            Cancel
          </Button>
          <Button disabled={pending} onClick={submit} size="sm" variant="danger">
            {pending ? "Deleting…" : "Delete permanently"}
          </Button>
        </div>
      </form>
    </ConfirmDialog>
  );
}
