"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import {
  disableDirectory,
  enableDirectory,
  regenerateDirectoryLink,
  revokeDirectoryLink,
  saveDirectoryDescription,
  setDirectoryPassword,
} from "@/server/directory";
import {
  directorySettingsSchema,
  fieldErrors,
  sharePasswordSchema,
} from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

/**
 * The directory is one company-wide switch, so every write here affects the same handful of
 * screens. Like the profile actions, none of these return the share URL — the page re-reads it and
 * renders it for the signed-in admin.
 */
function revalidateDirectory() {
  revalidatePath("/dashboard/directory");
  revalidatePath("/dashboard/public-profiles");
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export async function enableDirectoryAction(): Promise<FormState> {
  const admin = await requireAdmin();

  const { linkCreated } = await enableDirectory(admin.id);
  revalidateDirectory();

  return {
    ok: true,
    message: linkCreated
      ? "Directory opened. A share link was generated and is shown above."
      : "Directory opened. The existing share link works again.",
  };
}

export async function disableDirectoryAction(): Promise<FormState> {
  const admin = await requireAdmin();

  await disableDirectory(admin.id);
  revalidateDirectory();

  return {
    ok: true,
    message: "Directory closed. Visitors at the same address now see a closed notice.",
  };
}

export async function regenerateDirectoryLinkAction(): Promise<FormState> {
  const admin = await requireAdmin();

  await regenerateDirectoryLink(admin.id);
  revalidateDirectory();

  return {
    ok: true,
    message: "New link generated and shown above. The previous address no longer opens.",
  };
}

export async function revokeDirectoryLinkAction(): Promise<FormState> {
  const admin = await requireAdmin();

  const hadLink = await revokeDirectoryLink(admin.id);
  revalidateDirectory();

  return {
    ok: true,
    message: hadLink
      ? "Link revoked. Old addresses are turned away until a new one is generated."
      : "No link was on file to revoke.",
  };
}

export async function setDirectoryPasswordAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const intent = formData.get("intent");
  if (intent === "remove") {
    await setDirectoryPassword(admin.id, null);
    revalidateDirectory();
    return { ok: true, message: "Password protection removed from the directory link." };
  }

  const password = sharePasswordSchema.safeParse({ password: text(formData, "password") });
  if (!password.success) return { ok: false, errors: fieldErrors(password.error.issues) };

  await setDirectoryPassword(admin.id, password.data.password);
  revalidateDirectory();

  return { ok: true, message: "Password set. Visitors now need it to open the directory." };
}

export async function saveDirectoryDescriptionAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = directorySettingsSchema.safeParse({ description: text(formData, "description") });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  await saveDirectoryDescription(admin.id, parsed.data.description);
  revalidateDirectory();

  return { ok: true, message: parsed.data.description ? "Introduction saved." : "Introduction cleared." };
}
