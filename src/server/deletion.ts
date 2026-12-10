import "server-only";
import { eq, sql } from "drizzle-orm";
import { executeRows, getDb, runInTransaction, type SqlStatement } from "@/db/client";
import { employeePublicProfiles, employees } from "@/db/schema";
import { DEFAULT_TIMEZONE, rangeBounds } from "@/lib/time";

/**
 * The only place in the application that destroys rows. Everything here is reached from an action
 * that has already re-checked the administrator password, so these functions carry no authority of
 * their own: they exist to keep the deletion order in one reviewable file instead of scattered call
 * sites.
 *
 * The schema cascades from `employees`, but relying on the cascade alone would leave the profile's
 * live share link behind as an unreferenced row, so the child tables are emptied explicitly and the
 * person is deleted last.
 */

export type EmployeeDeletionCounts = {
  fullName: string;
  employeeCode: string;
  attendanceSessions: number;
  attendanceEvents: number;
  credentials: number;
  addresses: number;
  faceProfiles: number;
};

/**
 * How much work one employee owns, counted while the rows are still there. A single statement so
 * the numbers cannot disagree with each other the way six round-trips over HTTP could.
 */
export async function readEmployeeDeletionCounts(
  employeeId: string,
): Promise<EmployeeDeletionCounts | null> {
  const [row] = await getDb()
    .select({
      fullName: employees.fullName,
      employeeCode: employees.employeeCode,
      attendanceSessions:
        sql<number>`(SELECT count(*)::int FROM attendance_sessions WHERE employee_id = ${employeeId})`,
      attendanceEvents:
        sql<number>`(SELECT count(*)::int FROM attendance_events WHERE employee_id = ${employeeId})`,
      credentials:
        sql<number>`(SELECT count(*)::int FROM qr_credentials WHERE employee_id = ${employeeId})`,
      addresses:
        sql<number>`(SELECT count(*)::int FROM employee_slugs WHERE employee_id = ${employeeId})`,
      faceProfiles:
        sql<number>`(SELECT count(*)::int FROM employee_face_profiles WHERE employee_id = ${employeeId})`,
    })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);

  return row ?? null;
}

/**
 * Removes one employee and everything that belongs to them: attendance history, QR credentials,
 * face template, public profile, live share link, and every readable address they ever held. Runs
 * as a single transaction, so a failure part-way leaves the roster exactly as it was.
 *
 * `face_recognition_logs` is deleted by employee rather than left to its `ON DELETE SET NULL`,
 * because an anonymous row that still carries a similarity score against nobody is not a record
 * worth keeping — and a person who has been removed from the roster should not leave a trail of
 * biometric comparisons behind them.
 */
export async function deleteEmployeePermanently(employeeId: string): Promise<void> {
  const [profile] = await getDb()
    .select({ tokenId: employeePublicProfiles.activeTokenId })
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, employeeId))
    .limit(1);

  const statements: SqlStatement[] = [
    "attendance_events",
    "attendance_sessions",
    "qr_credentials",
    "face_recognition_logs",
    "employee_face_profiles",
    "employee_public_profiles",
    "employee_slugs",
  ].map((table) => ({
    text: `DELETE FROM ${table} WHERE employee_id = $1`,
    params: [employeeId],
  }));

  // The live link row is reachable only through the profile pointer, so it is captured before the
  // profile disappears and removed after it. Revoked predecessors cannot be attributed to a person
  // — `share_tokens` stores no employee id — and stay behind as dead, unresolvable rows.
  if (profile?.tokenId) {
    statements.push({ text: "DELETE FROM share_tokens WHERE id = $1", params: [profile.tokenId] });
  }

  statements.push({ text: "DELETE FROM employees WHERE id = $1", params: [employeeId] });

  await runInTransaction(statements);
}

/**
 * Destroys one face registration. The template goes with it — a stored biometric that has been
 * "revoked" but can still be opened has not been revoked — while the employee, their attendance
 * history and any face-sourced sessions they already earned all stay exactly as they were.
 * `face_recognition_logs` keys on the employee, not the profile, so the attempts a person made
 * remain as an ordinary operational record; none of them holds anything biometric.
 * One statement, so the driver's implicit transaction already covers it.
 */
export async function removeFaceRegistration(profileId: string): Promise<boolean> {
  const rows = await executeRows<{ employeeId: string }>(
    sql`DELETE FROM employee_face_profiles WHERE id = ${profileId} RETURNING employee_id`,
  );

  return rows.length > 0;
}

/**
 * Deletes one department. The employee foreign key is `ON DELETE SET NULL`, so nobody is removed
 * and no history is touched; every person in this department becomes unassigned, which each screen
 * reports as "Untitled".
 */
export async function deleteDepartment(departmentId: string): Promise<void> {
  await runInTransaction([{ text: "DELETE FROM departments WHERE id = $1", params: [departmentId] }]);
}

/** People still hanging off a department, so the confirmation can say who moves where. */
export async function countDepartmentMembers(departmentId: string): Promise<number> {
  const [row] = await executeRows<{ count: number }>(
    sql`SELECT (SELECT count(*)::int FROM employees WHERE department_id = ${departmentId}) AS count`,
  );

  return row?.count ?? 0;
}

export type ResetTally = {
  employees: number;
  departments: number;
  attendanceSessions: number;
  attendanceEvents: number;
  credentials: number;
  faceProfiles: number;
  recognitionLogs: number;
  profiles: number;
  addresses: number;
  links: number;
};

/** Rows the wipe will remove, counted before anything is destroyed so the dialog can state them. */
export async function readResetTally(): Promise<ResetTally | null> {
  const [row] = await executeRows<ResetTally>(
    sql`SELECT
      (SELECT count(*)::int FROM employees)                AS "employees",
      (SELECT count(*)::int FROM departments)              AS "departments",
      (SELECT count(*)::int FROM attendance_sessions)      AS "attendanceSessions",
      (SELECT count(*)::int FROM attendance_events)        AS "attendanceEvents",
      (SELECT count(*)::int FROM qr_credentials)           AS "credentials",
      (SELECT count(*)::int FROM employee_face_profiles)   AS "faceProfiles",
      (SELECT count(*)::int FROM face_recognition_logs)    AS "recognitionLogs",
      (SELECT count(*)::int FROM employee_public_profiles) AS "profiles",
      (SELECT count(*)::int FROM employee_slugs)           AS "addresses",
      (SELECT count(*)::int FROM share_tokens)             AS "links"`,
  );

  return row ?? null;
}

/**
 * Empties the company: roster, departments, attendance history, credentials, face templates and
 * recognition attempts, public profiles, addresses and every share link. The administrator account,
 * company settings and the directory configuration survive — without them there is no way back in.
 * Nothing else records that this happened: `npm run db:backup` is the only copy of what went.
 */
export async function resetCompanyData(): Promise<void> {
  // Children before parents. `departments` is last because `employees.department_id` points at it,
  // and `share_tokens` sits after the profiles that reference it.
  const tables = [
    "attendance_events",
    "attendance_sessions",
    "qr_credentials",
    "face_recognition_logs",
    "employee_face_profiles",
    "employee_public_profiles",
    "employee_slugs",
    "share_tokens",
    "employees",
    "departments",
  ];

  await runInTransaction(tables.map((table) => ({ text: `DELETE FROM ${table}` })));
}

/**
 * Sessions the range delete would remove, counted by the same predicate it deletes on. The reports
 * screen shows this number before anything is destroyed, so what the admin reads is what goes —
 * including when the report on screen is filtered down to one person or one department.
 */
export async function countAttendanceBetween(fromDay: string, toDay: string): Promise<number> {
  const [row] = await executeRows<{ count: number }>(
    sql`SELECT (SELECT count(*)::int FROM attendance_sessions
          WHERE work_date >= ${fromDay} AND work_date <= ${toDay}) AS count`,
  );

  return row?.count ?? 0;
}

/**
 * Attendance inside one inclusive date range for every employee — the rows behind the reports
 * screen. The predicate is a date, not a person, so a filtered report still clears the whole window.
 * Events are removed on both keys: through the session they belong to, and by timestamp, so a
 * correction logged against a day whose session is already gone does not survive its own report.
 */
export async function deleteAttendanceBetween(
  fromDay: string,
  toDay: string,
): Promise<number> {
  const before = await countAttendanceBetween(fromDay, toDay);

  // `occurred_at` is a UTC instant while `work_date` is a company-calendar day, so the timestamp
  // predicate must use the same company-day window the sessions are bucketed by — a bare
  // `$1::date` compares in UTC and would destroy (or spare) hours of events at each boundary.
  const [setting] = await executeRows<{ timezone: string }>(
    sql`SELECT timezone FROM company_settings WHERE id = 1`,
  );
  const bounds = rangeBounds(setting?.timezone ?? DEFAULT_TIMEZONE, fromDay, toDay);

  await runInTransaction([
    {
      text: `DELETE FROM attendance_events
             WHERE session_id IN (
               SELECT id FROM attendance_sessions WHERE work_date >= $1 AND work_date <= $2)`,
      params: [fromDay, toDay],
    },
    {
      text: `DELETE FROM attendance_events
             WHERE occurred_at >= $1 AND occurred_at < $2`,
      params: [bounds.start.toISOString(), bounds.end.toISOString()],
    },
    {
      text: "DELETE FROM attendance_sessions WHERE work_date >= $1 AND work_date <= $2",
      params: [fromDay, toDay],
    },
  ]);

  return before;
}
