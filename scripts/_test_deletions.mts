import type { SQLWrapper } from "drizzle-orm";
import type { AnyPgTable } from "drizzle-orm/pg-core";
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

/**
 * Destructive-flow suite. Every row it touches is a probe row it creates in this run, and the
 * cleanup removes exactly those — the project rule that a fixture cleanup may only delete rows its
 * own probe created. The attendance window is in 2001 so no real shift can fall inside it.
 *
 * `resetCompanyData()` is deliberately not exercised: it would empty the live branch.
 *
 *   NODE_OPTIONS="--conditions=react-server" npx tsx scripts/_test_deletions.mts
 */
const { and, eq, sql } = await import("drizzle-orm");
const { getDb, runInTransaction } = await import("@/db/client");
const {
  attendanceEvents,
  attendanceSessions,
  departments,
  employeePublicProfiles,
  employeeSlugs,
  employees,
  qrCredentials,
  shareTokens,
} = await import("@/db/schema");
const {
  deleteAttendanceBetween,
  deleteDepartment,
  deleteEmployeePermanently,
  readEmployeeDeletionCounts,
} = await import("@/server/deletion");
const { createShareToken } = await import("@/server/share-tokens");
const { hashPassword } = await import("@/lib/password");

const CODE = "ZZ-DEL-SELFTEST";
const SLUG = "zz-del-selftest-probe";
const DEPARTMENT = "ZZ Del Selftest Dept";
const DAY = "2001-03-05";
const RANGE_FROM = "2001-03-01";
const RANGE_TO = "2001-03-31";
const OUTSIDE_DAY = "2001-04-20";

let failures = 0;
let probeDepartmentId: string | undefined;

function check(label: string, passed: boolean, detail = "") {
  if (!passed) failures += 1;
  console.log(`${passed ? "  ok   " : "  FAIL "} ${label}${detail ? ` — ${detail}` : ""}`);
}

async function countRows(table: AnyPgTable, ...conditions: SQLWrapper[]): Promise<number> {
  const query = getDb().select({ n: sql<number>`count(*)::int` }).from(table);
  const rows = conditions.length ? await query.where(and(...conditions)) : await query;
  return Number(rows[0]?.n ?? -1);
}

/** Rows a probe employee owns, across every table an employee delete is meant to reach. */
async function countForEmployee(employeeId: string) {
  return {
    employees: await countRows(employees, eq(employees.id, employeeId)),
    sessions: await countRows(attendanceSessions, eq(attendanceSessions.employeeId, employeeId)),
    events: await countRows(attendanceEvents, eq(attendanceEvents.employeeId, employeeId)),
    credentials: await countRows(qrCredentials, eq(qrCredentials.employeeId, employeeId)),
    profiles: await countRows(
      employeePublicProfiles,
      eq(employeePublicProfiles.employeeId, employeeId),
    ),
    slugs: await countRows(employeeSlugs, eq(employeeSlugs.employeeId, employeeId)),
  };
}

async function cleanup() {
  await getDb().delete(employees).where(sql`${employees.employeeCode} LIKE ${`${CODE}%`}`);
  await getDb().delete(departments).where(eq(departments.name, DEPARTMENT));
}

async function insertEmployee(suffix: string, fullName: string) {
  const [row] = await getDb()
    .insert(employees)
    .values({ employeeCode: `${CODE}${suffix}`, fullName, status: "active" })
    .returning({ id: employees.id });
  return row.id;
}

async function main() {
  const [admin] = await getDb()
    .select({ id: sql`"id"`.as("id") })
    .from(sql`"admins"`)
    .limit(1);
  if (!admin) throw new Error("No admin in the database.");

  await cleanup();

  // ------------------------------------------------ fixture: one employee owning everything
  const employeeId = await insertEmployee("", "Del Selftest Probe");

  const [department] = await getDb()
    .insert(departments)
    .values({ name: DEPARTMENT })
    .returning({ id: departments.id });
  probeDepartmentId = department.id;

  await getDb()
    .update(employees)
    .set({ departmentId: probeDepartmentId })
    .where(eq(employees.id, employeeId));

  const [credential] = await getDb()
    .insert(qrCredentials)
    .values({
      employeeId,
      tokenHash: `zz-del-hash-${Date.now()}`,
      tokenCiphertext: "ciphertext",
      tokenIv: "iv",
      tokenTag: "tag",
    })
    .returning({ id: qrCredentials.id });

  const [session] = await getDb()
    .insert(attendanceSessions)
    .values({
      employeeId,
      workDate: DAY,
      status: "complete",
      source: "manual",
      checkInAt: new Date(`${DAY}T09:00:00Z`),
      checkOutAt: new Date(`${DAY}T17:00:00Z`),
      durationSeconds: 28800,
      checkInCredentialId: credential.id,
    })
    .returning({ id: attendanceSessions.id });

  await getDb().insert(attendanceEvents).values([
    {
      employeeId,
      sessionId: session.id,
      qrCredentialId: credential.id,
      type: "check_in",
      occurredAt: new Date(`${DAY}T09:00:00Z`),
    },
    {
      employeeId,
      sessionId: session.id,
      type: "check_out",
      occurredAt: new Date(`${DAY}T17:00:00Z`),
    },
  ]);

  const link = await createShareToken("profile");
  await getDb().insert(employeePublicProfiles).values({
    employeeId,
    status: "published",
    activeTokenId: link.id,
    passwordHash: await hashPassword("probe-password-1"),
  });
  await getDb().insert(employeeSlugs).values({ slug: SLUG, employeeId });

  console.log("\nemployee hard delete");

  const counts = await readEmployeeDeletionCounts(employeeId);
  check(
    "tally sees the rows before they go",
    counts !== null &&
      counts.attendanceSessions === 1 &&
      counts.attendanceEvents === 2 &&
      counts.credentials === 1 &&
      counts.addresses === 1,
    JSON.stringify(counts),
  );

  await deleteEmployeePermanently(employeeId);

  const after = await countForEmployee(employeeId);
  check("employee row gone", after.employees === 0, `count=${after.employees}`);
  check("attendance sessions gone", after.sessions === 0, `count=${after.sessions}`);
  check("attendance events gone", after.events === 0, `count=${after.events}`);
  check("qr credential gone", after.credentials === 0, `count=${after.credentials}`);
  check("public profile gone", after.profiles === 0, `count=${after.profiles}`);
  check("readable address gone", after.slugs === 0, `count=${after.slugs}`);
  // Why this is done by hand instead of trusting the cascade: a token row is only reachable through
  // the profile pointer, so the cascade alone would leave it alive and permanently unresolvable.
  const tokenLeft = await countRows(shareTokens, eq(shareTokens.id, link.id));
  check("live share token row gone", tokenLeft === 0, `count=${tokenLeft}`);

  console.log("\ndepartment delete keeps the people");

  const survivorId = await insertEmployee("-B", "Del Selftest Survivor");
  await getDb()
    .update(employees)
    .set({ departmentId: probeDepartmentId })
    .where(eq(employees.id, survivorId));

  await deleteDepartment(probeDepartmentId);

  const [survivor] = await getDb()
    .select({ id: employees.id, departmentId: employees.departmentId })
    .from(employees)
    .where(eq(employees.id, survivorId))
    .limit(1);
  const departmentGone = await countRows(departments, eq(departments.id, probeDepartmentId));

  check("department row gone", departmentGone === 0, `count=${departmentGone}`);
  check("employee survived the delete", Boolean(survivor));
  check(
    "employee is now unassigned",
    survivor?.departmentId === null,
    `departmentId=${survivor?.departmentId}`,
  );
  probeDepartmentId = undefined;

  console.log("\nattendance range delete");

  const rangeId = await insertEmployee("-C", "Del Selftest Range");
  const days = await getDb()
    .insert(attendanceSessions)
    .values([
      {
        employeeId: rangeId,
        workDate: RANGE_FROM,
        status: "open",
        source: "manual",
        checkInAt: new Date(`${RANGE_FROM}T09:00:00Z`),
      },
      {
        employeeId: rangeId,
        workDate: DAY,
        status: "complete",
        source: "manual",
        checkInAt: new Date(`${DAY}T09:00:00Z`),
        checkOutAt: new Date(`${DAY}T17:00:00Z`),
      },
      {
        // Deliberately outside the window: this row must still be here afterwards.
        employeeId: rangeId,
        workDate: OUTSIDE_DAY,
        status: "complete",
        source: "manual",
        checkInAt: new Date(`${OUTSIDE_DAY}T09:00:00Z`),
        checkOutAt: new Date(`${OUTSIDE_DAY}T17:00:00Z`),
      },
    ])
    .returning({ id: attendanceSessions.id, workDate: attendanceSessions.workDate });

  await getDb().insert(attendanceEvents).values(
    days.map((row) => ({
      employeeId: rangeId,
      sessionId: row.id,
      type: "check_in" as const,
      occurredAt: new Date(`${row.workDate}T09:00:00Z`),
    })),
  );

  const reported = await deleteAttendanceBetween(RANGE_FROM, RANGE_TO);

  const insideLeft = await countRows(
    attendanceSessions,
    eq(attendanceSessions.employeeId, rangeId),
    sql`${attendanceSessions.workDate} <= ${RANGE_TO}`,
  );
  const outsideLeft = await countRows(
    attendanceSessions,
    eq(attendanceSessions.employeeId, rangeId),
    sql`${attendanceSessions.workDate} > ${RANGE_TO}`,
  );
  const eventsInLeft = await countRows(
    attendanceEvents,
    eq(attendanceEvents.employeeId, rangeId),
    sql`${attendanceEvents.occurredAt} < ${"2001-04-01"}`,
  );
  const eventsOutLeft = await countRows(
    attendanceEvents,
    eq(attendanceEvents.employeeId, rangeId),
    sql`${attendanceEvents.occurredAt} >= ${"2001-04-01"}`,
  );

  check("reported at least the two probe days", reported >= 2, `reported=${reported}`);
  check("in-range sessions removed", insideLeft === 0, `count=${insideLeft}`);
  check("out-of-range session untouched", outsideLeft === 1, `count=${outsideLeft}`);
  check("in-range events removed", eventsInLeft === 0, `count=${eventsInLeft}`);
  check("out-of-range event untouched", eventsOutLeft === 1, `count=${eventsOutLeft}`);

  console.log("\ntransaction rolls back a partial delete");

  const sessionsBeforeTx = await countRows(
    attendanceSessions,
    eq(attendanceSessions.employeeId, rangeId),
  );
  let raised = false;
  try {
    await runInTransaction([
      { text: "DELETE FROM attendance_sessions WHERE employee_id = $1", params: [rangeId] },
      { text: "DELETE FROM no_such_table_whatever", params: [] },
    ]);
  } catch {
    raised = true;
  }
  const sessionsAfterTx = await countRows(
    attendanceSessions,
    eq(attendanceSessions.employeeId, rangeId),
  );

  check("the failing statement raised", raised);
  check(
    "the earlier statement was rolled back",
    sessionsAfterTx === sessionsBeforeTx,
    `before=${sessionsBeforeTx} after=${sessionsAfterTx}`,
  );
  check(
    "the probe employee still exists",
    (await countRows(employees, eq(employees.id, rangeId))) === 1,
  );
}

try {
  await main();
} finally {
  await cleanup().catch((error) => console.log("cleanup failed:", (error as Error).message));
}

console.log(`\n${failures === 0 ? "PASS" : `FAIL (${failures})`} — deletions\n`);
process.exit(failures === 0 ? 0 : 1);
