"use client";

import { useActionState, useState } from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormActions, Input, Select } from "@/components/ui/field";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { Avatar } from "@/components/ui/avatar";
import { createEmployeeAction, updateEmployeeAction } from "@/server/actions/employees";
import type { FormState } from "@/server/actions/auth";

export type EmployeeDepartmentOption = { value: string; label: string };

export type EmployeeDraft = {
  id?: string;
  employeeCode: string;
  fullName: string;
  departmentId: string;
  designation: string;
  email: string;
  phone: string;
  photoUrl: string;
  hireDate: string;
  status: "active" | "inactive";
};

/**
 * The photograph is a referenced URL, not an upload: this stack has no object storage, and the
 * plan explicitly rules out adding one. A broken link falls back to the initials avatar where
 * ever it is rendered, so a bad address never leaves an empty frame on screen.
 */
export function EmployeeForm({
  departments,
  employee,
  cancelHref,
}: {
  departments: EmployeeDepartmentOption[];
  employee?: EmployeeDraft;
  cancelHref: string;
}) {
  const isEdit = Boolean(employee?.id);
  const action = isEdit ? updateEmployeeAction : createEmployeeAction;
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {
    ok: false,
  });

  const errors = state.errors ?? {};
  const [photoUrl, setPhotoUrl] = useState(employee?.photoUrl ?? "");

  return (
    <form action={formAction} className="flex flex-col gap-5">
      {isEdit ? <input name="id" type="hidden" value={employee?.id} /> : null}

      <Card>
        <CardHeader
          description="Identity as it appears on the roster and on future QR cards."
          title="Employee information"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            errors={errors.employeeCode}
            hint="Letters, numbers, dot, dash or underscore. Must stay unique."
            htmlFor="employeeCode"
            label="Employee code"
            required
          >
            <Input
              autoComplete="off"
              defaultValue={employee?.employeeCode}
              id="employeeCode"
              invalid={Boolean(errors.employeeCode)}
              name="employeeCode"
              placeholder="SV-0142"
              required
            />
          </Field>

          <Field errors={errors.fullName} htmlFor="fullName" label="Full name" required>
            <Input
              autoComplete="name"
              defaultValue={employee?.fullName}
              id="fullName"
              invalid={Boolean(errors.fullName)}
              name="fullName"
              placeholder="Ayesha Khan"
              required
            />
          </Field>

          <Field
            errors={errors.departmentId}
            hint="Manage the list of departments from the Departments page."
            htmlFor="departmentId"
            label="Department"
          >
            <Select
              defaultValue={employee?.departmentId ?? ""}
              id="departmentId"
              invalid={Boolean(errors.departmentId)}
              name="departmentId"
            >
              <option value="">{UNTITLED_DEPARTMENT}</option>
              {departments.map((department) => (
                <option key={department.value} value={department.value}>
                  {department.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field errors={errors.designation} htmlFor="designation" label="Designation">
            <Input
              defaultValue={employee?.designation ?? ""}
              id="designation"
              invalid={Boolean(errors.designation)}
              name="designation"
              placeholder="Software Engineer"
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          description="Kept inside the admin portal — this is never published to a public profile."
          title="Contact"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            errors={errors.email}
            hint="Stored lowercase for consistent matching."
            htmlFor="email"
            label="Email"
          >
            <Input
              autoComplete="off"
              defaultValue={employee?.email ?? ""}
              id="email"
              invalid={Boolean(errors.email)}
              name="email"
              placeholder="name@skywardvision.test"
              type="email"
            />
          </Field>

          <Field errors={errors.phone} htmlFor="phone" label="Phone">
            <Input
              autoComplete="off"
              defaultValue={employee?.phone ?? ""}
              id="phone"
              invalid={Boolean(errors.phone)}
              name="phone"
              placeholder="+92 300 0000000"
              type="tel"
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          description="The application stores the address only — it never uploads or hosts the image."
          title="Profile photograph"
        />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <Field
            className="min-w-0 flex-1"
            errors={errors.photoUrl}
            hint="Direct link to an image, starting with https://. Leave blank to use the initials avatar."
            htmlFor="photoUrl"
            label="Profile image URL"
          >
            <Input
              autoComplete="off"
              id="photoUrl"
              invalid={Boolean(errors.photoUrl)}
              name="photoUrl"
              onChange={(event) => setPhotoUrl(event.currentTarget.value)}
              placeholder="https://cdn.example.com/team/ayesha.jpg"
              spellCheck={false}
              type="url"
              value={photoUrl}
            />
          </Field>

          <div className="flex shrink-0 items-center gap-3 rounded-[8px] border border-line bg-canvas px-3.5 py-3 sm:mt-6">
            <Avatar name={employee?.fullName || "New Employee"} photoUrl={photoUrl} size="lg" />
            <p className="max-w-[14rem] text-xs leading-relaxed text-ink-soft">
              {photoUrl.trim()
                ? "Preview of the linked image. If the address is unreachable, the initials avatar " +
                  "is shown instead everywhere this employee appears."
                : "No image linked yet, so the initials avatar is used across the roster, scanner " +
                  "and cards."}
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader description="Employment record and attendance availability." title="Employment" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            errors={errors.hireDate}
            hint="Stored as a calendar date, so it never shifts with the timezone."
            htmlFor="hireDate"
            label="Hire date"
          >
            <Input
              defaultValue={employee?.hireDate ?? ""}
              id="hireDate"
              invalid={Boolean(errors.hireDate)}
              name="hireDate"
              type="date"
            />
          </Field>

          <Field
            errors={errors.status}
            hint="Deactivating keeps the record and its history."
            htmlFor="status"
            label="Employment status"
            required
          >
            <Select
              defaultValue={employee?.status ?? "active"}
              id="status"
              invalid={Boolean(errors.status)}
              name="status"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </Field>
        </div>
      </Card>

      {state.message ? (
        <p
          className="rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy"
          role="alert"
        >
          {state.message}
        </p>
      ) : null}

      <FormActions cancelHref={cancelHref}>
        <Button disabled={pending} type="submit">
          <Save className="size-4" aria-hidden />
          {pending ? "Saving…" : isEdit ? "Save changes" : "Create employee"}
        </Button>
      </FormActions>
    </form>
  );
}
