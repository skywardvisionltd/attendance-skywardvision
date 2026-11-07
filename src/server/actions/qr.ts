"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { issueQrCredential, revokeQrCredential } from "@/server/qr";
import { employeeRefSchema, fieldErrors } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

function revalidateEmployee(employeeId: string) {
  revalidatePath(`/dashboard/employees/${employeeId}`);
  revalidatePath("/dashboard/employees");
}

function readEmployeeId(formData: FormData): string {
  const value = formData.get("employeeId");
  return typeof value === "string" ? value : "";
}

/**
 * Issues a fresh credential and retires the previous one in the same statement, so an old card
 * stops working the moment the new one exists. The secret itself never reaches this file's
 * caller — only the fact that a credential now exists.
 */
export async function regenerateQrAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = employeeRefSchema.safeParse({ employeeId: readEmployeeId(formData) });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  await issueQrCredential(parsed.data.employeeId, admin.id);
  revalidateEmployee(parsed.data.employeeId);

  return { ok: true, message: "New QR credential issued. The previous code no longer works." };
}

/**
 * Retires the live credential without issuing a replacement: the card stops being accepted and
 * the history is kept, which is what "revoke" has to mean for an audit trail.
 */
export async function revokeQrAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = employeeRefSchema.safeParse({ employeeId: readEmployeeId(formData) });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  const { retired } = await revokeQrCredential(parsed.data.employeeId, admin.id);
  revalidateEmployee(parsed.data.employeeId);

  return {
    ok: retired > 0,
    message:
      retired > 0
        ? "QR credential revoked. Scans of that card are now rejected."
        : "There was no active credential to revoke.",
  };
}
