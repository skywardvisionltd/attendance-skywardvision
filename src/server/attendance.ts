import "server-only";
import { eq, sql, type SQL } from "drizzle-orm";
import { executeRows, getDb } from "@/db/client";
import { attendanceSessions, employees } from "@/db/schema";
import { formatDuration, formatInstant } from "@/lib/time";
import {
  AUDIT_INSERT_COLUMNS,
  auditDetailsJson,
  auditSummary,
} from "@/server/audit";
import type { Settings } from "@/server/queries/settings";
import { isLateInstant } from "@/server/queries/attendance";

/**
 * Every mutation here is one data-modifying statement. The Neon HTTP driver has no transactions,
 * so check-in, check-out and correction each run as a single `WITH` chain: the session write, the
 * append-only event row and the audit entry either all happen or none do. Duplicate check-ins are
 * stopped by the unique index on `(employee_id, work_date)` — not by a disabled button.
 */

export type SessionSnapshot = {
  sessionId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  workDate: string;
  status: "open" | "complete";
  late: boolean;
  checkInAt: Date;
  checkOutAt: Date | null;
  durationSeconds: number | null;
};

/**
 * A data-modifying statement cannot read back the row it just inserted — Postgres evaluates the
 * rest of the query against the snapshot taken before the write. So each mutation below returns
 * only its outcome code, and the fresh session state is read here, with the driver's own
 * timestamp parsing.
 */
function snapshotSource(where: SQL) {
  return getDb()
    .select({
      sessionId: attendanceSessions.id,
      employeeId: attendanceSessions.employeeId,
      employeeCode: employees.employeeCode,
      employeeName: employees.fullName,
      workDate: attendanceSessions.workDate,
      status: attendanceSessions.status,
      late: attendanceSessions.late,
      checkInAt: attendanceSessions.checkInAt,
      checkOutAt: attendanceSessions.checkOutAt,
      durationSeconds: attendanceSessions.durationSeconds,
    })
    .from(attendanceSessions)
    .innerJoin(employees, eq(employees.id, attendanceSessions.employeeId))
    .where(where)
    .limit(1);
}

async function readSessionById(sessionId: string): Promise<SessionSnapshot | null> {
  const [row] = await snapshotSource(sql`${attendanceSessions.id}::uuid = ${sessionId}::uuid`);
  return row ?? null;
}

async function readSessionByDay(
  employeeId: string,
  workDate: string,
): Promise<SessionSnapshot | null> {
  const [row] = await snapshotSource(
    sql`${attendanceSessions.employeeId}::uuid = ${employeeId}::uuid AND ${attendanceSessions.workDate} = ${workDate}::date`,
  );
  return row ?? null;
}

async function outcomeRow<T extends string>(query: SQL, fallback: T): Promise<T> {
  const rows = await executeRows<{ result: T }>(query);
  return rows[0]?.result ?? fallback;
}

export type AttendanceRefusal = "unknown_employee" | "inactive_employee";

async function readableEmployee(employeeId: string) {
  const [row] = await getDb()
    .select({
      id: employees.id,
      status: employees.status,
      employeeCode: employees.employeeCode,
      fullName: employees.fullName,
    })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);

  return row ?? null;
}

export type CheckInKind = "recorded" | "already_open" | "already_closed" | AttendanceRefusal;

export type CheckInOutcome = {
  kind: CheckInKind;
  session: SessionSnapshot | null;
  /** Company-local clock text for the message the admin sees. */
  checkInClock: string | null;
};

/**
 * Opens the company day for one employee. Calling it again for the same date changes nothing and
 * reports what is already on file.
 */
export async function markCheckIn(input: {
  employeeId: string;
  settings: Settings;
  adminId: string;
  workDate: string;
  occurredAt: Date;
  source: "qr" | "manual";
  credentialId?: string | null;
}): Promise<CheckInOutcome> {
  const { employeeId, settings, adminId, workDate, occurredAt, source } = input;
  const credentialId = input.credentialId ?? null;

  const employee = await readableEmployee(employeeId);
  if (!employee) return { kind: "unknown_employee", session: null, checkInClock: null };
  if (employee.status !== "active") {
    return { kind: "inactive_employee", session: null, checkInClock: null };
  }

  const late = isLateInstant(occurredAt, settings);
  const clock = formatInstant(occurredAt, settings.timezone);
  const summary = `Check-in recorded for ${employee.fullName} (${employee.employeeCode}) at ${clock}.`;

  const kind = await outcomeRow<CheckInKind>(sql`
    WITH "existing" AS (
      SELECT "id", "status" FROM "attendance_sessions"
      WHERE "employee_id" = ${employeeId}::uuid AND "work_date" = ${workDate}::date
    ), "created" AS (
      INSERT INTO "attendance_sessions" (
        "employee_id", "work_date", "status", "late", "source",
        "check_in_at", "check_in_credential_id", "check_in_admin_id"
      )
      SELECT ${employeeId}::uuid, ${workDate}::date, 'open', ${late}, ${source},
             ${occurredAt}::timestamptz, ${credentialId}::uuid, ${adminId}::uuid
      WHERE NOT EXISTS (SELECT 1 FROM "existing")
      ON CONFLICT ("employee_id", "work_date") DO NOTHING
      RETURNING "id"
    ), "events" AS (
      INSERT INTO "attendance_events" (
        "employee_id", "session_id", "qr_credential_id", "admin_id", "type", "occurred_at"
      )
      SELECT ${employeeId}::uuid, "created"."id", ${credentialId}::uuid, ${adminId}::uuid,
             'check_in', ${occurredAt}::timestamptz
      FROM "created"
    ), "logged" AS (
      INSERT INTO "audit_entries" ${AUDIT_INSERT_COLUMNS}
      SELECT ${adminId}::uuid, 'attendance', 'attendance.check_in', 'success',
        'attendance_session', "created"."id"::text,
        ${auditSummary(summary)}, ${auditDetailsJson({ employeeId, workDate, source, late })}::jsonb
      FROM "created"
    )
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM "created") THEN 'recorded'
        WHEN (SELECT "status" FROM "existing") = 'open' THEN 'already_open'
        ELSE 'already_closed'
      END AS "result"
  `, "already_open");

  const session = await readSessionByDay(employeeId, workDate);
  return {
    kind,
    session,
    checkInClock: session ? formatInstant(session.checkInAt, settings.timezone) : null,
  };
}

export type CheckOutKind = "recorded" | "no_open_session" | "already_closed";

export type CheckOutOutcome = {
  kind: CheckOutKind;
  session: SessionSnapshot | null;
  workedText: string | null;
};

/**
 * Closes an open session and stores the span in whole seconds. The check-out instant comes from
 * the server clock, never from the browser.
 */
export async function markCheckOut(input: {
  sessionId: string;
  settings: Settings;
  adminId: string;
  occurredAt: Date;
  credentialId?: string | null;
}): Promise<CheckOutOutcome> {
  const { sessionId, settings, adminId, occurredAt } = input;
  const credentialId = input.credentialId ?? null;

  const summary = `Check-out recorded at ${formatInstant(occurredAt, settings.timezone)}.`;

  const kind = await outcomeRow<CheckOutKind>(sql`
    WITH "target" AS (
      SELECT "id" FROM "attendance_sessions"
      WHERE "id" = ${sessionId}::uuid AND "status" = 'open'
        AND "check_in_at" <= ${occurredAt}::timestamptz
    ), "closed" AS (
      UPDATE "attendance_sessions" AS "s"
      SET "status" = 'complete',
          "check_out_at" = ${occurredAt}::timestamptz,
          "duration_seconds" = GREATEST(0,
            FLOOR(EXTRACT(EPOCH FROM (${occurredAt}::timestamptz - "s"."check_in_at")))::int),
          "check_out_admin_id" = ${adminId}::uuid,
          "updated_at" = now()
      FROM "target" AS "t"
      WHERE "s"."id" = "t"."id"
      RETURNING "s"."id", "s"."employee_id"
    ), "existing" AS (
      SELECT "id" FROM "attendance_sessions" WHERE "id" = ${sessionId}::uuid
    ), "events" AS (
      INSERT INTO "attendance_events" (
        "employee_id", "session_id", "qr_credential_id", "admin_id", "type", "occurred_at"
      )
      SELECT "closed"."employee_id", "closed"."id", ${credentialId}::uuid, ${adminId}::uuid,
             'check_out', ${occurredAt}::timestamptz
      FROM "closed"
    ), "logged" AS (
      INSERT INTO "audit_entries" ${AUDIT_INSERT_COLUMNS}
      SELECT ${adminId}::uuid, 'attendance', 'attendance.check_out', 'success',
        'attendance_session', "closed"."id"::text,
        ${auditSummary(summary)}, ${auditDetailsJson({ sessionId })}::jsonb
      FROM "closed"
    )
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM "closed") THEN 'recorded'
        WHEN EXISTS (SELECT 1 FROM "existing") THEN 'already_closed'
        ELSE 'no_open_session'
      END AS "result"
  `, "no_open_session");

  const session = await readSessionById(sessionId);
  return {
    kind,
    session,
    workedText:
      session?.durationSeconds != null ? formatDuration(session.durationSeconds / 60) : null,
  };
}

export type CorrectionOutcome =
  | { kind: "recorded"; session: SessionSnapshot }
  | { kind: "not_found" };

/**
 * Overwrites the stored times for one session after the admin gives a reason. The original events
 * are never deleted: two superseding events are appended, each pointing at the row it replaces.
 */
export async function correctSession(input: {
  sessionId: string;
  settings: Settings;
  adminId: string;
  reason: string;
  checkInAt: Date;
  checkOutAt: Date | null;
}): Promise<CorrectionOutcome> {
  const { sessionId, settings, adminId, reason, checkInAt, checkOutAt } = input;

  const late = isLateInstant(checkInAt, settings);
  const duration =
    checkOutAt === null
      ? null
      : Math.max(0, Math.floor((checkOutAt.getTime() - checkInAt.getTime()) / 1000));

  const summary = `Attendance corrected: ${reason}`;

  const updated = await executeRows<{ id: string }>(sql`
    WITH "before" AS (
      SELECT "check_in_at", "check_out_at", "status", "late"
      FROM "attendance_sessions" WHERE "id" = ${sessionId}::uuid
    ), "updated" AS (
      UPDATE "attendance_sessions" AS "s"
      SET "check_in_at" = ${checkInAt}::timestamptz,
          "check_out_at" = ${checkOutAt}::timestamptz,
          "duration_seconds" = ${duration}::int,
          "status" = ${checkOutAt === null ? "open" : "complete"}::attendance_session_status,
          "late" = ${late},
          "corrected_at" = now(),
          "corrected_by_admin_id" = ${adminId}::uuid,
          "updated_at" = now()
      WHERE "s"."id" = ${sessionId}::uuid
      RETURNING "s"."id", "s"."employee_id"
    ), "events" AS (
      INSERT INTO "attendance_events" (
        "employee_id", "session_id", "admin_id", "type", "occurred_at", "corrects_event_id", "reason"
      )
      SELECT "updated"."employee_id", "updated"."id", ${adminId}::uuid, "kind"."type",
             "kind"."at",
             (
               SELECT "prev"."id" FROM "attendance_events" AS "prev"
               WHERE "prev"."session_id" = "updated"."id"
                 AND "prev"."type" = "kind"."type"
                 AND "prev"."corrects_event_id" IS NULL
               ORDER BY "prev"."occurred_at" DESC LIMIT 1
             ),
             ${reason}
      FROM "updated"
      JOIN (VALUES
        ('check_in'::attendance_event_type, ${checkInAt}::timestamptz),
        ('check_out'::attendance_event_type, ${checkOutAt}::timestamptz)
      ) AS "kind"("type", "at") ON "kind"."at" IS NOT NULL
    ), "logged" AS (
      INSERT INTO "audit_entries" ${AUDIT_INSERT_COLUMNS}
      SELECT ${adminId}::uuid, 'attendance', 'attendance.corrected', 'success',
        'attendance_session', "updated"."id"::text,
        ${auditSummary(summary)},
        ${auditDetailsJson({ reason, late })}::jsonb || jsonb_build_object(
          'before', jsonb_build_object(
            'checkInAt', to_char("was"."check_in_at" AT TIME ZONE 'UTC',
                                 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'checkOutAt', to_char("was"."check_out_at" AT TIME ZONE 'UTC',
                                  'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'status', "was"."status",
            'late', "was"."late"),
          'after', jsonb_build_object(
            'checkInAt', ${checkInAt.toISOString()}::text,
            'checkOutAt', ${checkOutAt === null ? null : checkOutAt.toISOString()}::text,
            'status', ${checkOutAt === null ? "open" : "complete"}::text,
            'late', ${late}::boolean)
        )
      FROM "updated"
      JOIN "before" AS "was" ON true
    )
    SELECT "id" FROM "updated"
  `);

  const session = await readSessionById(sessionId);
  return updated.length > 0 && session
    ? { kind: "recorded", session }
    : { kind: "not_found" };
}
