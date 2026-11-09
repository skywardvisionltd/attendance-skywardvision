"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { companySettings, employeeFaceProfiles } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { companyDayOf, formatInstant } from "@/lib/time";
import { openMatchTicket } from "@/lib/face-ticket";
import { confirmAdminPassword } from "@/server/confirm-password";
import { removeFaceRegistration } from "@/server/deletion";
import { logInfo, logWarn } from "@/server/log";
import { markCheckIn, markCheckOut } from "@/server/attendance";
import { getOpenSession } from "@/server/queries/attendance";
import { getSettings } from "@/server/queries/settings";
import { setFaceRegistrationActive } from "@/server/faces";
import {
  faceApprovalSchema,
  faceProfileRefSchema,
  faceSettingsSchema,
  fieldErrors,
} from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

export type FaceFormState = FormState & { profileId?: string };

/**
 * The browser-facing writes around face recognition: approve, enable, delete, configure.
 *
 * Recognition itself and enrollment capture are not here. They take a camera frame, so they are
 * route handlers under `/api/face/*` and their logic lives in `src/server/face-capture.ts`; a
 * server action cannot receive image bytes without the browser first turning them into something
 * else. What this file keeps is every decision that is *not* about pixels — and none of them takes
 * a biometric conclusion on the browser's word.
 */

export type FaceApprovalState = FormState & {
  detail?: string;
  employeeName?: string;
  employeeCode?: string;
  action?: "check_in" | "check_out";
};

function revalidateFace(employeeId?: string) {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/attendance");
  revalidatePath("/dashboard/reports");
  revalidatePath("/dashboard/face-scanner");
  if (employeeId) revalidatePath(`/dashboard/attendance/employees/${employeeId}`);
}

/**
 * The face scanner's approval step, and the only way a face match becomes attendance. The ticket is
 * re-opened under the server's own key, the registration it names is re-checked for still being
 * live, and only then is the existing attendance layer asked to write — with `source = 'face'`.
 *
 * Everything the QR path refuses, this refuses too, because it is the same `markCheckIn` /
 * `markCheckOut`: a second check-in is stopped by the unique index on (employee, work date) rather
 * than by a disabled button.
 */
export async function approveFaceAttendanceAction(
  _previous: FaceApprovalState,
  formData: FormData,
): Promise<FaceApprovalState> {
  const admin = await requireAdmin();

  const parsed = faceApprovalSchema.safeParse({
    ticket: formData.get("ticket") ?? "",
    action: formData.get("action") ?? "",
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: "That recognition result is no longer usable. Look at the camera again.",
    };
  }

  const ticket = openMatchTicket(parsed.data.ticket);
  if (!ticket) {
    logWarn("face.ticket_rejected", { adminId: admin.id });
    return { ok: false, message: "That recognition result expired. Nothing was recorded." };
  }

  // The template this match was decided against has to still be on file and still be registered.
  const [live] = await getDb()
    .select({ profileId: employeeFaceProfiles.id })
    .from(employeeFaceProfiles)
    .where(
      and(
        eq(employeeFaceProfiles.id, ticket.profileId),
        eq(employeeFaceProfiles.employeeId, ticket.employeeId),
        eq(employeeFaceProfiles.status, "registered"),
      ),
    )
    .limit(1);

  if (!live) {
    logWarn("face.registration_not_live", { profileId: ticket.profileId });
    return {
      ok: false,
      message: "That face registration is no longer active, so nothing was recorded.",
    };
  }

  const settings = await getSettings();
  const now = new Date();
  const workDate = companyDayOf(settings.timezone, now);
  const clock = formatInstant(now, settings.timezone);

  if (parsed.data.action === "check_in") {
    const outcome = await markCheckIn({
      employeeId: ticket.employeeId,
      settings,
      adminId: admin.id,
      workDate,
      occurredAt: now,
      source: "face",
    });

    revalidateFace(ticket.employeeId);

    switch (outcome.kind) {
      case "recorded":
        logInfo("face.check_in_recorded", { employeeId: ticket.employeeId });
        return {
          ok: true,
          action: "check_in",
          message: `Check-in saved at ${clock}.`,
          detail: `${outcome.session?.employeeName ?? "Employee"} checked in at ${clock} from a face match.`,
          employeeName: outcome.session?.employeeName,
          employeeCode: outcome.session?.employeeCode,
        };
      case "already_open":
        return {
          ok: false,
          message: `Already checked in at ${outcome.checkInClock ?? "that time"} — nothing new was recorded.`,
        };
      case "already_closed":
        return { ok: false, message: "This employee's day is already complete." };
      case "inactive_employee":
        return { ok: false, message: "That employee is inactive, so attendance was not recorded." };
      default:
        return { ok: false, message: "That employee is not on the roster." };
    }
  }

  const session = await getOpenSession(settings, ticket.employeeId, workDate, now);
  if (!session) {
    return { ok: false, message: "There is no open check-in to close for this employee today." };
  }

  const outcome = await markCheckOut({
    sessionId: session.sessionId,
    settings,
    adminId: admin.id,
    occurredAt: now,
  });

  revalidateFace(session.employeeId);

  if (outcome.kind === "recorded") {
    logInfo("face.check_out_recorded", { employeeId: session.employeeId });
    return {
      ok: true,
      action: "check_out",
      message: `Check-out saved at ${clock}.`,
      detail: `${session.employeeName} checked out at ${clock}${
        outcome.workedText ? ` after ${outcome.workedText}` : ""
      } from a face match.`,
      employeeName: session.employeeName,
      employeeCode: session.employeeCode,
    };
  }
  return { ok: false, message: "That session was already closed." };
}

/** Switches a registration off, or back on. Reversible, so no password is asked for. */
export async function setFaceRegistrationActiveAction(
  _previous: FaceFormState,
  formData: FormData,
): Promise<FaceFormState> {
  const admin = await requireAdmin();

  const parsed = faceProfileRefSchema.safeParse({ profileId: formData.get("profileId") ?? "" });
  if (!parsed.success) return { ok: false, message: "Missing face registration." };

  const active = formData.get("active") === "true";
  const changed = await setFaceRegistrationActive({ profileId: parsed.data.profileId, active });
  if (!changed) {
    return {
      ok: false,
      message: active
        ? "That registration has no template to switch back on. Re-register the face."
        : "That registration cannot be switched off.",
    };
  }

  revalidatePath("/dashboard/face-scanner/faces");
  logInfo(active ? "face.registration_enabled" : "face.registration_disabled", {
    profileId: parsed.data.profileId,
    adminId: admin.id,
  });

  return {
    ok: true,
    message: active
      ? "Face recognition is on again for this employee."
      : "Face recognition is off for this employee. Their template stays on file.",
  };
}

/**
 * Destroys one registration. This is the fifth irreversible delete in the portal — the four the
 * owner authorized in November 2026 did not anticipate biometric data, and a face template is the
 * one row a person can legitimately ask to have taken back. It therefore asks for the administrator
 * password exactly as the other four do.
 *
 * What it does not touch: the employee, their attendance history, or any face-sourced session they
 * already have. Those stay, because they are the person's record, not their biometric.
 */
export async function deleteFaceRegistrationAction(
  _previous: FaceFormState,
  formData: FormData,
): Promise<FaceFormState> {
  const admin = await requireAdmin();

  const parsed = faceProfileRefSchema.safeParse({ profileId: formData.get("profileId") ?? "" });
  if (!parsed.success) return { ok: false, message: "Missing face registration." };

  const password = String(formData.get("password") ?? "");
  const confirmed = await confirmAdminPassword(
    admin.id,
    password,
    "face.registration_delete",
  );
  if (!confirmed.ok) return { ok: false, errors: { password: [confirmed.message] } };

  const removed = await removeFaceRegistration(parsed.data.profileId);
  if (!removed) return { ok: false, message: "That registration no longer exists." };

  revalidatePath("/dashboard/face-scanner/faces");
  revalidatePath("/dashboard/face-scanner");
  logInfo("face.registration_deleted", {
    profileId: parsed.data.profileId,
    adminId: admin.id,
  });

  return {
    ok: true,
    message: "Face registration deleted. The employee and their attendance history are unchanged.",
  };
}

/** Saves the recognition settings, including the switch that turns the whole feature on. */
export async function saveFaceSettingsAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = faceSettingsSchema.safeParse({
    faceRecognitionEnabled: formData.get("faceRecognitionEnabled") === "on" ? "true" : "false",
    faceMatchThreshold: formData.get("faceMatchThreshold") ?? "",
    faceAmbiguityMargin: formData.get("faceAmbiguityMargin") ?? "",
    faceMaxImageSize: formData.get("faceMaxImageSize") ?? "",
    faceFrameIntervalMs: formData.get("faceFrameIntervalMs") ?? "",
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: "The recognition settings were not accepted.",
      errors: fieldErrors(parsed.error.issues),
    };
  }

  const [saved] = await getDb()
    .update(companySettings)
    .set({
      faceRecognitionEnabled: parsed.data.faceRecognitionEnabled === "true",
      faceMatchThreshold: parsed.data.faceMatchThreshold,
      faceAmbiguityMargin: parsed.data.faceAmbiguityMargin,
      faceMaxImageSize: parsed.data.faceMaxImageSize,
      faceFrameIntervalMs: parsed.data.faceFrameIntervalMs,
      updatedAt: new Date(),
    })
    .where(eq(companySettings.id, 1))
    .returning({ id: companySettings.id });

  if (!saved) {
    return { ok: false, message: "Company settings are missing, so nothing was saved." };
  }

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/face-scanner");
  logInfo("face.settings_saved", {
    adminId: admin.id,
    enabled: parsed.data.faceRecognitionEnabled === "true",
  });

  return {
    ok: true,
    message:
      parsed.data.faceRecognitionEnabled === "true"
        ? "Recognition settings saved. Face attendance is available to the scanner."
        : "Recognition settings saved. Face attendance stays off until it is switched on.",
  };
}
