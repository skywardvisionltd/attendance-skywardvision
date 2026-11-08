"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { recordAudit, recordSecurityAudit, securityContext } from "@/server/audit";
import { companyDayOf, formatInstant, instantFromClockText } from "@/lib/time";
import { correctSession, markCheckIn, markCheckOut } from "@/server/attendance";
import { getOpenSession, getSessionByDay, getSessionById } from "@/server/queries/attendance";
import { getEmployee } from "@/server/queries/employees";
import { getSettings } from "@/server/queries/settings";
import { resolveScannedToken } from "@/server/qr";
import {
  fieldErrors,
  markSchema,
  scanActionSchema,
  scanSchema,
  correctionSchema,
  type FieldErrors,
} from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

export type MarkState = FormState & {
  /** What the admin just did, phrased with the employee, the action and the company clock. */
  detail?: string;
  employeeName?: string;
  employeeCode?: string;
  /** The action that was actually written, so the success panel never has to infer it. */
  action?: "check_in" | "check_out";
};

/** The pages that show attendance must all agree once a mark is written. */
function revalidateAttendance(employeeId?: string) {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/attendance");
  revalidatePath("/dashboard/reports");
  if (employeeId) revalidatePath(`/dashboard/attendance/employees/${employeeId}`);
}

/**
 * Marks attendance from the tables and the manual search. The instant, the company work date and
 * the late flag all come from the server; the client only says which employee and which action.
 */
export async function markAttendanceAction(
  _previous: MarkState,
  formData: FormData,
): Promise<MarkState> {
  const admin = await requireAdmin();

  const parsed = markSchema.safeParse({
    employeeId: formData.get("employeeId") ?? "",
    action: formData.get("action") ?? "",
  });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  const settings = await getSettings();
  const now = new Date();
  const workDate = companyDayOf(settings.timezone, now);
  const clock = formatInstant(now, settings.timezone);

  if (parsed.data.action === "check_in") {
    const outcome = await markCheckIn({
      employeeId: parsed.data.employeeId,
      settings,
      adminId: admin.id,
      workDate,
      occurredAt: now,
      source: "manual",
    });

    revalidateAttendance(parsed.data.employeeId);

    switch (outcome.kind) {
      case "recorded":
        return {
          ok: true,
          action: "check_in",
          message: `Checked in at ${clock}.`,
          detail: `${outcome.session?.employeeName ?? "Employee"} checked in at ${clock}.`,
          employeeName: outcome.session?.employeeName,
          employeeCode: outcome.session?.employeeCode,
        };
      case "already_open":
        return {
          ok: false,
          message: `Already checked in at ${outcome.checkInClock ?? "that time"} — no second record was made.`,
        };
      case "already_closed":
        return {
          ok: false,
          message: `This day is already complete (${outcome.checkInClock ?? "—"}) . Use a correction to change it.`,
        };
      case "inactive_employee":
        await recordAudit({
          adminId: admin.id,
          category: "attendance",
          action: "attendance.mark_rejected",
          outcome: "denied",
          entityType: "employee",
          entityId: parsed.data.employeeId,
          summary: "Attendance was refused for an inactive employee.",
        });
        return { ok: false, message: "That employee is inactive, so attendance was not recorded." };
      default:
        return { ok: false, message: "That employee is not on the roster." };
    }
  }

  const session = await getOpenSession(settings, parsed.data.employeeId, workDate, now);
  if (!session) {
    return { ok: false, message: "There is no open check-in for this employee today." };
  }

  const outcome = await markCheckOut({
    sessionId: session.sessionId,
    settings,
    adminId: admin.id,
    occurredAt: now,
  });

  revalidateAttendance(session.employeeId);

  if (outcome.kind === "recorded") {
    return {
      ok: true,
      action: "check_out",
      message: `Checked out at ${clock}.`,
      detail: `${session.employeeName} checked out at ${clock}${
        outcome.workedText ? ` after ${outcome.workedText}` : ""
      }.`,
      employeeName: session.employeeName,
      employeeCode: session.employeeCode,
    };
  }
  return { ok: false, message: "That check-in was already closed." };
}

/**
 * A credential that does not resolve is a security event, and the only thing worth recording is
 * *why* it failed. The scanned payload is a live-format secret, so it is never stored, quoted or
 * echoed into the history — `entityId` says which failure the scanner saw, nothing more.
 */
async function recordScanRejection(
  adminId: string,
  reason: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await recordSecurityAudit({
    adminId,
    category: "security",
    action: "qr.scan_rejected",
    outcome: "denied",
    entityType: "qr_credential",
    entityId: reason,
    summary: `A scanned code was refused: ${REJECTION_COPY[reason] ?? reason}.`,
    details: { ...(await securityContext()), ...detail },
  });
}

const REJECTION_COPY: Record<string, string> = {
  unreadable: "it was not a Skyward credential at all",
  unknown: "no live credential matched it",
  revoked: "the credential had been revoked",
  inactive: "the employee is marked inactive",
  missing_employee: "it pointed at a record that no longer exists",
};

export type ScannedEmployee = {
  id: string;
  fullName: string;
  employeeCode: string;
  designation: string | null;
  photoUrl: string | null;
  departmentName: string | null;
  status: "active" | "inactive";
};

export type ScanState =
  | { kind: "idle" }
  | { kind: "rejected"; message: string; employee?: ScannedEmployee }
  | {
      kind: "valid";
      employee: ScannedEmployee;
      /** What the employee's day already looks like, so the panel offers the right button. */
      currentState: string;
      canCheckIn: boolean;
      canCheckOut: boolean;
      /** The workday already has both marks: the scanner says so instead of offering a button. */
      completed?: boolean;
    };

/**
 * Identifies a scanned credential. The token is looked up in the database and only a match counts:
 * nothing the client sends about an employee id is treated as proof.
 */
export async function resolveScanAction(payload: string): Promise<ScanState> {
  const admin = await requireAdmin();

  const parsed = scanSchema.safeParse({ payload });
  if (!parsed.success) {
    return { kind: "rejected", message: "That code is not a Skyward attendance credential." };
  }

  const resolution = await resolveScannedToken(parsed.data.payload);
  if (resolution.kind === "malformed" || resolution.kind === "unknown") {
    await recordScanRejection(admin.id, resolution.kind === "malformed" ? "unreadable" : "unknown", {});
    return { kind: "rejected", message: "No employee matches that code, or it belongs to another system." };
  }
  if (resolution.kind === "revoked") {
    await recordScanRejection(admin.id, "revoked", {});
    return { kind: "rejected", message: "That credential was revoked, so it no longer identifies anyone." };
  }

  const employee = await getEmployee(resolution.employeeId);
  if (!employee) {
    await recordScanRejection(admin.id, "missing_employee", {});
    return { kind: "rejected", message: "That credential points at a record that no longer exists." };
  }
  if (resolution.kind === "inactive" || employee.status !== "active") {
    await recordScanRejection(admin.id, "inactive", { employeeId: employee.id });
    return {
      kind: "rejected",
      message: `${employee.fullName} is marked inactive on the roster.`,
      employee: {
        id: employee.id,
        fullName: employee.fullName,
        employeeCode: employee.employeeCode,
        designation: employee.designation,
        photoUrl: employee.photoUrl,
        departmentName: employee.departmentName,
        status: employee.status,
      },
    };
  }

  const settings = await getSettings();
  const now = new Date();
  const workDate = companyDayOf(settings.timezone, now);
  const session = await getSessionByDay(settings, employee.id, workDate, now);

  if (session?.status === "complete") {
    return {
      kind: "valid",
      employee: {
        id: employee.id,
        fullName: employee.fullName,
        employeeCode: employee.employeeCode,
        designation: employee.designation,
        photoUrl: employee.photoUrl,
        departmentName: employee.departmentName,
        status: employee.status,
      },
      currentState: `Attendance completed today · in ${formatInstant(
        session.checkInAt,
        settings.timezone,
      )}${session.checkOutAt ? `, out ${formatInstant(session.checkOutAt, settings.timezone)}` : ""}`,
      canCheckIn: false,
      canCheckOut: false,
      completed: true,
    };
  }

  const open = session?.status === "open" ? session : null;

  return {
    kind: "valid",
    employee: {
      id: employee.id,
      fullName: employee.fullName,
      employeeCode: employee.employeeCode,
      designation: employee.designation,
      photoUrl: employee.photoUrl,
      departmentName: employee.departmentName,
      status: employee.status,
    },
    currentState: open
      ? `Checked in at ${formatInstant(open.checkInAt, settings.timezone)} · still present`
      : "Not checked in yet today",
    canCheckIn: !open,
    canCheckOut: Boolean(open),
  };
}

/**
 * The scanner's confirm step. The credential is resolved again on the server before anything is
 * written, so the recorded event can cite the credential that produced it.
 */
export async function recordScanAction(
  _previous: MarkState,
  formData: FormData,
): Promise<MarkState> {
  const admin = await requireAdmin();

  const scan = scanActionSchema.safeParse({
    payload: formData.get("payload") ?? "",
    action: formData.get("action") ?? "",
  });
  if (!scan.success) {
    return {
      ok: false,
      message: "The attendance action was not recognised. Choose check-in or check-out and try again.",
      errors: fieldErrors(scan.error.issues),
    };
  }
  const action = scan.data.action;

  const resolution = await resolveScannedToken(scan.data.payload);
  if (resolution.kind !== "valid") {
    await recordScanRejection(
      admin.id,
      resolution.kind === "revoked"
        ? "revoked"
        : resolution.kind === "inactive"
          ? "inactive"
          : resolution.kind === "malformed"
            ? "unreadable"
            : "unknown",
      { stage: "confirm" },
    );
    return {
      ok: false,
      message:
        resolution.kind === "revoked"
          ? "That credential has been revoked."
          : "That credential no longer resolves to an active employee.",
    };
  }

  const settings = await getSettings();
  const now = new Date();
  const workDate = companyDayOf(settings.timezone, now);
  const clock = formatInstant(now, settings.timezone);

  if (action === "check_in") {
    const outcome = await markCheckIn({
      employeeId: resolution.employeeId,
      settings,
      adminId: admin.id,
      workDate,
      occurredAt: now,
      source: "qr",
      credentialId: resolution.credentialId,
    });

    revalidateAttendance(resolution.employeeId);

    if (outcome.kind === "recorded") {
      return {
        ok: true,
        action: "check_in",
        message: `Check-in saved at ${clock}.`,
        detail: `${outcome.session?.employeeName ?? "Employee"} checked in at ${clock} from a QR scan.`,
        employeeName: outcome.session?.employeeName,
        employeeCode: outcome.session?.employeeCode,
      };
    }
    if (outcome.kind === "already_open") {
      return {
        ok: false,
        message: `Already checked in at ${outcome.checkInClock ?? "that time"} — nothing new was recorded.`,
      };
    }
    if (outcome.kind === "already_closed") {
      return { ok: false, message: "This employee's day is already complete." };
    }
    return { ok: false, message: "Attendance was not recorded for that employee." };
  }

  const session = await getOpenSession(settings, resolution.employeeId, workDate, now);
  if (!session) {
    return { ok: false, message: "There is no open check-in to close for this employee today." };
  }

  const outcome = await markCheckOut({
    sessionId: session.sessionId,
    settings,
    adminId: admin.id,
    occurredAt: now,
    credentialId: resolution.credentialId,
  });

  revalidateAttendance(resolution.employeeId);

  if (outcome.kind === "recorded") {
    return {
      ok: true,
      action: "check_out",
      message: `Check-out saved at ${clock}.`,
      detail: `${session.employeeName} checked out at ${clock}${
        outcome.workedText ? ` after ${outcome.workedText}` : ""
      } from a QR scan.`,
      employeeName: session.employeeName,
      employeeCode: session.employeeCode,
    };
  }
  return { ok: false, message: "That session was already closed." };
}

/** Manual correction: requires a reason, keeps the original events, and writes the audit trail. */
export async function correctAttendanceAction(
  _previous: MarkState,
  formData: FormData,
): Promise<MarkState> {
  const admin = await requireAdmin();

  const parsed = correctionSchema.safeParse({
    sessionId: formData.get("sessionId") ?? "",
    reason: formData.get("reason") ?? "",
    checkIn: formData.get("checkIn") ?? "",
    checkOut: formData.get("checkOut") ?? "",
  });
  if (!parsed.success) {
    const errors: FieldErrors = fieldErrors(parsed.error.issues);
    return { ok: false, errors, message: "The correction was not accepted." };
  }

  const settings = await getSettings();
  const checkInAt = instantFromClockText(settings.timezone, parsed.data.checkIn);
  const checkOutAt = parsed.data.checkOut
    ? instantFromClockText(settings.timezone, parsed.data.checkOut)
    : null;

  if (!checkInAt) return { ok: false, errors: { checkIn: ["That check-in time is not valid"] } };
  if (parsed.data.checkOut && !checkOutAt) {
    return { ok: false, errors: { checkOut: ["That check-out time is not valid"] } };
  }
  if (checkOutAt && checkOutAt.getTime() <= checkInAt.getTime()) {
    return { ok: false, errors: { checkOut: ["Check-out must come after check-in"] } };
  }

  const session = await getSessionById(
    settings,
    parsed.data.sessionId,
    companyDayOf(settings.timezone, new Date()),
    new Date(),
  );
  if (!session) return { ok: false, message: "That attendance record no longer exists." };

  const outcome = await correctSession({
    sessionId: parsed.data.sessionId,
    settings,
    adminId: admin.id,
    reason: parsed.data.reason,
    checkInAt,
    checkOutAt: checkOutAt ?? null,
  });

  if (outcome.kind !== "recorded") {
    return { ok: false, message: "That attendance record no longer exists." };
  }

  revalidateAttendance(outcome.session.employeeId);

  return {
    ok: true,
    message: "Attendance corrected. The original events are kept in the history.",
    detail: `${outcome.session.employeeName}: ${parsed.data.checkIn}${
      parsed.data.checkOut ? ` → ${parsed.data.checkOut}` : ""
    }`,
    employeeName: outcome.session.employeeName,
    employeeCode: outcome.session.employeeCode,
  };
}
