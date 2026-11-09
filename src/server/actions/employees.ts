"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { employees } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { confirmAdminPassword } from "@/server/confirm-password";
import {
  deleteEmployeePermanently,
  readEmployeeDeletionCounts,
} from "@/server/deletion";
import { employeeSchema, fieldErrors, type EmployeeInput } from "@/server/validation";
import { hideEmployeeFromPublic, listEmployeePublicly } from "@/server/profiles";
import { ensureEmployeeSlug, rotateEmployeeSlug } from "@/server/slugs";
import { ensureQrCredential } from "@/server/qr";
import type { FormState } from "@/server/actions/auth";

function formValue(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function parseEmployee(formData: FormData):
  | { data: EmployeeInput }
  | { errors: Record<string, string[]> } {
  const parsed = employeeSchema.safeParse({
    employeeCode: formValue(formData, "employeeCode"),
    fullName: formValue(formData, "fullName"),
    departmentId: formValue(formData, "departmentId"),
    designation: formValue(formData, "designation"),
    email: formValue(formData, "email"),
    phone: formValue(formData, "phone"),
    photoUrl: formValue(formData, "photoUrl"),
    hireDate: formValue(formData, "hireDate"),
    status: formValue(formData, "status") || "active",
  });

  return parsed.success
    ? { data: parsed.data }
    : { errors: fieldErrors(parsed.error.issues) };
}

function uniqueCodeError(error: unknown): boolean {
  // Drizzle wraps driver errors, so the Postgres code sits on the nested cause.
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current === "object" && "code" in current && current.code === "23505") return true;
    if (current instanceof Error && current.message.includes("duplicate key")) return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

async function employeeSnapshot(id: string): Promise<Record<string, unknown> | null> {
  const [row] = await getDb()
    .select({
      employeeCode: employees.employeeCode,
      fullName: employees.fullName,
      departmentId: employees.departmentId,
      designation: employees.designation,
      email: employees.email,
      phone: employees.phone,
      photoUrl: employees.photoUrl,
      hireDate: employees.hireDate,
      status: employees.status,
    })
    .from(employees)
    .where(eq(employees.id, id))
    .limit(1);

  return row ?? null;
}

export async function createEmployeeAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const result = parseEmployee(formData);
  if ("errors" in result) return { ok: false, errors: result.errors };

  try {
    const [created] = await getDb()
      .insert(employees)
      .values(result.data)
      .returning({ id: employees.id, fullName: employees.fullName });

    // Every employee leaves this form with a working credential, so the first card can be
    // printed straight away and no one has to remember to issue one.
    await ensureQrCredential(created.id, admin.id);

    // An active employee is public by default: readable address, published profile, directory
    // card. An inactive record keeps its address but never reaches a visitor.
    if (result.data.status === "active") {
      await listEmployeePublicly(created.id, created.fullName, admin.id);
    } else {
      await ensureEmployeeSlug(created.id, created.fullName);
    }

    redirect(`/dashboard/employees/${created.id}?created=1`);
  } catch (error) {
    if (uniqueCodeError(error)) {
      return { ok: false, errors: { employeeCode: ["That employee code already exists"] } };
    }
    throw error;
  }
}

export async function updateEmployeeAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const id = formValue(formData, "id");
  if (!id) return { ok: false, message: "Missing employee id." };

  const result = parseEmployee(formData);
  if ("errors" in result) return { ok: false, errors: result.errors };

  const before = await employeeSnapshot(id);

  try {
    const [updated] = await getDb()
      .update(employees)
      .set({ ...result.data, updatedAt: new Date() })
      .where(eq(employees.id, id))
      .returning({ fullName: employees.fullName });

    if (!updated) return { ok: false, message: "That employee no longer exists." };

    // A renamed employee gets a new readable address; the old one is retired and redirects, so a
    // URL shared under the previous name keeps working.
    if (before && before.fullName !== result.data.fullName) {
      await rotateEmployeeSlug(id, result.data.fullName);
    }

    if (before && before.status !== result.data.status) {
      if (result.data.status === "active") {
        await listEmployeePublicly(id, updated.fullName, admin.id);
      } else {
        await hideEmployeeFromPublic(id);
      }
    }

  } catch (error) {
    if (uniqueCodeError(error)) {
      return { ok: false, errors: { employeeCode: ["That employee code already exists"] } };
    }
    throw error;
  }

  redirect(`/dashboard/employees/${id}?saved=1`);
}

/**
 * Employment status is the reversible way to retire someone: their record, code and attendance
 * history stay in Neon and only the public side comes down. Use `deleteEmployeeAction` when the
 * data itself has to go.
 */
export async function setEmployeeStatusAction(
  id: string,
  status: "active" | "inactive",
): Promise<FormState> {
  const admin = await requireAdmin();

  if (typeof id !== "string" || id.length === 0) return { ok: false, message: "Missing employee id." }

  const [updated] = await getDb()
    .update(employees)
    .set({ status, updatedAt: new Date() })
    .where(eq(employees.id, id))
    .returning({ fullName: employees.fullName });

  if (!updated) return { ok: false, message: "That employee no longer exists." };

  // Retiring someone takes their page and directory card down with it; the attendance history and
  // the employee record stay exactly as they were. Activating puts them back on the public side.
  if (status === "inactive") {
    await hideEmployeeFromPublic(id);
  } else {
    await listEmployeePublicly(id, updated.fullName, admin.id);
  }

  return { ok: true, message: status === "active" ? "Employee activated." : "Employee deactivated." };
}

/**
 * Removes an employee outright — the record, the attendance history, the QR credential, the public
 * profile and every address they ever answered to. Irreversible, so it demands the password and the
 * employee's full name typed out, and the deletion happens in one transaction only after both pass.
 *
 * The row is read before anything is destroyed: that read proves the person still exists and
 * supplies the name the typed confirmation is checked against.
 */
export async function deleteEmployeeAction(
  id: string,
  password: string,
  confirmName: string,
): Promise<FormState> {
  const admin = await requireAdmin();

  if (typeof id !== "string" || id.length === 0) return { ok: false, message: "Missing employee id." };

  const counts = await readEmployeeDeletionCounts(id);
  if (!counts) return { ok: false, message: "That employee no longer exists." };

  if (confirmName.trim() !== counts.fullName) {
    return {
      ok: false,
      errors: { confirmName: ["Type the employee's full name exactly as it appears above."] },
    };
  }

  const confirmed = await confirmAdminPassword(admin.id, password, "employee.delete");
  if (!confirmed.ok) return { ok: false, errors: { password: [confirmed.message] } };

  await deleteEmployeePermanently(id);

  revalidatePath("/dashboard/employees");

  return { ok: true, message: `${counts.fullName} and all of their data were deleted.` };
}
