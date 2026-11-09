"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { plural } from "@/lib/plural";
import { confirmAdminPassword } from "@/server/confirm-password";
import { deleteAttendanceBetween } from "@/server/deletion";
import type { FormState } from "@/server/actions/auth";

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;
const RANGE_CAP_DAYS = 366;

/**
 * Deletes the attendance behind the reports screen for one date window — the rows every figure on
 * that page is computed from. There is no separate reports table, so this is what "clearing a
 * report" honestly means, and it is why the password is checked first: the same window on the
 * attendance screen would show the same loss.
 *
 * Only the dates are honoured: the person and department filters on the page narrow what the admin
 * *sees*, never what this removes, so every employee's attendance in the window goes. The control
 * says so on its face. Employees, departments, credentials and settings are untouched.
 */
export async function deleteReportRangeAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const from = String(formData.get("from") ?? "");
  const to = String(formData.get("to") ?? "");

  if (!CALENDAR_DAY.test(from) || !CALENDAR_DAY.test(to)) {
    return { ok: false, message: "The report range could not be read. Reload the page and try again." };
  }
  if (from > to) {
    return { ok: false, message: "The range starts after it ends." };
  }
  // A window wider than a year is almost always a stale URL rather than an intention, and this is
  // not an action worth getting right by accident. Counted in days, because two calendar years can
  // be 366 days apart and one of them should still be clearable.
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return { ok: false, message: "The report range is not a real pair of dates." };
  }
  if ((end - start) / 86_400_000 > RANGE_CAP_DAYS) {
    return { ok: false, message: "Refusing to clear more than a year at once. Narrow the range." };
  }

  const confirmed = await confirmAdminPassword(
    admin.id,
    String(formData.get("password") ?? ""),
    "attendance.delete_range",
  );
  if (!confirmed.ok) {
    return { ok: false, errors: { password: [confirmed.message] } };
  }

  const days = await deleteAttendanceBetween(from, to);

  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/attendance");
  revalidatePath("/dashboard");

  return {
    ok: true,
    message: `${plural(days, "attendance day")} deleted from this range.`,
  };
}
