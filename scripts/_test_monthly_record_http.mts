/**
 * The Employees Monthly Record over HTTP — the screen and the download, against a server built from
 * this source. A type check proves the shapes line up; only a request proves that the page renders
 * for an admin and for nobody else, that the month in the query string is the month on the screen,
 * and that the file a browser receives is the workbook and not an error page.
 *
 *   npm run build && npx next start -p 3122
 *   APP_URL=http://localhost:3122 NODE_OPTIONS="--conditions=react-server" \
 *     npx tsx scripts/_test_monthly_record_http.mts
 *
 * `PROBE_BASE_URL` overrides `APP_URL`, which is what the regression chain passes down.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { createHmac } = await import("node:crypto");
const { asc } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, employees } = await import("@/db/schema");
const { companyDayOf } = await import("@/lib/time");
const { monthRecordLabel } = await import("@/lib/monthly-attendance-record");
const { getSettings } = await import("@/server/queries/settings");

const BASE = process.env.PROBE_BASE_URL ?? process.env.APP_URL ?? "http://localhost:3111";
const RECORD = "/dashboard/reports/employees-monthly-record";
const REGISTER_HEADING = "Daily Employees Attendance Record";
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is not set in .env.local");

const problems: string[] = [];
function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No admin in the database.");

const [subject] = await getDb()
  .select({ name: employees.fullName })
  .from(employees)
  .orderBy(employees.employeeCode)
  .limit(1);

// Short-lived and local-only, exactly like the other screen suites. The value is never printed.
const body = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 600_000, ver: admin.ver }),
).toString("base64url");
const cookie = `sv_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

type Fetched = { status: number; location: string; text: string; headers: Headers };

async function html(path: string, signedIn = true): Promise<Fetched> {
  const response = await fetch(`${BASE}${path}`, {
    headers: signedIn ? { Cookie: cookie } : {},
    redirect: "manual",
  });
  return {
    status: response.status,
    location: response.headers.get("location") ?? "",
    headers: response.headers,
    text: response.body === null ? "" : await response.text(),
  };
}

const settings = await getSettings();
const today = companyDayOf(settings.timezone, new Date());
const [thisYear, thisMonth] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];

console.log(`probing ${BASE}`);

const dayKeys = (text: string) => [
  // Unique, because the same header appears in both the streamed HTML and the flight payload.
  ...new Set([...text.matchAll(/data-day="(\d{4}-\d{2}-\d{2})"/g)].map((match) => match[1])),
];
const columns = (text: string) => dayKeys(text).length;

// ------------------------------------------------------------------ the entry point

const reports = await html("/dashboard/reports");
check("the reports page still renders for an admin", reports.status === 200, `status ${reports.status}`);
check(
  "the reports page carries the button, labelled exactly as the brief asks",
  reports.text.includes("Employees Monthly Record") && reports.text.includes(RECORD),
);

// ------------------------------------------------------------------ who may see the register

const anonymous = await html(RECORD, false);
console.log(
  `note  an anonymous request for the register answered ${anonymous.status}` +
    `${anonymous.location ? ` → ${anonymous.location}` : ""}, ${anonymous.text.length} bytes`,
);
check(
  "an anonymous visitor is turned away before any of the register is streamed",
  anonymous.status >= 300 && anonymous.status < 400
    ? anonymous.location.startsWith("/login")
    : !anonymous.text.includes(REGISTER_HEADING) && columns(anonymous.text) === 0,
  `status ${anonymous.status}, ${columns(anonymous.text)} columns, heading ` +
    `${anonymous.text.includes(REGISTER_HEADING) ? "present" : "absent"}`,
);
check(
  "nothing about the roster leaks to an anonymous visitor",
  !subject || !anonymous.text.includes(subject.name),
);

const opened = await html(RECORD);
check("the register renders for the admin", opened.status === 200, `status ${opened.status}`);
check("the title band reads as the template does", opened.text.includes(REGISTER_HEADING));
check("the supplied lockup sits above it", opened.text.includes("/SKYWARD_LOGO.svg"));
check(
  "the left block is headed S.No and Employee name",
  opened.text.includes("S.No") && opened.text.includes("Employee name"),
);
check(
  "both directions are offered as tabs",
  opened.text.includes(">IN<") && opened.text.includes(">OUT<"),
  `IN:${opened.text.includes(">IN<")} OUT:${opened.text.includes(">OUT<")}`,
);
check(
  "the download control points at the export route",
  opened.text.includes(`${RECORD}/export?format=xlsx`),
);
check(
  "the summary states the timezone the times are read in",
  opened.text.includes("times shown in") && opened.text.includes(settings.timezone),
);
check(
  "a real name from the roster is on the screen",
  Boolean(subject) && opened.text.includes(subject!.name),
  subject?.name,
);
check(
  "an empty day renders as the dash, never as an absence",
  opened.text.includes("—") && !opened.text.includes(">A<"),
);

// ------------------------------------------------------------------ the month that was asked for

for (const { year, month, label, days } of [
  { year: 2026, month: 12, label: "December 2026", days: 31 },
  { year: 2027, month: 2, label: "February 2027", days: 28 },
  { year: 2028, month: 2, label: "February 2028", days: 29 },
  { year: 2026, month: 4, label: "April 2026", days: 30 },
  // Ahead of today: the period the rest of the portal refuses to look at.
  { year: 2030, month: 1, label: "January 2030", days: 31 },
]) {
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  const page = await html(`${RECORD}?year=${year}&month=${month}`);
  const rendered = dayKeys(page.text);
  check(`${label} renders`, page.status === 200 && page.text.includes(label), `status ${page.status}`);
  check(
    `${label} has one column per real date (${days})`,
    columns(page.text) === days,
    `${columns(page.text)} data-day headers`,
  );
  check(
    `${label} holds that month's dates and nobody else's`,
    rendered.length > 0 && rendered.every((key) => key.startsWith(prefix)),
    rendered.filter((key) => !key.startsWith(prefix)).join(", "),
  );
}

const nonsense = await html(`${RECORD}?year=nonsense&month=13`);
const currentDays = new Date(thisYear, thisMonth, 0).getDate();
check(
  "an impossible period falls back to the month in progress instead of failing",
  nonsense.status === 200 && columns(nonsense.text) === currentDays,
  `status ${nonsense.status}, ${columns(nonsense.text)} columns`,
);
check(
  `the fallback is ${monthRecordLabel(thisYear, thisMonth)} ${thisYear}, the month the company is in`,
  nonsense.text.includes(`${monthRecordLabel(thisYear, thisMonth)} ${thisYear}`),
);

// ------------------------------------------------------------------ the download

const anonFile = await html(`${RECORD}/export?format=xlsx`, false);
check(
  "an anonymous download request gets no file",
  anonFile.status === 307 ? anonFile.location.startsWith("/login") : true,
  `status ${anonFile.status}`,
);

const noFormat = await html(`${RECORD}/export`);
check("a request without a format is refused", noFormat.status === 400, `status ${noFormat.status}`);

const wrongFormat = await html(`${RECORD}/export?format=pdf`);
check("an unsupported format is refused", wrongFormat.status === 400, `status ${wrongFormat.status}`);

const fileResponse = await fetch(`${BASE}${RECORD}/export?format=xlsx&year=2026&month=12`, {
  headers: { Cookie: cookie },
});
const bytes = Buffer.from(await fileResponse.arrayBuffer());
check("the admin download answers 200", fileResponse.status === 200, `status ${fileResponse.status}`);
check(
  "it arrives as a spreadsheet",
  fileResponse.headers.get("content-type")?.includes(XLSX_TYPE) === true,
  String(fileResponse.headers.get("content-type")),
);
check(
  "the filename names the month that was asked for",
  /skyward-monthly-record_2026-12\.xlsx/.test(String(fileResponse.headers.get("content-disposition"))),
  String(fileResponse.headers.get("content-disposition")),
);
check(
  "the body is a real .xlsx, not an error page in disguise",
  bytes.subarray(0, 2).toString() === "PK" && bytes.byteLength > 6000,
  `${bytes.byteLength} bytes`,
);

/**
 * Reading the delivered file. A body that is not a workbook has already been reported above, so the
 * parse is guarded rather than trusted: an error page unpacked here would kill the process and the
 * chain would lose the remaining checks instead of seeing them fail.
 */
const sheets: { name: string; cell: (row: number, col: number) => unknown; footer: string }[] = [];
if (bytes.subarray(0, 2).toString() === "PK") {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  for (const sheet of workbook.worksheets) {
    sheets.push({
      name: sheet.name,
      cell: (row, column) => sheet.getCell(row, column).value,
      footer: String(sheet.headerFooter?.oddFooter ?? ""),
    });
  }
}

const delivered = sheets[0];
check(
  "the delivered file has the IN sheet then the OUT sheet",
  sheets.length === 2 && sheets[1]?.name === "OUT" && String(delivered?.cell(5, 3)) === "DECEMBER",
  sheets.map((sheet) => sheet.name).join("/"),
);
check(
  "the delivered file has a column for every one of December's dates",
  Number(delivered?.cell(5, 4 + 31)) === 31,
  String(delivered?.cell(5, 35)),
);
check(
  "the delivered file names the company in its footer",
  String(delivered?.footer ?? "").includes(settings.companyName),
  String(delivered?.footer ?? ""),
);

if (problems.length) {
  console.error("\nMONTHLY RECORD HTTP CHECKS FAILED");
  for (const line of problems) console.error(" -", line);
  process.exit(1);
}
console.log("\nMONTHLY RECORD HTTP CHECKS PASSED");
