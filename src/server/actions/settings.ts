"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { companySettings } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { recordAudit } from "@/server/audit";
import { getSettings, type Settings } from "@/server/queries/settings";
import { fieldErrors, settingsSchema } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

/**
 * The company clock and the working week are what every late flag and report window is measured
 * against, so a change here belongs in the history — with the old and new values. None of it is
 * personal data, and "timezone changed" without saying from what would be useless to read later.
 */
export async function updateSettingsAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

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

  const before = await getSettings();

  // The settings row is a singleton: update id 1 rather than ever creating a second one.
  await getDb()
    .insert(companySettings)
    .values({ id: 1, ...parsed.data })
    .onConflictDoUpdate({
      target: companySettings.id,
      set: { ...parsed.data, updatedAt: new Date() },
    });

  const after = await getSettings();
  const changed = diff(before, after);

  await recordAudit({
    adminId: admin.id,
    category: "settings",
    action: "settings.updated",
    entityType: "company_settings",
    entityId: "1",
    summary:
      changed.length > 0
        ? `Company settings updated: ${changed.join(", ")}.`
        : "Company settings saved unchanged.",
    details: { changes: changed.length > 0 ? changed : ["none"] },
  });

  redirect("/dashboard/settings?saved=1");
}

function diff(before: Settings, after: Settings): string[] {
  const flat = (settings: Settings) =>
    Object.fromEntries(
      Object.entries(settings).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.join(",") : String(value),
      ]),
    );

  const from = flat(before);
  const to = flat(after);
  return Object.keys(to)
    .filter((key) => from[key] !== to[key])
    .map((key) => `${key}: ${from[key]} → ${to[key]}`);
}
