"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  companySettings,
  employeeFaceProfiles,
  employees,
  faceRecognitionLogs,
} from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { companyDayOf, formatInstant } from "@/lib/time";
import { openMatchTicket, sealMatchTicket } from "@/lib/face-ticket";
import { confirmAdminPassword } from "@/server/confirm-password";
import { removeFaceRegistration } from "@/server/deletion";
import { logInfo, logWarn } from "@/server/log";
import { markCheckIn, markCheckOut } from "@/server/attendance";
import { getSessionByDay, getOpenSession } from "@/server/queries/attendance";
import { getSettings } from "@/server/queries/settings";
import { bestSimilarity, decideMatch, type ScoredCandidate } from "@/server/face-match";
import { loadMatchableTemplates } from "@/server/face-templates";
import {
  finishFaceEnrollment,
  setFaceRegistrationActive,
  startFaceEnrollment,
} from "@/server/faces";
import {
  faceApprovalSchema,
  faceEmbeddingsSchema,
  faceEnrollmentSchema,
  faceProfileRefSchema,
  faceSettingsSchema,
  fieldErrors,
} from "@/server/validation";
import type { FormState } from "@/server/actions/auth";
import type { ScannedEmployee } from "@/server/actions/attendance";

export type FaceFormState = FormState & { profileId?: string };

/**
 * The write path for face recognition. Three entry points, and they are separated on purpose:
 * recognizing a face, approving attendance and managing a registration are three different
 * decisions, and none of them accepts the previous step's conclusion on the browser's word.
 */

/**
 * A recognition attempt is a read of every enrolled template, so it gets a ceiling of its own.
 * The window is per server instance — on a deployment that scales out, each instance keeps its own
 * count — which makes this a brake on a runaway scanner tab, not a firewall. What actually stops an
 * unauthorized gallery read is `requireAdmin()` on every call below.
 */
const RECOGNITIONS_PER_MINUTE = 30;
const attemptLog = new Map<string, number[]>();

function rateLimited(adminId: string): boolean {
  const now = Date.now();
  const recent = (attemptLog.get(adminId) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= RECOGNITIONS_PER_MINUTE) {
    attemptLog.set(adminId, recent);
    return true;
  }
  recent.push(now);
  attemptLog.set(adminId, recent);
  return false;
}

export type RecognizedEmployee = ScannedEmployee;

export type RecognitionState =
  | { kind: "off"; message: string }
  | { kind: "empty" }
  | { kind: "no_face"; message: string }
  | { kind: "multiple_faces"; message: string }
  | {
      kind: "matched";
      /** Sealed server-side: the approval step re-opens this instead of trusting an employee id. */
      ticket: string;
      employee: RecognizedEmployee;
      confidence: number;
      currentState: string;
      canCheckIn: boolean;
      canCheckOut: boolean;
      completed: boolean;
    }
  | { kind: "unknown"; message: string; confidence: number }
  | { kind: "ambiguous"; message: string; confidence: number }
  | { kind: "low_confidence"; message: string; confidence: number }
  | { kind: "throttled"; message: string }
  | { kind: "error"; message: string };

async function recordAttempt(input: {
  result:
    | "matched"
    | "unknown"
    | "ambiguous"
    | "low_confidence"
    | "multiple_faces"
    | "quality_rejected";
  employeeId?: string | null;
  confidence?: number | null;
  margin?: number | null;
  scannerId?: string | null;
}): Promise<void> {
  await getDb()
    .insert(faceRecognitionLogs)
    .values({
      result: input.result,
      employeeId: input.employeeId ?? null,
      confidence: input.confidence ?? null,
      margin: input.margin ?? null,
      scannerId: input.scannerId ?? null,
    });
}

/**
 * Matches one captured face against the enrolled gallery and returns what the scanner should show.
 *
 * The employee details come back from the database, never from the request; the request only
 * carries the samples. Nothing here writes attendance — a match opens a dialog, and the
 * administrator's approval is a separate call.
 */
export async function recognizeFaceAction(input: {
  samples: number[];
  embeddingDim: number;
  faceCount: number;
  scannerId: string;
}): Promise<RecognitionState> {
  const admin = await requireAdmin();

  const settings = await getSettings();
  if (!settings.faceRecognitionEnabled) {
    return {
      kind: "off",
      message: "Face recognition is switched off in company settings.",
    };
  }

  if (input.faceCount > 1) {
    await recordAttempt({ result: "multiple_faces", scannerId: input.scannerId });
    return {
      kind: "multiple_faces",
      message: "Only one person should be in frame. Ask the others to step back.",
    };
  }
  if (input.faceCount === 0 || input.samples.length !== input.embeddingDim) {
    return { kind: "no_face", message: "No face is clearly in frame yet." };
  }
  if (rateLimited(admin.id)) {
    return { kind: "throttled", message: "The scanner is asking too often. Wait a moment." };
  }

  const templates = await loadMatchableTemplates(input.embeddingDim);
  if (templates.length === 0) {
    return { kind: "empty" };
  }

  const query = Float32Array.from(input.samples);
  const scored: ScoredCandidate[] = templates.map((template) => ({
    employeeId: template.employeeId,
    profileId: template.profileId,
    similarity: bestSimilarity(template.samples, query),
  }));

  const decision = decideMatch(scored, {
    threshold: settings.faceMatchThreshold,
    ambiguityMargin: settings.faceAmbiguityMargin,
  });

  if (decision.kind !== "matched") {
    await recordAttempt({
      result: decision.kind,
      confidence: decision.confidence,
      margin: "margin" in decision ? decision.margin : null,
      scannerId: input.scannerId,
    });

    if (decision.kind === "ambiguous") {
      return {
        kind: "ambiguous",
        message: "Two employees are equally close to this face. Nothing was chosen.",
        confidence: decision.confidence,
      };
    }
    return {
      kind: decision.kind,
      message:
        decision.kind === "low_confidence"
          ? "The closest registration is near the threshold but not over it."
          : "Employee not recognized.",
      confidence: decision.confidence,
    };
  }

  // The match is only a conclusion about a template. The person behind it is read back here, so an
  // inactive or deleted employee cannot be recognized even from a template that is still on file.
  const [row] = await getDb()
    .select({
      id: employees.id,
      fullName: employees.fullName,
      employeeCode: employees.employeeCode,
      designation: employees.designation,
      photoUrl: employees.photoUrl,
      departmentName: sql<string | null>`(SELECT d.name FROM departments d WHERE d.id = ${employees.departmentId})`,
      status: employees.status,
    })
    .from(employees)
    .where(eq(employees.id, decision.employeeId))
    .limit(1);

  if (!row || row.status !== "active") {
    await recordAttempt({ result: "unknown", scannerId: input.scannerId });
    logWarn("face.match_on_ineligible_employee", { employeeId: decision.employeeId });
    return { kind: "unknown", message: "Employee not recognized.", confidence: decision.confidence };
  }

  const employee: RecognizedEmployee = {
    id: row.id,
    fullName: row.fullName,
    employeeCode: row.employeeCode,
    designation: row.designation,
    photoUrl: row.photoUrl,
    departmentName: row.departmentName,
    status: row.status,
  };

  const now = new Date();
  const workDate = companyDayOf(settings.timezone, now);
  const day = await getSessionByDay(settings, employee.id, workDate, now);
  const session = day?.status === "open" ? day : null;

  await recordAttempt({
    result: "matched",
    employeeId: employee.id,
    confidence: decision.confidence,
    margin: decision.margin,
    scannerId: input.scannerId,
  });

  if (day?.status === "complete") {
    return {
      kind: "matched",
      ticket: sealMatchTicket({
        employeeId: employee.id,
        profileId: decision.profileId,
        confidence: decision.confidence,
      }),
      employee,
      confidence: decision.confidence,
      currentState: `Attendance completed today · in ${formatInstant(day.checkInAt, settings.timezone)}`,
      canCheckIn: false,
      canCheckOut: false,
      completed: true,
    };
  }

  return {
    kind: "matched",
    ticket: sealMatchTicket({
      employeeId: employee.id,
      profileId: decision.profileId,
      confidence: decision.confidence,
    }),
    employee,
    confidence: decision.confidence,
    currentState: session
      ? `Checked in at ${formatInstant(session.checkInAt, settings.timezone)} · still present`
      : "Not checked in yet today",
    canCheckIn: !session,
    canCheckOut: Boolean(session),
    completed: false,
  };
}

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

/**
 * Saves a registration the administrator has just confirmed on screen. The samples are validated
 * for shape, then sealed, then written — in that order, so nothing unusable reaches the table.
 */
export async function enrollFaceAction(
  _previous: FaceFormState,
  formData: FormData,
): Promise<FaceFormState> {
  const admin = await requireAdmin();

  const parsed = faceEnrollmentSchema.safeParse({
    employeeId: formData.get("employeeId") ?? "",
    consentConfirmed: formData.get("consentConfirmed") ?? "",
    modelId: formData.get("modelId") ?? "",
    modelVersion: formData.get("modelVersion") ?? "",
    embeddingDim: formData.get("embeddingDim") ?? "",
    samplesJson: formData.get("samplesJson") ?? "",
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: "The registration was not accepted.",
      errors: fieldErrors(parsed.error.issues),
    };
  }

  // The cap is enforced twice: on the bytes, then on what those bytes decode to. A payload that is
  // not even JSON is a refusal like any other, not an exception out of the action.
  let decoded: unknown;
  try {
    decoded = JSON.parse(parsed.data.samplesJson);
  } catch {
    return { ok: false, message: "The captured samples did not arrive as readable data." };
  }

  const samples = faceEmbeddingsSchema.safeParse(decoded);
  if (!samples.success) {
    return {
      ok: false,
      message: "The captured samples were not a usable set of embeddings.",
      errors: fieldErrors(samples.error.issues),
    };
  }

  const started = await startFaceEnrollment({
    employeeId: parsed.data.employeeId,
    adminId: admin.id,
    model: {
      modelId: parsed.data.modelId,
      modelVersion: parsed.data.modelVersion,
      embeddingDim: parsed.data.embeddingDim,
    },
    consentConfirmedAt: new Date(),
  });
  if (!started.ok) {
    return { ok: false, message: refusalMessage(started.reason) };
  }

  const finished = await finishFaceEnrollment({
    profileId: started.profileId,
    embeddings: samples.data,
    quality: { capturedSamples: samples.data.length, enrolledFrom: "dashboard" },
  });
  if (!finished.ok) {
    return { ok: false, message: refusalMessage(finished.reason) };
  }

  revalidatePath("/dashboard/face-scanner/faces");
  logInfo("face.enrolled", {
    employeeId: parsed.data.employeeId,
    profileId: started.profileId,
    samples: finished.sampleCount,
    model: parsed.data.modelId,
  });

  return {
    ok: true,
    profileId: started.profileId,
    message: `Face registered from ${finished.sampleCount} captured samples.`,
  };
}

function refusalMessage(reason: string): string {
  switch (reason) {
    case "unknown_employee":
      return "That employee is not on the roster.";
    case "inactive_employee":
      return "Only active employees can be registered for face attendance.";
    case "profile_not_found":
      return "That registration was removed or switched off while the camera was open.";
    case "no_samples":
      return "No usable face samples arrived with this registration.";
    case "too_many_samples":
      return "Too many samples were captured for one registration.";
    case "bad_dimension":
      return "The captured embedding is not a size this model produces.";
    case "inconsistent_dimensions":
      return "The captured samples are not all the same size.";
    case "not_finite":
      return "The capture produced a value that is not a number.";
    default:
      return "The registration could not be saved.";
  }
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
