"use server";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { departments } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { recordAudit } from "@/server/audit";
import { departmentSchema, fieldErrors } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

export async function createDepartmentAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = departmentSchema.safeParse({
    name: String(formData.get("name") ?? ""),
  });

  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  try {
    const [created] = await getDb()
      .insert(departments)
      .values({ name: parsed.data.name })
      .returning({ id: departments.id });

    await recordAudit({
      adminId: admin.id,
      category: "department",
      action: "department.created",
      entityType: "department",
      entityId: created.id,
      summary: `Department “${parsed.data.name}” created.`,
    });
  } catch (error) {
    if (isDuplicate(error)) {
      await recordAudit({
        adminId: admin.id,
        category: "department",
        action: "department.create_rejected",
        outcome: "failure",
        entityType: "department",
        entityId: parsed.data.name,
        summary: `A department named “${parsed.data.name}” already existed.`,
      });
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
  const admin = await requireAdmin();

  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, message: "Missing department id." };

  const parsed = departmentSchema.safeParse({ name: String(formData.get("name") ?? "") });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  const [before] = await getDb()
    .select({ name: departments.name })
    .from(departments)
    .where(eq(departments.id, id))
    .limit(1);

  try {
    const updated = await getDb()
      .update(departments)
      .set({ name: parsed.data.name, updatedAt: new Date() })
      .where(eq(departments.id, id))
      .returning({ id: departments.id });

    if (updated.length === 0) return { ok: false, message: "That department no longer exists." };

    await recordAudit({
      adminId: admin.id,
      category: "department",
      action: "department.renamed",
      entityType: "department",
      entityId: updated[0].id,
      summary: `Department renamed from “${before?.name ?? "unknown"}” to “${parsed.data.name}”.`,
      details: { from: before?.name ?? null, to: parsed.data.name },
    });
  } catch (error) {
    if (isDuplicate(error)) {
      await recordAudit({
        adminId: admin.id,
        category: "department",
        action: "department.rename_rejected",
        outcome: "failure",
        entityType: "department",
        entityId: id,
        summary: `Another department already uses the name “${parsed.data.name}”.`,
      });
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
  const admin = await requireAdmin();

  if (typeof id !== "string" || id.length === 0) {
    return { ok: false, message: "Missing department id." };
  }

  const [updated] = await getDb()
    .update(departments)
    .set({ active, updatedAt: new Date() })
    .where(eq(departments.id, id))
    .returning({ id: departments.id, name: departments.name });

  if (!updated) return { ok: false, message: "That department no longer exists." };

  await recordAudit({
    adminId: admin.id,
    category: "department",
    action: active ? "department.activated" : "department.deactivated",
    entityType: "department",
    entityId: updated.id,
    summary: `Department “${updated.name}” ${active ? "activated" : "deactivated"}.`,
  });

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
