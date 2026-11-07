import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

const { companyDayOf } = await import("@/lib/time");
const { shiftCalendarDate } = await import("@/lib/date-range");
const { getSettings } = await import("@/server/queries/settings");
const { getDailySummary, listDailyRoster } = await import("@/server/queries/attendance");

const settings = await getSettings();
const now = new Date();
const today = companyDayOf(settings.timezone, now);

console.log(`timezone ${settings.timezone} · today ${today} · standard check-in ${settings.standardCheckIn}`);

async function check(day: string, filters: Record<string, string> = {}) {
  const roster = await listDailyRoster(settings, day, today, now, filters);
  const summary = await getDailySummary(day, today, filters);

  const withoutSession = roster.filter((row) => row.session === null).length;
  const withSession = roster.length - withoutSession;

  console.log(
    `${day}${JSON.stringify(filters)} -> roster ${roster.length} · rows with a session ${withSession} · ` +
      `summary {in:${summary.checkedIn}, out:${summary.checkedOut}, present:${summary.currentlyPresent}, ` +
      `not:${summary.notCheckedIn}, late:${summary.lateArrivals}, missing:${summary.missingCheckOuts}, ` +
      `worked:${Math.round(summary.workedMinutes)}m}`,
  );

  const problems: string[] = [];
  if (summary.totalEmployees !== roster.length) {
    problems.push(`totalEmployees ${summary.totalEmployees} != roster rows ${roster.length}`);
  }
  if (summary.notCheckedIn !== withoutSession) {
    problems.push(`notCheckedIn ${summary.notCheckedIn} != rows without a session ${withoutSession}`);
  }
  if (summary.checkedIn !== withSession) {
    problems.push(`checkedIn ${summary.checkedIn} != rows with a session ${withSession}`);
  }
  if (summary.checkedOut + summary.missingCheckOuts > summary.checkedIn) {
    problems.push("checked out plus missing check-outs exceeds check-ins");
  }
  if (roster.some((row) => row.session && row.session.companyDay !== day)) {
    problems.push("a joined session carries a different work date");
  }

  for (const problem of problems) console.log(`  ! ${problem}`);
  return problems.length === 0;
}

let ok = true;
ok = (await check(today)) && ok;
ok = (await check(shiftCalendarDate(today, -1))) && ok;
ok = (await check(shiftCalendarDate(today, -7))) && ok;
ok = (await check(today, { search: "zzz-no-such-person" })) && ok;
ok = (await check(today, { departmentId: "none" })) && ok;
// The page clamps anything past today, so a future probe is only checked for the roster join.
ok = (await check(shiftCalendarDate(today, 3))) && ok;

const sample = await listDailyRoster(settings, today, today, now);
console.log(
  "row shapes:",
  sample.map((row) => `${row.employeeCode} ${row.employeeStatus} ${row.session?.status ?? "none"}`).join(", "),
);

console.log(ok ? "DAILY SHEET CHECKS PASSED" : "DAILY SHEET CHECKS FAILED");
