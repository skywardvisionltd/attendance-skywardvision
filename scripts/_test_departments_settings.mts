/**
 * PART 13 + PART 14 verification against the real Neon database.
 *
 * Departments are exercised through the same statements the Server Actions run, and company
 * settings through the same singleton upsert. Anything this script changes on a real row it puts
 * back and re-checks, so the closing state equals the opening one.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { asc, count, eq, isNotNull, isNull } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const {
  attendanceEvents,
  attendanceSessions,
  companySettings,
  departments,
  employees,
} = await import("@/db/schema");
const { companyDayOf, formatClock } = await import("@/lib/time");
const { departmentSchema, settingsSchema } = await import("@/server/validation");
const { departmentChoices, departmentTotals, listDepartments } = await import("@/server/queries/departments");

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

async function employeeIdsIn(departmentId: string) {
  const rows = await getDb()
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.departmentId, departmentId))
    .orderBy(asc(employees.id));
  return rows.map((row) => row.id).join(",");
}

/** Everything time-related, so a settings write can be proven not to have touched it. */
async function historyFingerprint() {
  const [events, sessions] = await Promise.all([
    getDb()
      .select({
        id: attendanceEvents.id,
        type: attendanceEvents.type,
        at: attendanceEvents.occurredAt,
        created: attendanceEvents.createdAt,
        corrects: attendanceEvents.correctsEventId,
      })
      .from(attendanceEvents)
      .orderBy(asc(attendanceEvents.id)),
    getDb()
      .select({
        id: attendanceSessions.id,
        workDate: attendanceSessions.workDate,
        status: attendanceSessions.status,
        late: attendanceSessions.late,
        inAt: attendanceSessions.checkInAt,
        outAt: attendanceSessions.checkOutAt,
        seconds: attendanceSessions.durationSeconds,
      })
      .from(attendanceSessions)
      .orderBy(asc(attendanceSessions.id)),
  ]);
  return JSON.stringify({ events, sessions });
}

// ------------------------------------------------------------------ PART 13: departments

const baselineDepartments = await getDb()
  .select({ id: departments.id, name: departments.name, active: departments.active })
  .from(departments)
  .orderBy(asc(departments.id));
const suffix = Math.random().toString(36).slice(2, 7);
const [fixture] = await getDb()
  .insert(departments)
  .values({ name: `qa-dept-${suffix}` })
  .returning();

expect("creating a department stores it active", fixture.active === true);

let clash: unknown = null;
try {
  await getDb().insert(departments).values({ name: fixture.name });
} catch (error) {
  clash = error;
}
expect("a duplicate department name is refused", clash !== null);
expect("a blank department name is refused by validation", !departmentSchema.safeParse({ name: "   " }).success);
expect("an over-long department name is refused", !departmentSchema.safeParse({ name: "d".repeat(81) }).success);

const renamed = `${fixture.name}-renamed`;
await getDb().update(departments).set({ name: renamed, updatedAt: new Date() }).where(eq(departments.id, fixture.id));
const [afterRename] = await getDb().select().from(departments).where(eq(departments.id, fixture.id));
expect("renaming edits the existing row instead of adding one", afterRename.id === fixture.id);
expect("renaming stores the new name", afterRename.name === renamed);

const searchable = await listDepartments(renamed.slice(0, 8).toUpperCase());
expect("department search matches case-insensitively", searchable.some((row) => row.id === fixture.id));
expect("search treats a percent sign literally", (await listDepartments("%")).length === 0);

const listed = await listDepartments();
const countsAgree = await Promise.all(
  listed.map(async (row) => {
    const [direct] = await getDb()
      .select({ n: count(employees.id) })
      .from(employees)
      .where(eq(employees.departmentId, row.id));
    return direct.n === row.employeeCount;
  }),
);
expect("every department shows the employee count the database holds", countsAgree.every(Boolean));

const totals = await departmentTotals();
const [directDepts] = await getDb().select({ n: count() }).from(departments);
const [directActive] = await getDb().select({ n: count() }).from(departments).where(eq(departments.active, true));
const [directAssigned] = await getDb()
  .select({ n: count() })
  .from(employees)
  .where(isNotNull(employees.departmentId));
expect(
  "the summary card counts each table once, never once per joined employee",
  totals.total === directDepts.n &&
    totals.active === directActive.n &&
    totals.inactive === directDepts.n - directActive.n &&
    totals.assigned === directAssigned.n,
);

// Employee association is proven on a real department that actually has employees.
const populated = listed.find((row) => row.employeeCount > 0);
if (populated) {
  const before = await employeeIdsIn(populated.id);
  await getDb().update(departments).set({ active: false, updatedAt: new Date() }).where(eq(departments.id, populated.id));
  expect("deactivating keeps every employee assigned", (await employeeIdsIn(populated.id)) === before);
  expect(
    "an inactive department stops offering itself to new employees",
    !(await departmentChoices()).some((row) => row.value === populated.id),
  );
  expect(
    "an employee already in it keeps that department when editing",
    (await departmentChoices(populated.id)).some(
      (row) => row.value === populated.id && /\(inactive\)$/.test(row.label),
    ),
  );
  await getDb().update(departments).set({ active: true, updatedAt: new Date() }).where(eq(departments.id, populated.id));
  expect(
    "reactivating returns it to the choices",
    (await departmentChoices()).some((row) => row.value === populated.id && !/\(inactive\)$/.test(row.label)),
  );
  expect("the flag round-trip left every assignment alone", (await employeeIdsIn(populated.id)) === before);
} else {
  expect("a department with employees exists to test association against", false);
}

await getDb().delete(departments).where(eq(departments.id, fixture.id));
const afterFixture = await getDb()
  .select({ id: departments.id, name: departments.name, active: departments.active })
  .from(departments)
  .orderBy(asc(departments.id));
expect("the fixture department is gone", afterFixture.length === baselineDepartments.length);
expect(
  "every pre-existing department is exactly as it was",
  JSON.stringify(afterFixture) === JSON.stringify(baselineDepartments),
);

// ------------------------------------------------------------------ PART 14: company settings

const [settingsBefore] = await getDb().select().from(companySettings).where(eq(companySettings.id, 1));
const historyBefore = await historyFingerprint();

const draft = {
  companyName: `${settingsBefore.companyName} QA`,
  timezone: "America/New_York",
  standardCheckIn: "08:30",
  standardCheckOut: "16:30",
  lateGraceMinutes: 15,
  workingDays: ["mon", "tue", "wed", "thu", "fri"],
};
expect("the settings form accepts a complete draft", settingsSchema.safeParse(draft).success);

// The statement behind updateSettingsAction, run as written there.
await getDb()
  .insert(companySettings)
  .values({ id: 1, ...draft })
  .onConflictDoUpdate({ target: companySettings.id, set: { ...draft, updatedAt: new Date() } });

const [saved] = await getDb().select().from(companySettings).where(eq(companySettings.id, 1));
expect("company name persisted", saved.companyName === draft.companyName);
expect("timezone persisted", saved.timezone === draft.timezone);
expect("standard check-in persisted", saved.standardCheckIn === draft.standardCheckIn);
expect("standard check-out persisted", saved.standardCheckOut === draft.standardCheckOut);
expect("late grace persisted", saved.lateGraceMinutes === draft.lateGraceMinutes);
expect("working days persisted", JSON.stringify(saved.workingDays) === JSON.stringify(draft.workingDays));

const [rowCount] = await getDb().select({ n: count() }).from(companySettings);
expect("the settings row stays a singleton", rowCount.n === 1 && saved.id === 1);
expect("history survives a settings write", (await historyFingerprint()) === historyBefore);

// One stored instant read in both zones: the setting moves the display, never the record.
const instant = new Date("2026-11-06T22:30:00.000Z");
expect(
  "the company timezone drives how a clock reads",
  formatClock(instant, "Asia/Karachi") !== formatClock(instant, "America/New_York"),
);
expect(
  "the company timezone drives which working day it is",
  companyDayOf("Asia/Karachi", instant) === "2026-11-07" && companyDayOf("America/New_York", instant) === "2026-11-06",
);

// A correction rewrites the instants and deliberately leaves the day where it was filed, so only
// untouched sessions are held to the check-in-zone rule — the same exemption `_qa_db_integrity` uses.
const storedDays = await getDb()
  .select({ workDate: attendanceSessions.workDate, checkInAt: attendanceSessions.checkInAt })
  .from(attendanceSessions)
  .where(isNull(attendanceSessions.correctedAt));
expect(
  "stored work dates still reflect the zone used at check-in",
  storedDays.every((row) => row.workDate === companyDayOf(settingsBefore.timezone, row.checkInAt)),
);

expect("an unknown timezone is refused", !settingsSchema.safeParse({ ...draft, timezone: "Mars/Olympus" }).success);
expect("an empty working week is refused", !settingsSchema.safeParse({ ...draft, workingDays: [] }).success);
expect("a malformed start time is refused", !settingsSchema.safeParse({ ...draft, standardCheckIn: "25:99" }).success);
expect("an out-of-range grace is refused", !settingsSchema.safeParse({ ...draft, lateGraceMinutes: "9999" }).success);
expect("a blank company name is refused", !settingsSchema.safeParse({ ...draft, companyName: "   " }).success);

const original = {
  companyName: settingsBefore.companyName,
  timezone: settingsBefore.timezone,
  standardCheckIn: settingsBefore.standardCheckIn,
  standardCheckOut: settingsBefore.standardCheckOut,
  lateGraceMinutes: settingsBefore.lateGraceMinutes,
  workingDays: settingsBefore.workingDays,
};
await getDb()
  .insert(companySettings)
  .values({ id: 1, ...original })
  .onConflictDoUpdate({ target: companySettings.id, set: original });

const [restored] = await getDb().select().from(companySettings).where(eq(companySettings.id, 1));
const sameSixFields = JSON.stringify(original) === JSON.stringify({
  companyName: restored.companyName,
  timezone: restored.timezone,
  standardCheckIn: restored.standardCheckIn,
  standardCheckOut: restored.standardCheckOut,
  lateGraceMinutes: restored.lateGraceMinutes,
  workingDays: restored.workingDays,
});
expect("every company setting was put back exactly", sameSixFields);
expect("the closing history equals the opening one", (await historyFingerprint()) === historyBefore);

if (problems.length > 0) {
  console.error("DEPARTMENT + SETTINGS CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("DEPARTMENT + SETTINGS CHECKS PASSED");
