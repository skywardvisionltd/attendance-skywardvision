import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

const { companyDayOf, rangeBounds } = await import("@/lib/time");
const { firstOfMonth } = await import("@/lib/date-range");
const { getSettings } = await import("@/server/queries/settings");
const {
  filterSessionsByStatus,
  listAttendanceSessions,
  rollupByDay,
  rollupByDepartment,
  rollupByEmployee,
  summariseSessions,
} = await import("@/server/queries/attendance");

const settings = await getSettings();
const now = new Date();
const today = companyDayOf(settings.timezone, now);
const from = firstOfMonth(today);
const bounds = rangeBounds(settings.timezone, from, today);

const sessions = await listAttendanceSessions(
  settings,
  bounds.start,
  bounds.end,
  {},
  today,
  now,
);

const totals = summariseSessions(sessions, today);
const days = rollupByDay(sessions);
const byDepartment = rollupByDepartment(sessions);
const byEmployee = rollupByEmployee(sessions);

const failures: string[] = [];
function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures.push(`${label} ${detail}`);
}

console.log(
  `window ${from} → ${today} · ${sessions.length} sessions · records ${totals.sessions} · ` +
    `in ${totals.checkIns} / out ${totals.checkOuts} · late ${totals.lateSessions} · ` +
    `present now ${totals.presentNow} · minutes ${totals.workedMinutes}`,
);
console.log("days", days);
console.log("byDepartment", byDepartment);
console.log("byEmployee", byEmployee);

check("all status filter is a no-op", filterSessionsByStatus(sessions, "all").length === sessions.length);

const sum = (rows: { employeeDays: number }[]) => rows.reduce((total, row) => total + row.employeeDays, 0);
check("department rollup adds up", sum(byDepartment) === sessions.length, `!= ${sessions.length}`);
check("employee rollup adds up", sum(byEmployee) === sessions.length, `!= ${sessions.length}`);
check(
  "daily rollup adds up",
  days.reduce((total, day) => total + day.employees, 0) === sessions.length,
);

check(
  "per-employee check-ins cover every session",
  byEmployee.every((row) => row.checkIns >= row.checkOuts),
);

for (const day of days) {
  check(
    `past day ${day.companyDay} cannot hold an open session`,
    day.companyDay === today || day.presentNow === 0,
    `presentNow=${day.presentNow}`,
  );
  check(
    `no day mixes open and closed-out ${day.companyDay}`,
    !(day.presentNow > 0 && day.missingCheckOuts > 0),
  );
  check(`worked time is non-negative ${day.companyDay}`, day.workedMinutes >= 0);
}

for (const row of byEmployee) {
  check(`${row.employeeCode}: present ≤ recorded`, row.presentDays <= row.employeeDays);
  check(`${row.employeeCode}: completed ≤ recorded`, row.completedSessions <= row.employeeDays);
  check(`${row.employeeCode}: late ≤ recorded`, row.lateSessions <= row.employeeDays);
  check(
    `${row.employeeCode}: average matches total`,
    row.completedSessions === 0
      ? row.averageWorkedMinutes === 0
      : Math.abs(row.averageWorkedMinutes * row.completedSessions - row.workedMinutes) < 1,
    `${row.averageWorkedMinutes} x ${row.completedSessions} vs ${row.workedMinutes}`,
  );
}

const missing = sessions.filter((session) => session.status === "missing_check_out").length;
check(
  "missing check-outs agree across views",
  byEmployee.reduce((total, row) => total + row.missingCheckOuts, 0) === missing,
);
check(
  "completed sessions agree across views",
  byEmployee.reduce((total, row) => total + row.completedSessions, 0) ===
    sessions.filter((session) => session.status === "complete").length,
);

if (failures.length) {
  console.error("REPORT ROLLUP CHECKS FAILED");
  for (const line of failures) console.error(" -", line);
  process.exit(1);
}
console.log("REPORT ROLLUP CHECKS PASSED");
