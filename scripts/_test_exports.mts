import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import type { ReportDataset } from "@/server/reports/dataset";
import type { SessionFilter } from "@/server/queries/attendance";

const { toCsv } = await import("@/server/exports/csv");
const { buildCompanyReport, buildEmployeeReport } = await import(
  "@/server/exports/report-tables"
);
const { sendReport } = await import("@/server/exports/download");
const { xlsxBuffer } = await import("@/server/exports/workbook");
const { getSettings } = await import("@/server/queries/settings");
const { listAttendanceSessions } = await import("@/server/queries/attendance");
const { companyDayOf, rangeBounds } = await import("@/lib/time");
const { firstOfMonth } = await import("@/lib/date-range");

const problems: string[] = [];
const settings = await getSettings();
const now = new Date();
const today = companyDayOf(settings.timezone, now);

// The window is the month of the newest day the database actually holds, not the current month: on
// the first working day of a month the live rows are all older, and an empty sample would leave the
// hostile-value checks below with nothing to build a row from.
const { executeRows, getDb } = await import("@/db/client");
const { eq, sql } = await import("drizzle-orm");
const { attendanceSessions, employees } = await import("@/db/schema");

const PROBE_DAY = "2019-01-15";
const [newest] = await executeRows<{ day: string | null }>(
  sql`select to_char(max("work_date"), 'YYYY-MM-DD') as day from "attendance_sessions"`,
);

/**
 * On a branch where nothing has been recorded yet, the checks below still need a row the export
 * builders can put a hostile value into, so one session is written here and deleted at the end. It
 * belongs to a real employee on a date the company has never traded on, and nothing else reads it.
 */
let probe: { id: string } | null = null;
let to = newest?.day ?? today;
if (newest?.day === null) {
  const [person] = await getDb()
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.status, "active"))
    .limit(1);
  if (person) {
    const [row] = await executeRows<{ id: string }>(sql`
      INSERT INTO "attendance_sessions" (
        "employee_id", "work_date", "check_in_at", "check_out_at", "duration_seconds", "status", "source"
      )
      VALUES (
        ${person.id}::uuid, ${PROBE_DAY}::date,
        ${PROBE_DAY}::timestamptz + interval '9 hours',
        ${PROBE_DAY}::timestamptz + interval '17 hours',
        28800, 'complete', 'manual'
      )
      RETURNING "id"
    `);
    probe = row ?? null;
    to = PROBE_DAY;
  } else {
    problems.push("no employee on the branch, so the export builders had nothing to export");
  }
}

const from = firstOfMonth(to);

const sessions = await listAttendanceSessions(
  settings,
  rangeBounds(settings.timezone, from, to).start,
  rangeBounds(settings.timezone, from, to).end,
  {},
  today,
  now,
);

if (sessions.length === 0) {
  problems.push("no attendance row to export, so the format checks proved nothing");
  console.log(`FAILED:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}

/** Only the fields the export builders read, filled with the real rows above. */
const dataset = {
  settings,
  now,
  today,
  range: { from, to, days: 1 },
  scope: { from, to, status: "all" as SessionFilter },
  sessions,
  matching: sessions,
  subject: null,
  days: [],
  byEmployee: [],
  byDepartment: [],
  totals: {},
  exceptions: [],
  completed: [],
  missingCheckOuts: [],
  averageWorkedMinutes: null,
  busiestDay: null,
  departments: [],
  employees: [],
} as unknown as ReportDataset;

console.log(`${sessions.length} real sessions between ${from} and ${to}`);

const FORMULA = "=HYPERLINK(\"http://evil.test\",\"click\")";
const unicode = "عبد الله · naïve ñ 漢字 – € “quoted”, and a\nnewline";

function check(name: string, report: ReturnType<typeof buildCompanyReport>) {
  const csv = toCsv(
    report.csvTable.columns.map((column) => column.header),
    report.csvTable.rows,
  );
  const formulaRow = csv.split("\r\n").find((line) => line.includes("HYPERLINK"));
  if (formulaRow && !formulaRow.includes(String.fromCharCode(34, 39, 61))) {
    problems.push(`${name}: unquoted formula cell reached the csv`);
  }
  console.log(`${name}: csv ${csv.length} chars, first line ${csv.split("\r\n")[0]?.slice(0, 90)}`);
  return { csv };
}

async function buffers(name: string, report: ReturnType<typeof buildCompanyReport>) {
  for (const format of ["xlsx", "pdf"] as const) {
    const response = await sendReport(report, format);
    const bytes = Buffer.from(await response.arrayBuffer());
    const signature =
      format === "xlsx"
        ? "PK"
        : "%PDF-1.";
    const ok = bytes.subarray(0, signature.length).toString("latin1") === signature;
    console.log(
      `${name} ${format}: ${response.status} ${response.headers.get("Content-Type")} ` +
        `${bytes.length} bytes magic=${bytes.subarray(0, 8).toString("hex")} ${ok ? "valid" : "INVALID"}`,
    );
    if (!ok) problems.push(`${name}: ${format} signature missing`);
    if (response.headers.get("Content-Length") !== String(bytes.length)) {
      problems.push(`${name}: ${format} content-length disagrees`);
    }
    if (!response.headers.get("Content-Disposition")?.includes(`.${format}`)) {
      problems.push(`${name}: ${format} filename has the wrong extension`);
    }
  }
}

// 1. Hostile values: a name that tries to be a formula, and one with unicode + commas + newline.
const hostile = [
  ...sessions,
  { ...sessions[0]!, employeeName: FORMULA, designation: FORMULA },
  { ...sessions[0]!, employeeName: unicode },
];
const hostileDataset = { ...dataset, matching: hostile, sessions: hostile };
const hostileReport = buildCompanyReport(hostileDataset);
const hostileCsvText = check("hostile company report", hostileReport).csv;
const hostileCells = hostileReport.csvTable.rows.flat().map(String);
if (!hostileCells.includes(FORMULA)) problems.push("hostile row lost before the csv");
if (!hostileCells.some((value) => value === unicode)) problems.push("unicode name lost before the csv");

const apostrophe = String.fromCharCode(39);
const formulaLines = hostileCsvText.split(String.fromCharCode(13, 10)).filter((line) => line.includes("HYPERLINK"));
if (formulaLines.length === 0) problems.push("formula name never reached the csv body");
for (const line of formulaLines) {
  if (!line.includes(apostrophe + "=")) {
    problems.push(`formula cell left unguarded: ${line.slice(0, 70)}`);
  }
}
console.log(`formula lines guarded ${formulaLines.length} · sample ${formulaLines[0]?.slice(0, 120)}`);

// ExcelJS must persist a leading `=` as a shared string, never as a formula cell.
const ExcelJS = (await import("exceljs")).default;
const workbook = await xlsxBuffer(buildCompanyReport(hostileDataset));
console.log(`workbook bytes ${workbook.length}`);
if (workbook.subarray(0, 2).toString() !== "PK") problems.push("workbook is not a zip");

const reopened = new ExcelJS.Workbook();
await reopened.xlsx.load(workbook as unknown as Parameters<typeof reopened.xlsx.load>[0]);
const sheets = reopened.worksheets.map((sheet) => sheet.name);
console.log(`workbook sheets: ${sheets.join(" | ")}`);
if (!sheets.includes("Report Summary")) problems.push("workbook has no summary sheet");

const FORMULA_TYPE = 6;
let formulaCells = 0;
for (const sheet of reopened.worksheets) {
  sheet.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.type === FORMULA_TYPE) problems.push(`${sheet.name}: wrote a real formula cell`);
      if (cell.text.includes("HYPERLINK")) formulaCells += 1;
    });
  });
}
if (formulaCells === 0) problems.push("hostile value never reached the workbook");
console.log(`hostile cells stored as text ${formulaCells}`);

// 2. Company report over the real data.
const company = buildCompanyReport(dataset);
console.log(
  `company sheets: ${["Report Summary", ...company.tables.map((table) => table.name)].join(" | ")}`,
);
for (const table of company.tables) {
  for (const [index, row] of table.rows.entries()) {
    if (row.length !== table.columns.length) {
      problems.push(`${table.name} row ${index} has ${row.length}/${table.columns.length} cells`);
    }
  }
}
check("company report", company);
await buffers("company", company);

// 3. Single-employee report.
const subject = sessions[0];
if (!subject) problems.push("no session to build an employee report from");
else {
  const employeeDataset = {
    ...dataset,
    matching: sessions.filter((row) => row.employeeId === subject.employeeId),
    subject: {
      employeeCode: subject.employeeCode,
      fullName: subject.employeeName,
      designation: subject.designation,
      departmentName: subject.departmentName,
    },
  };
  const employeeReport = buildEmployeeReport(employeeDataset as unknown as ReportDataset);
  if (employeeReport.csvTable.columns.some((column) => column.header === "Name")) {
    problems.push("employee report repeats a name column it already headers");
  }
  if (employeeReport.csvTable.rows.some((row) => !String(row[0]).length)) {
    problems.push("employee report emitted a row without a date");
  }
  const foreign = employeeReport.csvTable.rows.filter(
    (row) => row.some((cell) => String(cell) === subject.employeeCode),
  ).length;
  console.log(
    `employee rows ${employeeReport.csvTable.rows.length} · columns ${employeeReport.csvTable.columns.length} · ` +
      `meta ${employeeReport.meta.length} · summary ${employeeReport.summary.length} · foreign-code rows ${foreign}`,
  );
  check("employee report", employeeReport);
  await buffers("employee", employeeReport);
}

// 4. An empty period still produces every file.
const empty = buildCompanyReport({ ...dataset, matching: [], sessions: [] } as ReportDataset);
check("empty report", empty);
await buffers("empty", empty);

if (probe) {
  await getDb().delete(attendanceSessions).where(eq(attendanceSessions.id, probe.id));
  console.log("probe session removed again");
}

console.log(problems.length ? `FAILED:\n  ${problems.join("\n  ")}` : "EXPORT FORMAT CHECKS PASSED");
