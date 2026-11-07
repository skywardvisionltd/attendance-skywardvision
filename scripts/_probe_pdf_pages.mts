import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import type { ReportDataset } from "@/server/reports/dataset";

const { writeFileSync } = await import("node:fs");
const { inflateSync } = await import("node:zlib");
const LETTERS = new RegExp("[A-Za-z]");
const { buildCompanyReport } = await import("@/server/exports/report-tables");
const { pdfBuffer } = await import("@/server/exports/document");
const { getSettings } = await import("@/server/queries/settings");
const { listAttendanceSessions } = await import("@/server/queries/attendance");
const { companyDayOf, rangeBounds } = await import("@/lib/time");
const { firstOfMonth } = await import("@/lib/date-range");

const settings = await getSettings();
const now = new Date();
const today = companyDayOf(settings.timezone, now);
const from = firstOfMonth(today);
const bounds = rangeBounds(settings.timezone, from, today);

const real = await listAttendanceSessions(settings, bounds.start, bounds.end, {}, today, now);
console.log(`${real.length} real sessions on file`);

// A long file is what breaks a layout, so the page-break check needs one. The rows are copies of
// real sessions; this script writes to a temp folder and never touches the database or the app.
const long = real.flatMap((session, index) =>
  Array.from({ length: 60 }, (_, copy) => ({
    ...session,
    sessionId: `${session.sessionId}-${copy}`,
    companyDay: `${from}`,
    employeeCode: `${session.employeeCode}-${String(copy).padStart(2, "0")}`,
    employeeName: `${session.employeeName} ${copy}${index % 3 === 0 ? " with a very long designation suffix to test wrapping" : ""}`,
  })),
);

const dataset = {
  settings,
  now,
  today,
  range: { from, to: today, days: 1 },
  scope: { from, to: today },
  sessions: long,
  matching: long,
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

function printedText(bytes: Buffer): string[] {
  const file = bytes.toString("latin1");
  let body = "";
  let cursor = 0;

  for (;;) {
    const start = file.indexOf("stream", cursor);
    if (start === -1) break;
    let from = start + "stream".length;
    if (file[from] === "\r") from += 1;
    if (file[from] === "\n") from += 1;
    const stop = file.indexOf("endstream", from);
    if (stop === -1) break;
    let to = stop;
    if (file[to - 1] === "\n") to -= 1;
    if (file[to - 1] === "\r") to -= 1;
    const chunk = bytes.subarray(from, to);
    try {
      body += inflateSync(chunk).toString("latin1");
    } catch {
      body += chunk.toString("latin1");
    }
    cursor = stop + "endstream".length;
  }

  const words: string[] = [];
  let index = 0;

  for (;;) {
    const open = body.indexOf("(", index);
    if (open === -1) break;
    const close = body.indexOf(")", open + 1);
    if (close === -1) break;
    const value = body.slice(open + 1, close);
    if (LETTERS.test(value)) words.push(value);
    index = close + 1;
  }

  const logoPainted = body.includes("0.23137254901960785");
  console.log(`  logo path data painted from the asset: ${logoPainted}`);
  return words;
}

const report = buildCompanyReport(dataset);
const bytes = await pdfBuffer(report);
const pages = (bytes.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

const target = "C:/Users/muham/AppData/Local/Temp/sv_exports/long.pdf";
writeFileSync(target, bytes);

console.log(`rows ${report.csvTable.rows.length} · pdf ${bytes.length} bytes · pages ${pages}`);
console.log(`printed words ${printedText(bytes).slice(0, 26).join(" | ")}`);
console.log(`written to ${target}`);
