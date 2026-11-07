import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { and, eq, inArray, sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceEvents, attendanceSessions, auditEntries, employees } =
  await import("@/db/schema");
const { getSettings } = await import("@/server/queries/settings");
const { companyDayOf } = await import("@/lib/time");
const { correctSession, markCheckIn, markCheckOut } = await import("@/server/attendance");

const TEST_DAY = "2020-01-06";

const [employee] = await getDb()
  .select({ id: employees.id, code: employees.employeeCode })
  .from(employees)
  .orderBy(employees.employeeCode)
  .limit(1);

if (!employee) throw new Error("No employee in the database to exercise the flow.");

const [admin] = await getDb()
  .select({ id: admins.id })
  .from(admins)
  .limit(1);

if (!admin) throw new Error("No admin in the database.");

const settings = await getSettings();
const now = new Date();
const today = companyDayOf(settings.timezone, now);
console.log({ employee: employee.code, today, timezone: settings.timezone });

await getDb().delete(attendanceSessions).where(eq(attendanceSessions.workDate, TEST_DAY));
await getDb()
  .delete(attendanceEvents)
  .where(sql`${attendanceEvents.occurredAt} < '2020-06-01'`);

const base = Date.parse(`${TEST_DAY}T04:05:00Z`); // 09:05 Asia/Karachi

const first = await markCheckIn({
  employeeId: employee.id,
  settings,
  adminId: admin.id,
  workDate: TEST_DAY,
  occurredAt: new Date(base),
  source: "manual",
});
console.log("check-in #1 ->", first.kind, first.session?.sessionId, first.checkInClock, "late:", first.session?.late);

const second = await markCheckIn({
  employeeId: employee.id,
  settings,
  adminId: admin.id,
  workDate: TEST_DAY,
  occurredAt: new Date(base + 60_000),
  source: "manual",
});
console.log("check-in #2 ->", second.kind, "events so far:", second.session?.sessionId);

const closed = await markCheckOut({
  sessionId: first.session!.sessionId,
  settings,
  adminId: admin.id,
  occurredAt: new Date(base + 8 * 60 * 60_000),
});
console.log("check-out ->", closed.kind, "worked:", closed.workedText, closed.session?.status);

const closedAgain = await markCheckOut({
  sessionId: first.session!.sessionId,
  settings,
  adminId: admin.id,
  occurredAt: new Date(base + 9 * 60 * 60_000),
});
console.log("check-out again ->", closedAgain.kind, closedAgain.session?.durationSeconds);

const corrected = await correctSession({
  sessionId: first.session!.sessionId,
  settings,
  adminId: admin.id,
  reason: "QA harness: admin fixed the recorded times.",
  checkInAt: new Date(base + 10 * 60_000),
  checkOutAt: new Date(base + 7 * 60 * 60_000),
});
console.log("correction ->", corrected.kind, corrected.kind === "recorded" ? corrected.session.status : "");

const events = await getDb()
  .select({
    id: attendanceEvents.id,
    type: attendanceEvents.type,
    occurredAt: attendanceEvents.occurredAt,
    reason: attendanceEvents.reason,
    corrects: attendanceEvents.correctsEventId,
  })
  .from(attendanceEvents)
  .where(eq(attendanceEvents.sessionId, first.session!.sessionId))
  .orderBy(attendanceEvents.occurredAt);
console.table(events.map((e) => ({ type: e.type, at: e.occurredAt.toISOString(), reason: e.reason, corrects: e.corrects ? "yes" : "no" })));

const [sessionRow] = await getDb()
  .select()
  .from(attendanceSessions)
  .where(eq(attendanceSessions.id, first.session!.sessionId))
  .limit(1);
console.log("session:", {
  status: sessionRow.status,
  late: sessionRow.late,
  workDate: sessionRow.workDate,
  checkIn: sessionRow.checkInAt.toISOString(),
  checkOut: sessionRow.checkOutAt?.toISOString(),
  durationSeconds: sessionRow.durationSeconds,
  correctedAt: sessionRow.correctedAt?.toISOString(),
});

const audits = await getDb()
  .select({ action: auditEntries.action, summary: auditEntries.summary })
  .from(auditEntries)
  .where(inArray(auditEntries.entityId, [first.session!.sessionId, corrected.kind === "recorded" ? corrected.session.sessionId : "0"]))
  .orderBy(auditEntries.createdAt);
console.table(audits);

// The duplicate guard must also hold from the raw-database side.
const clash = await getDb()
  .execute(sql`
    INSERT INTO "attendance_sessions" ("employee_id", "work_date", "check_in_at")
    VALUES (${employee.id}::uuid, ${TEST_DAY}::date, now())
    ON CONFLICT DO NOTHING
    RETURNING "id"
  `);
console.log("direct duplicate insert blocked:", (clash as { rows: unknown[] }).rows.length === 0);

const cleanup = await getDb()
  .delete(attendanceSessions)
  .where(eq(attendanceSessions.workDate, TEST_DAY))
  .returning({ id: attendanceSessions.id });
await getDb()
  .delete(attendanceEvents)
  .where(sql`${and(eq(attendanceEvents.employeeId, employee.id), sql`${attendanceEvents.occurredAt} < '2020-06-01'`)}`);
await getDb()
  .delete(auditEntries)
  .where(eq(auditEntries.entityId, first.session!.sessionId));
console.log("cleanup removed sessions:", cleanup.length);

const leftovers = await getDb()
  .select({ n: sql`count(*)::int`.as("n") })
  .from(attendanceEvents)
  .where(sql`${attendanceEvents.occurredAt} < '2020-06-01'`);
console.log("leftover test events:", leftovers[0]?.n);

const problems: string[] = [];
const expect = (label: string, ok: boolean) => {
  if (!ok) problems.push(label);
};

expect("first check-in records a session", first.kind === "recorded" && Boolean(first.session));
expect("repeat check-in reuses the open session", second.kind === "already_open" && second.session?.sessionId === first.session?.sessionId);
expect("check-out closes the session", closed.kind === "recorded" && closed.session?.status === "complete");
expect("repeat check-out changes nothing", closedAgain.kind === "already_closed" && closedAgain.session?.durationSeconds === 28800);
expect("correction is accepted", corrected.kind === "recorded" && corrected.session?.status === "complete");
expect("correction recomputes the duration", sessionRow.durationSeconds === 24600);
expect("correction stamps the session", sessionRow.correctedAt !== null);
expect("original events survive a correction", events.length === 4 && events.filter((e) => e.corrects === null).length === 2);
expect("duplicate is blocked at the database", (clash as { rows: unknown[] }).rows.length === 0);
expect("cleanup leaves nothing behind", cleanup.length === 1 && (leftovers[0]?.n ?? 0) === 0);

if (problems.length > 0) {
  console.error("ATTENDANCE FLOW CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("ATTENDANCE FLOW CHECKS PASSED");
