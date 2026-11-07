"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { Building2, Pencil, Power, UserRound } from "lucide-react";
import { ActionMenu, type MenuItem } from "@/components/ui/menu";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import {
  createDepartmentAction,
  renameDepartmentAction,
  setDepartmentActiveAction,
} from "@/server/actions/departments";
import type { FormState } from "@/server/actions/auth";

export function CreateDepartmentForm() {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    createDepartmentAction,
    { ok: false },
  );

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      <Field
        className="min-w-0 flex-1 basis-56"
        errors={state.errors?.name}
        htmlFor="departmentName"
        hint="Names are unique. Existing employee assignments are unaffected by changes here."
        label="New department"
        required
      >
        <Input
          autoComplete="off"
          id="departmentName"
          invalid={Boolean(state.errors?.name)}
          name="name"
          placeholder="Engineering"
          required
        />
      </Field>
      <Button disabled={pending} type="submit" variant="primary">
        <Building2 className="size-4" aria-hidden />
        {pending ? "Adding…" : "Add department"}
      </Button>
    </form>
  );
}

type Department = { id: string; name: string; active: boolean; employeeCount: number };

export function DepartmentRowActions({ department }: { department: Department }) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [pending, startTransition] = useTransition();

  const [state, formAction, saving] = useActionState<FormState, FormData>(
    renameDepartmentAction,
    { ok: false },
  );

  const items: MenuItem[] = [
    {
      kind: "link",
      label:
        department.employeeCount === 1 ? "View 1 employee" : `View ${department.employeeCount} employees`,
      href: `/dashboard/employees?department=${department.id}`,
      icon: UserRound,
    },
    {
      kind: "action",
      label: "Rename department",
      icon: Pencil,
      onSelect: () => setRenaming(true),
    },
    {
      kind: "action",
      label: department.active ? "Deactivate" : "Activate",
      icon: Power,
      tone: department.active ? "danger" : "default",
      onSelect: () => setToggling(true),
    },
  ];

  const toggle = () => {
    startTransition(async () => {
      await setDepartmentActiveAction(department.id, !department.active);
      setToggling(false);
      router.refresh();
    });
  };

  return (
    <>
      <ActionMenu items={items} label={`Actions for ${department.name}`} />

      <ConfirmDialog
        description="The new name applies to every employee already assigned to this department."
        footer={null}
        onClose={() => setRenaming(false)}
        open={renaming}
        title={`Rename ${department.name}`}
      >
        <form action={formAction} className="flex flex-col gap-4">
          <input name="id" type="hidden" value={department.id} />
          <Field
            errors={state.errors?.name}
            htmlFor={`rename-${department.id}`}
            label="Department name"
            required
          >
            <Input
              autoComplete="off"
              defaultValue={department.name}
              id={`rename-${department.id}`}
              invalid={Boolean(state.errors?.name)}
              name="name"
              required
            />
          </Field>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button onClick={() => setRenaming(false)} size="sm" variant="secondary">
              Cancel
            </Button>
            <Button disabled={saving} size="sm" type="submit">
              {saving ? "Saving…" : "Save name"}
            </Button>
          </div>
        </form>
      </ConfirmDialog>

      <ConfirmDialog
        description={
          department.active ? (
            <>
              <span className="font-semibold text-navy">{department.name}</span> will stop
              appearing as a choice on the employee form. The {department.employeeCount} employee
              {department.employeeCount === 1 ? "" : "s"} already assigned to it keep their
              department.
            </>
          ) : (
            <>
              <span className="font-semibold text-navy">{department.name}</span> becomes selectable
              again on the employee form.
            </>
          )
        }
        footer={
          <>
            <Button onClick={() => setToggling(false)} size="sm" variant="secondary">
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={toggle}
              size="sm"
              variant={department.active ? "danger" : "primary"}
            >
              {pending ? "Saving…" : department.active ? "Deactivate" : "Activate"}
            </Button>
          </>
        }
        onClose={() => setToggling(false)}
        open={toggling}
        title={department.active ? "Deactivate this department?" : "Activate this department?"}
      />
    </>
  );
}
