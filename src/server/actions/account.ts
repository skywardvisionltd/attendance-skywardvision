"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createSession } from "@/lib/session";
import { changePassword, updateAccount } from "@/server/account";
import {
  accountSchema,
  fieldErrors,
  passwordChangeSchema,
  type FieldErrors,
} from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

const ACCOUNT_PATH = "/dashboard/settings/account";

/**
 * Both account forms prove ownership with the current password: the email change has no
 * verification step in this architecture, so the password is the only confirmation available.
 */
export async function updateAccountAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = accountSchema.safeParse({
    username: formData.get("username") ?? "",
    fullName: formData.get("fullName") ?? "",
    email: formData.get("email") ?? "",
  });

  const currentPassword = String(formData.get("currentPassword") ?? "");
  const errors: FieldErrors = parsed.success ? {} : fieldErrors(parsed.error.issues);
  if (!currentPassword) {
    errors.currentPassword = ["Confirm your current password to save account changes."];
  }

  if (!parsed.success || Object.keys(errors).length > 0) return { ok: false, errors };

  const result = await updateAccount(admin.id, currentPassword, parsed.data);
  if (!result.ok) return { ok: false, errors: result.errors, message: result.message };

  // The version just moved, so this browser is re-sealed onto the new one and stays signed in.
  await createSession(admin.id, result.sessionVersion);
  revalidatePath(ACCOUNT_PATH);
  redirect(`${ACCOUNT_PATH}?saved=profile`);
}

export async function changePasswordAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = passwordChangeSchema.safeParse({
    currentPassword: formData.get("currentPassword") ?? "",
    newPassword: formData.get("newPassword") ?? "",
    confirmPassword: formData.get("confirmPassword") ?? "",
  });

  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  const result = await changePassword(admin.id, parsed.data);
  if (!result.ok) return { ok: false, errors: result.errors, message: result.message };

  await createSession(admin.id, result.sessionVersion);
  revalidatePath(ACCOUNT_PATH);
  redirect(`${ACCOUNT_PATH}?saved=password`);
}
