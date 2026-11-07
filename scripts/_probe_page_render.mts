/**
 * PART 13 + PART 14 rendered-page checks: the same department row must read the same way on every
 * screen, and the company-settings page must not carry sign-in fields (or the account page the
 * company name). Everything is asserted against HTML the dev server actually streamed.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { createHmac } = await import("node:crypto");
const { asc, eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, departments, employees } = await import("@/db/schema");
const { getSettings } = await import("@/server/queries/settings");

const BASE = process.env.PROBE_BASE_URL ?? "http://localhost:3111";
const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is not set in .env.local");

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
const body = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 600_000, ver: admin.ver }),
).toString("base64url");
const cookie = `sv_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

/** Ampersands come back HTML-escaped, which is what a name like “IT & Media” needs. */
const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function html(path: string) {
  const response = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie } });
  return { code: response.status, text: await response.text() };
}

const settings = await getSettings();
const deptRows = await getDb()
  .select({ id: departments.id, name: departments.name })
  .from(departments)
  .orderBy(asc(departments.name));
const staff = await getDb()
  .select({ id: employees.id, name: employees.fullName, code: employees.employeeCode, dept: departments.name, deptId: employees.departmentId })
  .from(employees)
  .leftJoin(departments, eq(employees.departmentId, departments.id));
const withDept = staff.find((row) => row.dept) ?? staff[0];

const pages = {
  departments: await html("/dashboard/departments"),
  newEmployee: await html("/dashboard/employees/new"),
  editEmployee: await html(`/dashboard/employees/${withDept.id}/edit`),
  employeeDetail: await html(`/dashboard/employees/${withDept.id}`),
  employeeList: await html(`/dashboard/employees?department=${withDept.deptId}`),
  attendance: await html("/dashboard/attendance"),
  reports: await html("/dashboard/reports"),
  dashboard: await html("/dashboard"),
  companySettings: await html("/dashboard/settings"),
  accountSettings: await html("/dashboard/settings/account"),
} as const;

for (const [name, page] of Object.entries(pages)) {
  expect(`${name} renders as a signed-in page`, page.code === 200);
}

for (const dept of deptRows) {
  expect(`departments page lists “${dept.name}”`, pages.departments.text.includes(esc(dept.name)));
  expect(`the employee form offers “${dept.name}”`, pages.newEmployee.text.includes(`>${esc(dept.name)}<`));
  expect(`the edit form offers “${dept.name}”`, pages.editEmployee.text.includes(`>${esc(dept.name)}<`));
  expect(`reports offers “${dept.name}”`, pages.reports.text.includes(esc(dept.name)));
}

const deptLabel = esc(withDept.dept ?? "No department");
expect("the employee detail page states the department the database holds", pages.employeeDetail.text.includes(deptLabel));
expect("the attendance table names the department", pages.attendance.text.includes(deptLabel));
expect("the dashboard department overview names it", pages.dashboard.text.includes(deptLabel));
expect("the department filter narrows the employee list", pages.employeeList.text.includes(withDept.name));
expect("the attendance list carries the employee itself", pages.attendance.text.includes(withDept.name));

const company = pages.companySettings.text;
expect("company settings shows the stored company name", company.includes(`value="${settings.companyName}"`));
expect("company settings shows the stored check-in", company.includes(`value="${settings.standardCheckIn}"`));
expect("company settings shows the stored check-out", company.includes(`value="${settings.standardCheckOut}"`));
expect("company settings shows the stored grace", company.includes(`value="${settings.lateGraceMinutes}"`));
expect("company settings shows the stored timezone", company.includes(`>${settings.timezone.replaceAll("_", " ")}<`));
const stripped = company.replaceAll(/<!-- -->/g, "");
const daysShown = /(\d+) of 7 selected/.exec(stripped);
expect("company settings reports the stored working-day count", daysShown?.[1] === String(settings.workingDays.length));

const dayKeys = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
for (const key of dayKeys) {
  const at = company.indexOf(`id="workingDays-${key}"`);
  const tag = at < 0 ? "" : company.slice(at, company.indexOf(">", at) + 1);
  const stored = settings.workingDays.includes(key);
  expect(`the ${key} checkbox reads ${stored ? "ticked" : "empty"} from the database`, tag.includes(`value="${key}"`) && /\schecked\b/.test(tag) === stored);
}

expect("company settings holds no password field", !company.includes('type="password"'));
expect("company settings holds no username field", !company.includes('name="username"'));
expect("company settings points at the account page", company.includes("/dashboard/settings/account"));
expect("the account page holds no company name field", !pages.accountSettings.text.includes('name="companyName"'));
expect("the account page holds no timezone field", !pages.accountSettings.text.includes('name="timezone"'));
expect("the account page does not offer email sending", !pages.accountSettings.text.toLowerCase().includes("smtp"));
expect("neither settings page mentions OTP", !company.toLowerCase().includes("one-time") && !pages.accountSettings.text.toLowerCase().includes("verification code"));

if (problems.length > 0) {
  console.error("RENDERED PAGE CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("RENDERED PAGE CHECKS PASSED");
