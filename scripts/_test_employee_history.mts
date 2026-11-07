import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import type { ReportDataset } from "@/server/reports/dataset";

const { companyDayOf, rangeBounds } = await import("@/lib/time");
const { monthWindow, resolveRange, shiftCalendarDate: shift } = await import("@/lib/date-range");
const { getSettings } = await import("@/server/queries/settings");
const { listEmployees } = await import("@/server/queries/employees");
const { listEmployeeSessions } = await import("@/server/queries/attendance");
const { csvResponse, toCsv } = await import("@/server/exports/csv");
const { recordsTable } = await import("@/server/exports/report-tables");

/** Minimal reader so cell counts are checked the way a spreadsheet would count them. */
function parseLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else quoted = false;
      } else current += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      cells.push(current);
      current = "";
    } else current += char;
  }

  cells.push(current);
  return cells;
}

function lines(body: string): string[] {
  return body.replace(/^\uFEFF/, "").split("\r\n").filter((line) => line.length > 0);
}

const problems: string[] = [];
const settings = await getSettings();
const now = new Date();
const today = companyDayOf(settings.timezone, now);
const month = monthWindow(today);
const range = resolveRange({ today, from: month.from, to: null });

console.log(
  `timezone ${settings.timezone} · today ${today} · period ${range.from} → ${range.to} (${range.days} days)`,
);

/** The shape `recordsTable` reads, filled with the real sessions queried for this employee. */
function singleEmployeeDataset(
  employee: { employeeCode: string; fullName: string; designation: string | null; departmentName: string | null },
  sessions: Parameters<typeof recordsTable>[0]["matching"],
): ReportDataset {
  return {
    settings,
    subject: {
      employeeCode: employee.employeeCode,
      fullName: employee.fullName,
      designation: employee.designation,
      departmentName: employee.departmentName,
    },
    matching: sessions,
  } as unknown as ReportDataset;
}

for (const employee of await listEmployees()) {
  const window = rangeBounds(settings.timezone, range.from, range.to);
  const sessions = await listEmployeeSessions(
    settings,
    employee.id,
    window.start,
    window.end,
    today,
    now,
  );

  const recorded = sessions.length;
  const presentDays = sessions.filter((s) => s.workingDay && s.companyDay <= today).length;
  const completed = sessions.filter((s) => s.status === "complete").length;
  const lateArrivals = sessions.filter((s) => s.late).length;
  const missing = sessions.filter((s) => s.status === "missing_check_out").length;
  const worked = sessions.reduce((t, s) => t + (s.workedMinutes ?? 0), 0);
  const openPast = sessions.filter((s) => s.status === "open" && s.companyDay !== today).length;

  console.log(
    `${employee.employeeCode} ${employee.fullName} -> recorded:${recorded} present:${presentDays} ` +
      `completed:${completed} late:${lateArrivals} missing:${missing} worked:${worked}m`,
  );

  // A day the company has moved past can never still read as open.
  if (openPast !== 0) problems.push(`${employee.employeeCode}: ${openPast} open sessions on past days`);
  if (completed + missing > recorded) problems.push(`${employee.employeeCode}: completed + missing > recorded`);
  if (presentDays > recorded) problems.push(`${employee.employeeCode}: present days > recorded`);
  if (sessions.some((s) => s.companyDay > today)) problems.push(`${employee.employeeCode}: future day listed`);
  if (sessions.some((s) => s.companyDay < range.from || s.companyDay > range.to)) {
    problems.push(`${employee.employeeCode}: session outside the period`);
  }

  const table = recordsTable(singleEmployeeDataset(employee, sessions));
  const headers = table.columns.map((column) => column.header);
  const body = lines(toCsv(headers, table.rows));
  if (body.length !== table.rows.length + 1) problems.push(`${employee.employeeCode}: csv line count drifted`);
  for (const [index, line] of body.entries()) {
    const cells = parseLine(line);
    if (cells.length !== headers.length) {
      problems.push(`${employee.employeeCode}: line ${index} has ${cells.length} cells`);
    }
  }
  for (const [index, row] of table.rows.entries()) {
    if (String(row[0]) !== parseLine(body[index + 1] ?? "")[0]) {
      problems.push(`${employee.employeeCode}: date cell changed on the way to csv`);
    }
  }
  if (table.rows.length !== sessions.length) {
    problems.push(`${employee.employeeCode}: export dropped a recorded day`);
  }
  if (headers.includes("Name")) {
    problems.push(`${employee.employeeCode}: single-employee file repeats the name column`);
  }
}

// Cells a spreadsheet would execute must leave the server as text.
for (const value of ["=SUM(1+1)", "+1", "-1", "@SUM(A1)", "\tTAB"]) {
  const cell = lines(toCsv(["h"], [[value]]))[1] ?? "";
  console.log(`guard ${JSON.stringify(value)} -> ${cell}`);
  if (cell !== `"'${value}"`) problems.push(`formula guard left ${JSON.stringify(value)} as ${cell}`);
}
const quoted = lines(toCsv(["h"], [['a"b,c']]))[1] ?? "";
console.log(`quotes -> ${quoted}`);
if (quoted !== '"a""b,c"') problems.push(`quote/comma escaping wrong: ${quoted}`);
const numbers = lines(toCsv(["h"], [[45], [null], [""]])).slice(1);
if (numbers.join("|") !== '"45"|""|""')
  problems.push(`numeric/null cells wrong: ${numbers.join("|")}`);

// A future endpoint never widens the window.
for (const [inputFrom, inputTo, expected] of [
  ["2026-11-01", "2026-12-25", `${month.from}→${today}`],
  ["2026-12-01", null, `${today}→${today}`],
  ["2026-11-03", "2026-11-01", "2026-11-01→2026-11-03"],
  ["2026-01-01", "2026-12-31", `${shift(today, -91)}→${today}`],
] as [string | null, string | null, string][]) {
  const clamped = resolveRange({ today, from: inputFrom, to: inputTo });
  const got = `${clamped.from}→${clamped.to}`;
  console.log(`range ${String(inputFrom)}..${String(inputTo)} -> ${got} (${clamped.days} days)`);
  if (got !== expected) problems.push(`range clamp ${got} != ${expected}`);
}

const response = csvResponse("attendance SV-001 2026.csv", toCsv(["Name"], [["Ada"]]));
console.log(
  "headers:",
  response.headers.get("Content-Type"),
  "|",
  response.headers.get("Cache-Control"),
  "|",
  response.headers.get("Content-Disposition"),
);
if (response.headers.get("Cache-Control") !== "no-store") problems.push("export is cacheable");
if (!/^text\/csv/.test(response.headers.get("Content-Type") ?? "")) problems.push("wrong export mime");
const disposition = response.headers.get("Content-Disposition") ?? "";
if (!disposition.startsWith('attachment; filename="attendance_SV-001_2026.csv"')) {
  problems.push(`filename not sanitised: ${disposition}`);
}
if ((await response.text()).includes('"Ada"') === false) problems.push("cell not quoted");

console.log(problems.length ? `FAILED:\n  ${problems.join("\n  ")}` : "EMPLOYEE HISTORY + CSV CHECKS PASSED");
