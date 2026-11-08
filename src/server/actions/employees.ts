"use server";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { employees } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { recordAudit } from "@/server/audit";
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

/**
 * The names of the columns whose values moved. An employee's email, phone and photograph are
 * personal data, so the history says *that* they changed and never *to what*; the record itself is
 * the authority on the new value.
 */
function changedFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((key) => before[key] !== after[key]);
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

    await recordAudit({
      adminId: admin.id,
      category: "employee",
      action: "employee.created",
      entityType: "employee",
      entityId: created.id,
      summary: `Employee ${created.fullName} added to the roster.`,
      details: { status: result.data.status },
    });

    redirect(`/dashboard/employees/${created.id}?created=1`);
  } catch (error) {
    if (uniqueCodeError(error)) {
      await recordAudit({
        adminId: admin.id,
        category: "employee",
        action: "employee.create_rejected",
        outcome: "failure",
        entityType: "employee",
        entityId: result.data.employeeCode,
        summary: "An employee code was already taken.",
      });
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
        await hideEmployeeFromPublic(id, admin.id);
      }
    }

    const changed = before ? changedFields(before, result.data) : [];
    await recordAudit({
      adminId: admin.id,
      category: "employee",
      action: "employee.updated",
      entityType: "employee",
      entityId: id,
      summary:
        changed.length > 0
          ? `Employee ${updated.fullName} updated: ${changed.join(", ")}.`
          : `Employee ${updated.fullName} saved unchanged.`,
      details: { fields: changed.length > 0 ? changed : ["none"] },
    });
  } catch (error) {
    if (uniqueCodeError(error)) {
      await recordAudit({
        adminId: admin.id,
        category: "employee",
        action: "employee.update_rejected",
        outcome: "failure",
        entityType: "employee",
        entityId: id,
        summary: "That employee code belongs to another record.",
      });
      return { ok: false, errors: { employeeCode: ["That employee code already exists"] } };
    }
    throw error;
  }

  redirect(`/dashboard/employees/${id}?saved=1`);
}

/**
 * Employment status is the only field changed on its own: records are never deleted, so
 * deactivating is how the roster retires someone while keeping their history.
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
    .returning({ id: employees.id, fullName: employees.fullName });

  if (!updated) return { ok: false, message: "That employee no longer exists." };

  await recordAudit({
    adminId: admin.id,
    category: "employee",
    action: status === "active" ? "employee.activated" : "employee.deactivated",
    entityType: "employee",
    entityId: updated.id,
    summary:
      status === "active"
        ? `Employee ${updated.fullName} marked active.`
        : `Employee ${updated.fullName} marked inactive.`,
  });

  // Retiring someone takes their page and directory card down with it; the attendance history and
  // the employee record stay exactly as they were. Activating puts them back on the public side.
  if (status === "inactive") {
    await hideEmployeeFromPublic(id, admin.id);
  } else {
    await listEmployeePublicly(id, updated.fullName, admin.id);
  }

  return { ok: true, message: status === "active" ? "Employee activated." : "Employee deactivated." };
}
