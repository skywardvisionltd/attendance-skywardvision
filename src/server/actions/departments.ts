"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { departments } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { confirmAdminPassword } from "@/server/confirm-password";
import { deleteDepartment } from "@/server/deletion";
import { departmentSchema, fieldErrors } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

export async function createDepartmentAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireAdmin();

  const parsed = departmentSchema.safeParse({
    name: String(formData.get("name") ?? ""),
  });

  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  try {
    await getDb().insert(departments).values({ name: parsed.data.name });
  } catch (error) {
    if (isDuplicate(error)) {
      return { ok: false, errors: { name: ["That department already exists"] } };
    }
    throw error;
  }

  redirect("/dashboard/departments?created=1");
}

export async function renameDepartmentAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireAdmin();

  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, message: "Missing department id." };

  const parsed = departmentSchema.safeParse({ name: String(formData.get("name") ?? "") });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  try {
    const updated = await getDb()
      .update(departments)
      .set({ name: parsed.data.name, updatedAt: new Date() })
      .where(eq(departments.id, id))
      .returning({ id: departments.id });

    if (updated.length === 0) return { ok: false, message: "That department no longer exists." };
  } catch (error) {
    if (isDuplicate(error)) {
      return { ok: false, errors: { name: ["That department already exists"] } };
    }
    throw error;
  }

  redirect("/dashboard/departments?saved=1");
}

export async function setDepartmentActiveAction(
  id: string,
  active: boolean,
): Promise<FormState> {
  await requireAdmin();

  if (typeof id !== "string" || id.length === 0) {
    return { ok: false, message: "Missing department id." };
  }

  const [updated] = await getDb()
    .update(departments)
    .set({ active, updatedAt: new Date() })
    .where(eq(departments.id, id))
    .returning({ id: departments.id });

  if (!updated) return { ok: false, message: "That department no longer exists." };

  return { ok: true, message: active ? "Department activated." : "Department deactivated." };
}

function isDuplicate(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current === "object" && "code" in current && current.code === "23505") return true;
    if (current instanceof Error && current.message.includes("duplicate key")) return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

/**
 * Deletes a department. Nobody is removed with it: `employees.department_id` is
 * `ON DELETE SET NULL`, so the people simply become unassigned and every screen then reports them
 * as "Untitled". The assignment itself is the only thing lost, which is why this still costs a
 * password — the department cannot be recreated with the same membership.
 */
export async function deleteDepartmentAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, message: "Missing department id." };

  const [department] = await getDb()
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(eq(departments.id, id))
    .limit(1);

  if (!department) return { ok: false, message: "That department no longer exists." };

  const confirmed = await confirmAdminPassword(
    admin.id,
    String(formData.get("password") ?? ""),
    "department.delete",
  );

  if (!confirmed.ok) return { ok: false, errors: { password: [confirmed.message] } };

  await deleteDepartment(department.id);
  revalidatePath("/dashboard/departments");
  revalidatePath("/dashboard/employees");

  redirect("/dashboard/departments?deleted=1");
}
