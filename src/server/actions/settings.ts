"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { companySettings } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { confirmAdminPassword } from "@/server/confirm-password";
import { readResetTally, resetCompanyData } from "@/server/deletion";
import { fieldErrors, settingsSchema } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

/**
 * Saves the company clock and the working week, which is what every late flag and report window is
 * measured against. None of it is personal data.
 */
export async function updateSettingsAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireAdmin();

  const parsed = settingsSchema.safeParse({
    companyName: String(formData.get("companyName") ?? ""),
    timezone: String(formData.get("timezone") ?? ""),
    standardCheckIn: String(formData.get("standardCheckIn") ?? ""),
    standardCheckOut: String(formData.get("standardCheckOut") ?? ""),
    lateGraceMinutes: String(formData.get("lateGraceMinutes") ?? ""),
    workingDays: formData
      .getAll("workingDays")
      .filter((value): value is string => typeof value === "string"),
  });

  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  // The settings row is a singleton: update id 1 rather than ever creating a second one.
  await getDb()
    .insert(companySettings)
    .values({ id: 1, ...parsed.data })
    .onConflictDoUpdate({
      target: companySettings.id,
      set: { ...parsed.data, updatedAt: new Date() },
    });

  redirect("/dashboard/settings?saved=1");
}

/**
 * The typed half of the reset dialog. The password is only length-checked here — it is verified
 * against the stored hash by `confirmAdminPassword`, and nothing about it is kept either way.
 */
const resetConfirmSchema = z.object({
  password: z.string().min(1, "Enter your password to confirm this action.").max(200),
  confirmWord: z.string().trim().max(16, "That is not the word."),
});

/**
 * Empties the company in one transaction: roster, departments, attendance, QR credentials, public
 * profiles, their addresses and every share link. The administrator account, these company settings
 * and the directory configuration row are deliberately left alone — without them there would be no
 * way back in.
 *
 * Two independent gates run before a single row is destroyed, in the cheap-first order: the typed
 * word, then the throttled password check.
 */
export async function resetSiteAction(
  password: string,
  confirmWord: string,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = resetConfirmSchema.safeParse({ password, confirmWord });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  if (parsed.data.confirmWord !== "RESET") {
    return {
      ok: false,
      errors: { confirmWord: ["Type RESET in capital letters, exactly as shown."] },
    };
  }

  const tally = await readResetTally();
  if (!tally) return { ok: false, message: "The current records could not be counted. Nothing was removed." };

  const total =
    tally.employees + tally.departments + tally.attendanceSessions + tally.attendanceEvents +
    tally.credentials + tally.profiles + tally.addresses + tally.links;

  if (total === 0) {
    return {
      ok: false,
      message: "There is nothing to reset — the database already holds no employees, departments or attendance.",
    };
  }

  const confirmed = await confirmAdminPassword(admin.id, parsed.data.password, "site.reset");
  if (!confirmed.ok) return { ok: false, errors: { password: [confirmed.message] } };

  await resetCompanyData();

  revalidatePath("/dashboard", "layout");
  revalidatePath("/");

  return { ok: true, message: "The site was reset. Your account and these settings were kept." };
}
