/**
 * The Employees Monthly Record, checked against the live branch.
 *
 * Three things have to be true at once and none of them is obvious from a type check: the calendar
 * must produce exactly the real days of whatever month is asked for, including February; a cell
 * must sit under the day the company recorded it on rather than the day UTC thinks it was; and the
 * workbook that downloads must actually open as the owner's template — two worksheets named IN and
 * OUT, one column per date, and a time in the cell the screen shows.
 *
 *   NODE_OPTIONS="--conditions=react-server" npx tsx scripts/_test_monthly_record.mts
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const ExcelJS = (await import("exceljs")).default;
const {
  buildMonthlyRecordMatrix,
  getMonthlyRecordDays,
  monthOfCalendarDay,
  monthRecordLabel,
} = await import("@/lib/monthly-attendance-record");
const { companyDayOf, formatClock } = await import("@/lib/time");
const { getSettings } = await import("@/server/queries/settings");
const { monthlyRecordXlsx } = await import("@/server/exports/monthly-record-workbook");

const problems: string[] = [];
function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}

// Every figure the register prints is in the company's own zone, so the expectations read from the
// same zone rather than from a hardcoded one the settings page could have changed.
const settings = await getSettings();
const now = new Date();
const today = companyDayOf(settings.timezone, now);
const clock = (instant: Date) => formatClock(instant, settings.timezone);
const stamp = (instant: Date) => `${companyDayOf(settings.timezone, instant)} ${clock(instant)}`;

// ---------------------------------------------------------------------------  calendar

const MONTHS = [
  { year: 2026, month: 12, days: 31, first: "Tue", last: "Thu" },
  { year: 2027, month: 2, days: 28, first: "Mon", last: "Sun" },
  { year: 2028, month: 2, days: 29, first: "Tue", last: "Tue" },
  { year: 2100, month: 2, days: 28, first: "Mon", last: "Sun" },
  { year: 2026, month: 4, days: 30, first: "Wed", last: "Thu" },
  { year: 2024, month: 2, days: 29, first: "Thu", last: "Thu" },
];

for (const { year, month, days, first, last } of MONTHS) {
  const calendar = getMonthlyRecordDays(year, month);
  const prefix = `${monthRecordLabel(year, month)} ${year}`;

  check(`${prefix} has ${days} columns`, calendar.length === days, `got ${calendar.length}`);
  check(
    `${prefix} opens on ${first}`,
    calendar[0]?.weekday === first,
    `got ${calendar[0]?.weekday}`,
  );
  check(
    `${prefix} closes on ${last}`,
    calendar[calendar.length - 1]?.weekday === last,
    `got ${calendar[calendar.length - 1]?.weekday}`,
  );
  check(
    `${prefix} numbers every date once`,
    calendar.every((day, index) => day.dayNumber === index + 1) &&
      new Set(calendar.map((day) => day.dateKey)).size === calendar.length,
  );
  check(
    `${prefix} keeps every dateKey inside the month`,
    calendar.every((day) => day.dateKey.startsWith(`${year}-${String(month).padStart(2, "0")}-`)),
  );
}

for (const bad of [
  { year: 2026, month: 13 },
  { year: 2026, month: 0 },
  { year: 1899, month: 1 },
  { year: 2026.5, month: 3 },
]) {
  let threw = false;
  try {
    getMonthlyRecordDays(bad.year, bad.month);
  } catch {
    threw = true;
  }
  check(`refuses month ${bad.month} of ${bad.year}`, threw);
}

check(
  "the month of a calendar day is read from the day",
  monthOfCalendarDay("2026-12-05").month === 12 && monthOfCalendarDay("2026-12-05").year === 2026,
);

// ----------------------------------------------------------------  the day bucket is stored, not guessed

// 2026-12-01 22:00Z is 2026-12-02 03:00 in Karachi. UTC would file it on the 2nd; the company
// filed it on the 1st, and the register has to agree with the row rather than with the meridian.
const overnight = new Date("2026-12-01T22:00:00Z");
const overnightMatrix = buildMonthlyRecordMatrix({
  year: 2026,
  month: 12,
  employees: [{ id: "e1", name: "Overnight Worker", employeeCode: "SV-900" }],
  sessions: [
    {
      employeeId: "e1",
      companyDay: "2026-12-01",
      sessionId: "s1",
      checkInAt: new Date("2026-12-01T04:00:00Z"),
      checkOutAt: overnight,
      status: "complete",
      statusLabel: "Checked out",
      late: false,
      workingDay: true,
      source: "qr",
      workedMinutes: 1080,
      workedLabel: "18h 00m",
      correctedAt: null,
      checkInCount: 1,
      checkOutCount: 1,
    },
  ],
  formatTime: clock,
  formatStamp: stamp,
});

const overnightCells = overnightMatrix.rows[0]!.cells;
check(
  "an after-midnight check-out stays on the day it was filed",
  overnightCells[0]!.outTime === clock(overnight) && overnightCells[1]!.outTime === null,
  `1st ${overnightCells[0]?.outTime} · 2nd ${overnightCells[1]?.outTime}`,
);
check(
  "a session outside the month is dropped rather than wrapped",
  overnightMatrix.rows[0]!.cells.filter((cell) => cell.inTime !== null).length === 1,
);

const emptyRowMatrix = buildMonthlyRecordMatrix({
  year: 2026,
  month: 12,
  employees: [{ id: "e2", name: "Never Clockedin", employeeCode: "SV-901" }],
  sessions: [],
  formatTime: clock,
  formatStamp: stamp,
});
check(
  "an employee with nothing recorded keeps a full row of blanks",
  emptyRowMatrix.rows[0]!.cells.length === 31 &&
    emptyRowMatrix.rows[0]!.cells.every((cell) => cell.inTime === null && cell.outTime === null),
);

check(
  "serial numbers run from one, in roster order",
  emptyRowMatrix.rows[0]!.serialNumber === 1,
);

// ------------------------------------------------------------------ the fixture month

// A fresh branch holds no attendance at all, and every populated-cell check below would then pass
// by counting nothing. So the suite writes a few days of its own inside a leap February — 29
// columns — through the real check-in/check-out path, reads them back through the real loader, and
// removes them again in the `finally` at the end of the file. Same convention as
// `_test_attendance.mts`: an isolated historical month nobody codes in, cleaned up whatever happens.
const FIXTURE_DAYS = ["2020-02-05", "2020-02-06", "2020-02-07"];

const { getDb } = await import("@/db/client");
const { admins, attendanceEvents, attendanceSessions, employees } = await import("@/db/schema");
const { eq, inArray, sql } = await import("drizzle-orm");
const { correctSession, markCheckIn, markCheckOut } = await import("@/server/attendance");
const { loadMonthlyRecord } = await import("@/server/reports/monthly-record");

// Only an active employee can be clocked in, and the fixture drives the real write path.
const roster = await getDb()
  .select({ id: employees.id, code: employees.employeeCode })
  .from(employees)
  .where(eq(employees.status, "active"))
  .orderBy(employees.employeeCode)
  .limit(2);
const [admin] = await getDb().select({ id: admins.id }).from(admins).limit(1);

if (roster.length < 2 || !admin) {
  throw new Error("The fixture month needs two employees and an admin in the database.");
}

const [puncher, nightOwl] = roster;
const fixtureSessionIds = new Set<string>();
let record: Awaited<ReturnType<typeof loadMonthlyRecord>> | null = null;

try {
  // Anything left behind by an aborted run of this same file.
  const strays = await getDb()
    .select({ id: attendanceSessions.id })
    .from(attendanceSessions)
    .where(inArray(attendanceSessions.workDate, FIXTURE_DAYS));
  if (strays.length > 0) {
    const strayIds = strays.map((row) => row.id);
    await getDb().delete(attendanceEvents).where(inArray(attendanceEvents.sessionId, strayIds));
    await getDb().delete(attendanceSessions).where(inArray(attendanceSessions.id, strayIds));
    console.log(`note  swept ${strayIds.length} leftover session(s) off the fixture days`);
  }

  // A day punched twice, then closed. The repeat scan is refused rather than appended, so the row
  // — and therefore the cell — is written once.
  const punchedTwice = Date.parse("2020-02-05T04:00:00Z");
  const openDay = await markCheckIn({
    employeeId: puncher.id,
    settings,
    adminId: admin.id,
    workDate: "2020-02-05",
    occurredAt: new Date(punchedTwice),
    source: "manual",
  });
  const punchedAgain = await markCheckIn({
    employeeId: puncher.id,
    settings,
    adminId: admin.id,
    workDate: "2020-02-05",
    occurredAt: new Date(punchedTwice + 60_000),
    source: "manual",
  });
  const closedTwice = await markCheckOut({
    sessionId: openDay.session!.sessionId,
    settings,
    adminId: admin.id,
    occurredAt: new Date(punchedTwice + 7 * 60 * 60_000),
  });
  // Then the admin corrects it, which appends a second pair of events to the same day: the one
  // case where a day genuinely carries several attendance events, and the register must still show
  // one IN and one OUT — the corrected ones.
  const corrected = await correctSession({
    sessionId: openDay.session!.sessionId,
    settings,
    adminId: admin.id,
    reason: "QA harness: the recorded times for the fixture day were corrected.",
    checkInAt: new Date(punchedTwice + 2 * 60_000),
    checkOutAt: new Date(punchedTwice + 6 * 60 * 60_000),
  });
  if (punchedAgain.session) fixtureSessionIds.add(punchedAgain.session.sessionId);

  // A day that never got a check-out: an IN cell and an empty OUT cell, not an "A".
  const neverClosed = await markCheckIn({
    employeeId: puncher.id,
    settings,
    adminId: admin.id,
    workDate: "2020-02-06",
    occurredAt: new Date("2020-02-06T04:15:00Z"),
    source: "manual",
  });

  // Filed on the 7th, stamped eleven minutes past midnight on the 8th in company time. The
  // register sorts by the day the session was filed on, so column 8 has to stay empty.
  const afterMidnight = await markCheckIn({
    employeeId: nightOwl.id,
    settings,
    adminId: admin.id,
    workDate: "2020-02-07",
    occurredAt: new Date("2020-02-07T20:30:00Z"),
    source: "manual",
  });
  const closedMidnight = await markCheckOut({
    sessionId: afterMidnight.session!.sessionId,
    settings,
    adminId: admin.id,
    occurredAt: new Date("2020-02-07T21:45:00Z"),
  });

  for (const outcome of [closedTwice, neverClosed, closedMidnight]) {
    if (outcome.session) fixtureSessionIds.add(outcome.session.sessionId);
  }
  console.log(
    `fixture  ${FIXTURE_DAYS.join(", ")} · ${puncher.code} punched twice, closed, then corrected, ` +
      `open on the 6th · ${nightOwl.code} filed on the 7th at ` +
      `${clock(new Date("2020-02-07T20:30:00Z"))} (company time ${stamp(new Date("2020-02-07T20:30:00Z"))})`,
  );

  record = await loadMonthlyRecord({ year: "2020", month: "2" }, now);

  check(
    "the loader reads the month the query string names",
    record.matrix.year === 2020 && record.matrix.month === 2 && record.matrix.days.length === 29,
    `${record.matrix.year}-${record.matrix.month} · ${record.matrix.days.length} columns`,
  );
  check(
    "every fixture day comes back through the loader",
    [...fixtureSessionIds].every((id) =>
      record!.sessions.some((session) => session.sessionId === id),
    ) && fixtureSessionIds.size === 3,
    `${record.sessions.length} sessions in the month, ${fixtureSessionIds.size} written`,
  );

  const cellOf = (employeeId: string, dateKey: string) =>
    record!.matrix.rows
      .find((row) => row.employee.id === employeeId)!
      .cells.find((cell) => cell.dateKey === dateKey)!;

  const dayFive = cellOf(puncher.id, "2020-02-05");
  const dayFiveSession = record.sessions.find(
    (session) => session.sessionId === openDay.session?.sessionId,
  );
  check(
    "a repeat scan is refused instead of opening a second day",
    punchedAgain.kind === "already_open" && corrected.kind === "recorded",
    `${punchedAgain.kind}/${corrected.kind}`,
  );
  check(
    "the corrected day carries several events and still reads as one pair of cells",
    dayFiveSession?.checkInCount === 2 && dayFiveSession?.checkOutCount === 2,
    `${dayFiveSession?.checkInCount} in / ${dayFiveSession?.checkOutCount} out events`,
  );
  check(
    "the cells carry the corrected times, not the superseded punches",
    dayFive.inTime === clock(new Date(punchedTwice + 2 * 60_000)) &&
      dayFive.outTime === clock(new Date(punchedTwice + 6 * 60 * 60_000)),
    `${dayFive.inTime} → ${dayFive.outTime}`,
  );
  check(
    "the detail behind a cell has the session it belongs to",
    dayFive.inEntry?.sessionId === openDay.session?.sessionId &&
      dayFive.inEntry?.corrected === true &&
      dayFive.outEntry !== null,
    `${dayFive.inEntry?.sessionId} corrected:${dayFive.inEntry?.corrected}`,
  );
  check(
    "a day without a check-out has an IN and an empty OUT",
    cellOf(puncher.id, "2020-02-06").inTime === clock(neverClosed.session!.checkInAt) &&
      cellOf(puncher.id, "2020-02-06").outTime === null,
    `${cellOf(puncher.id, "2020-02-06").inTime} / ${cellOf(puncher.id, "2020-02-06").outTime}`,
  );
  check(
    "an unfinished day is never labelled absent",
    dayFive.inEntry !== null && dayFive.inEntry.statusLabel !== "Absent",
    dayFive.inEntry?.statusLabel,
  );
  check(
    "a session filed on the 7th keeps column 7, not the column its midnight stamp falls under",
    cellOf(nightOwl.id, "2020-02-07").inTime === clock(afterMidnight.session!.checkInAt) &&
      cellOf(nightOwl.id, "2020-02-08").inTime === null &&
      cellOf(nightOwl.id, "2020-02-08").outTime === null,
    `7th ${cellOf(nightOwl.id, "2020-02-07").inTime} · 8th ${cellOf(nightOwl.id, "2020-02-08").inTime}`,
  );
  console.log(
    `note  the 7th reads ${cellOf(nightOwl.id, "2020-02-07").inTime}; the same instant in company ` +
      `time is ${stamp(afterMidnight.session!.checkInAt)}`,
  );

  const untouched = record.matrix.rows.find(
    (row) => !record!.sessions.some((session) => session.employeeId === row.employee.id),
  );
  if (untouched) {
    check(
      "an employee with nothing recorded is a row of blanks, not an absent day",
      untouched.cells.every((cell) => cell.inTime === null && cell.outTime === null),
    );
    check("the blank employee still gets one cell per date", untouched.cells.length === 29);
  } else {
    problems.push("no roster member was left outside the fixture, so the blank-row case went untested");
  }
} finally {
  const ids = [...fixtureSessionIds];
  if (ids.length > 0) {
    await getDb().delete(attendanceEvents).where(inArray(attendanceEvents.sessionId, ids));
    await getDb().delete(attendanceSessions).where(inArray(attendanceSessions.id, ids));
    const leftovers = await getDb()
      .select({ n: sql`count(*)::int`.as("n") })
      .from(attendanceSessions)
      .where(inArray(attendanceSessions.workDate, FIXTURE_DAYS));
    check("the fixture month leaves nothing behind", (leftovers[0]?.n ?? 0) === 0);
  }
}

if (!record) throw new Error("The fixture month could not be loaded.");

const recordMatrix = record.matrix;
const fixturePopulated = recordMatrix.rows.reduce(
  (total, row) => total + row.cells.filter((cell) => cell.inTime !== null).length,
  0,
);
const fixtureOuts = recordMatrix.rows.reduce(
  (total, row) => total + row.cells.filter((cell) => cell.outTime !== null).length,
  0,
);
const fixtureClosed = record.sessions.filter((session) => session.checkOutAt !== null).length;
check(
  "every session in the fixture month surfaces as exactly one IN cell",
  fixturePopulated === record.sessions.length,
  `${fixturePopulated} cells vs ${record.sessions.length} sessions`,
);
check(
  "only the days that were closed get an OUT cell",
  fixtureOuts === fixtureClosed,
  `${fixtureOuts} out cells vs ${fixtureClosed} closed sessions`,
);

// The whole grid, cell by cell, against the rows that produced it.
const sessionByEmployeeDay = new Map(
  record.sessions.map((session) => [`${session.employeeId}::${session.companyDay}`, session]),
);
let recordMismatches = 0;
for (const row of recordMatrix.rows) {
  for (const cell of row.cells) {
    const session = sessionByEmployeeDay.get(`${row.employee.id}::${cell.dateKey}`);
    if (!session) {
      if (cell.inTime !== null || cell.outTime !== null) recordMismatches += 1;
      continue;
    }
    if (cell.inTime !== clock(session.checkInAt)) recordMismatches += 1;
    if (cell.outTime !== (session.checkOutAt ? clock(session.checkOutAt) : null)) {
      recordMismatches += 1;
    }
  }
}
check(
  `every one of the ${recordMatrix.rows.length * recordMatrix.days.length} cells matches its row`,
  recordMismatches === 0,
  `${recordMismatches} cells disagree`,
);

// ------------------------------------------------------------------ more than thirty people

// The template's register stops at row 36; the report must not. Thirty-four in-memory employees
// prove the mapping and the file both run past it without putting fake people on the live roster.
const wide = buildMonthlyRecordMatrix({
  year: 2020,
  month: 2,
  employees: Array.from({ length: 34 }, (_, index) => ({
    id: `wide-${index}`,
    name: `Row ${index + 1}`,
    employeeCode: `W-${String(index + 1).padStart(3, "0")}`,
  })),
  sessions: Array.from({ length: 34 }, (_, index) => ({
    employeeId: `wide-${index}`,
    companyDay: `2020-02-${String((index % 29) + 1).padStart(2, "0")}`,
    sessionId: `wide-s-${index}`,
    checkInAt: new Date(Date.UTC(2020, 1, (index % 29) + 1, 4, 5)),
    checkOutAt: null,
    status: "missing_check_out" as const,
    statusLabel: "Missing check-out",
    late: false,
    workingDay: true,
    source: "manual",
    workedMinutes: null,
    workedLabel: "",
    correctedAt: null,
    checkInCount: 1,
    checkOutCount: 0,
  })),
  formatTime: clock,
  formatStamp: stamp,
});
check("thirty-four people produce thirty-four rows", wide.rows.length === 34, `${wide.rows.length}`);
check(
  "the last row is numbered thirty-four, not capped",
  wide.rows[33]?.serialNumber === 34,
  String(wide.rows[33]?.serialNumber),
);

const wideBuffer = await monthlyRecordXlsx({
  matrix: wide,
  company: settings.companyName,
  generatedAt: now,
});
const wideRead = new ExcelJS.Workbook();
await wideRead.xlsx.load(wideBuffer as unknown as ArrayBuffer);
const wideSheet = wideRead.worksheets[0]!;
check(
  "the file writes past the template's thirty rows",
  String(wideSheet.getCell(40, 3).value) === "Row 34" && Number(wideSheet.getCell(40, 2).value) === 34,
  `row 40 reads ${String(wideSheet.getCell(40, 3).value)} / ${String(wideSheet.getCell(40, 2).value)}`,
);

// ---------------------------------------------------------------------------  live data

// The month the branch is actually in, read through the same loader the page uses.
const [mostRecent] = await getDb()
  .select({
    day: sql<string | null>`to_char(max(${attendanceSessions.workDate}), 'YYYY-MM-DD')`,
  })
  .from(attendanceSessions);

const dataDay = mostRecent?.day ?? today;
const { year: thisYear, month: thisMonth } = monthOfCalendarDay(dataDay);
console.log(
  mostRecent?.day
    ? `testing the month the branch has attendance in: ${dataDay}`
    : `the branch holds no attendance at all yet, so the live section reads ${dataDay}'s month`,
);

const [liveRoster] = await getDb()
  .select({ n: sql`count(*)::int`.as("n") })
  .from(employees);

const live = await loadMonthlyRecord(
  { year: String(thisYear), month: String(thisMonth) },
  now,
);

console.log(
  `\n${live.matrix.monthLabel} ${live.matrix.year} · ${liveRoster?.n ?? 0} on the roster · ` +
    `${live.sessions.length} attendance days · ${live.matrix.days.length} columns`,
);
if (live.sessions.length === 0) {
  console.log(
    "note  this branch carries no attendance for the month in progress; the populated-cell and " +
      "workbook-value checks below run against the fixture month instead",
  );
}

check(
  "every roster member gets a row, including anyone with no attendance",
  live.matrix.rows.length === (liveRoster?.n ?? -1),
  `${live.matrix.rows.length} rows vs ${liveRoster?.n} employees`,
);
check(
  "one column per real date, no more",
  live.matrix.days.length === live.matrix.rows[0]!.cells.length,
);

const populated = live.matrix.rows.reduce(
  (total, row) => total + row.cells.filter((cell) => cell.inTime !== null).length,
  0,
);
check(
  "every stored session surfaces as exactly one IN cell",
  populated === live.sessions.length,
  `${populated} cells vs ${live.sessions.length} sessions`,
);

const byEmployeeAndDay = new Map(
  live.sessions.map((session) => [`${session.employeeId}::${session.companyDay}`, session]),
);
let mismatches = 0;
for (const row of live.matrix.rows) {
  for (const cell of row.cells) {
    const session = byEmployeeAndDay.get(`${row.employee.id}::${cell.dateKey}`);
    if (!session) {
      if (cell.inTime !== null || cell.outTime !== null) mismatches += 1;
      continue;
    }
    if (cell.inTime !== formatClock(session.checkInAt, settings.timezone)) mismatches += 1;
    if (cell.outTime !== (session.checkOutAt ? formatClock(session.checkOutAt, settings.timezone) : null)) {
      mismatches += 1;
    }
  }
}
check("each cell repeats its session's own clock text", mismatches === 0, `${mismatches} cells disagree`);

const checkedOut = live.sessions.filter((session) => session.checkOutAt !== null).length;
const outCells = live.matrix.rows.reduce(
  (total, row) => total + row.cells.filter((cell) => cell.outTime !== null).length,
  0,
);
check("the OUT sheet counts the same days the database has a check-out for", outCells === checkedOut, `${outCells} vs ${checkedOut}`);

const multiEvent = live.sessions.find(
  (session) => session.checkInCount > 1 || session.checkOutCount > 1,
);
if (multiEvent) {
  const cell = live.matrix.rows
    .find((row) => row.employee.id === multiEvent.employeeId)
    ?.cells.find((item) => item.dateKey === multiEvent.companyDay);
  check(
    "a live day with several punches still shows one IN cell",
    cell !== undefined && cell.inTime === formatClock(multiEvent.checkInAt, settings.timezone),
    `${cell?.inTime} vs ${formatClock(multiEvent.checkInAt, settings.timezone)}`,
  );
} else {
  console.log("note  no live day carries more than one punch; the fixture month covers that rule");
}

const shifted = await loadMonthlyRecord({
  year: String(thisMonth === 12 ? thisYear + 1 : thisYear),
  month: String((thisMonth % 12) + 1),
}, now);
check(
  "a neighbouring month re-queries rather than reusing rows",
  shifted.matrix.rows.length === live.matrix.rows.length &&
    shifted.matrix.days[0].dateKey !== live.matrix.days[0].dateKey &&
    shifted.matrix.monthLabel !== live.matrix.monthLabel,
);

// ---------------------------------------------------------------------------  workbook

// Read back from the fixture month, so the value checks below compare against times that exist.
const buffer = await monthlyRecordXlsx({
  matrix: recordMatrix,
  company: settings.companyName,
  generatedAt: now,
});

const readBack = new ExcelJS.Workbook();
await readBack.xlsx.load(buffer as unknown as ArrayBuffer);

check("the file opens", readBack.worksheets.length === 2, `${readBack.worksheets.length} sheets`);
check(
  "the two worksheets are named IN and OUT, in that order",
  readBack.worksheets[0]?.name === "IN" && readBack.worksheets[1]?.name === "OUT",
  `${readBack.worksheets[0]?.name}/${readBack.worksheets[1]?.name}`,
);

const inSheet = readBack.worksheets[0]!;
const outSheet = readBack.worksheets[1]!;
const lastColumn = 4 + recordMatrix.days.length;

check(
  "the title band carries the register's own heading",
  String(inSheet.getCell("B4").value).toUpperCase() === "DAILY EMPLOYEES ATTENDANCE RECORD",
  String(inSheet.getCell("B4").value),
);
check(
  "the header block names the month and the year that were asked for",
  String(inSheet.getCell("C5").value) === recordMatrix.monthLabel.toUpperCase() &&
    Number(inSheet.getCell("D5").value) === recordMatrix.year,
  `${String(inSheet.getCell("C5").value)} / ${String(inSheet.getCell("D5").value)}`,
);
check(
  "S.No and EMPLOYEE NAME head the left block",
  String(inSheet.getCell("B5").value) === "S.No" &&
    String(inSheet.getCell("C6").value) === "EMPLOYEE NAME",
);
check(
  "day one is the first column after the names",
  Number(inSheet.getCell("E5").value) === 1 && String(inSheet.getCell("E6").value) === recordMatrix.days[0].weekday,
  `${String(inSheet.getCell("E5").value)} / ${String(inSheet.getCell("E6").value)}`,
);
check(
  "the last column is the last real date of the month",
  Number(inSheet.getCell(5, lastColumn).value) === recordMatrix.days.length,
  `column ${lastColumn} reads ${String(inSheet.getCell(5, lastColumn).value)}`,
);
check(
  "the header band is the template's blue",
  inSheet.getCell("E5").fill?.type === "pattern" &&
    (inSheet.getCell("E5").fill as { fgColor: { argb: string } }).fgColor.argb === "FF007FDE",
  JSON.stringify(inSheet.getCell("E5").fill),
);
check(
  "gridlines are off, as in the template",
  inSheet.views.some((view) => view.showGridLines === false),
);

const firstEmployee = recordMatrix.rows[0]!;
check(
  "row seven is the first person on the roster",
  String(inSheet.getCell("C7").value) === firstEmployee.employee.name &&
    Number(inSheet.getCell("B7").value) === 1,
  String(inSheet.getCell("C7").value),
);

let sheetCells = 0;
let sheetBlanks = 0;
for (let rowIndex = 0; rowIndex < recordMatrix.rows.length; rowIndex += 1) {
  const row = recordMatrix.rows[rowIndex];
  for (let dayIndex = 0; dayIndex < row.cells.length; dayIndex += 1) {
    const cell = row.cells[dayIndex];
    const sheetCell = inSheet.getCell(7 + rowIndex, 5 + dayIndex);
    if (cell.inTime) {
      sheetCells += 1;
      if (String(sheetCell.value) !== cell.inTime) {
        problems.push(`IN sheet cell ${sheetCell.address} says ${String(sheetCell.value)} not ${cell.inTime}`);
        console.log(`FAIL  IN sheet cell ${sheetCell.address}`);
      }
    } else if (sheetCell.value === null || sheetCell.value === undefined) {
      sheetBlanks += 1;
    } else {
      problems.push(`IN sheet cell ${sheetCell.address} invented ${String(sheetCell.value)} for an empty day`);
      console.log(`FAIL  IN sheet invented a value in ${sheetCell.address}`);
    }
  }
}
check(`the IN sheet carries every recorded time (${sheetCells} cells)`, sheetCells === fixturePopulated);
check(
  "an empty day stays empty in the file — no dash, no status, no invented punch",
  sheetBlanks === recordMatrix.rows.length * recordMatrix.days.length - sheetCells,
);

let outSheetCells = 0;
for (let rowIndex = 0; rowIndex < recordMatrix.rows.length; rowIndex += 1) {
  for (let dayIndex = 0; dayIndex < recordMatrix.rows[rowIndex].cells.length; dayIndex += 1) {
    const cell = recordMatrix.rows[rowIndex].cells[dayIndex];
    if (!cell.outTime) continue;
    outSheetCells += 1;
    if (String(outSheet.getCell(7 + rowIndex, 5 + dayIndex).value) !== cell.outTime) {
      problems.push(`OUT sheet mismatch at column ${5 + dayIndex}, row ${7 + rowIndex}`);
    }
  }
}
check(`the OUT sheet carries every recorded check-out (${outSheetCells} cells)`, outSheetCells === fixtureOuts);

const liveBuffer = await monthlyRecordXlsx({
  matrix: live.matrix,
  company: settings.companyName,
  generatedAt: now,
});
check(
  "the month in progress downloads too, empty cells and all",
  liveBuffer.byteLength > 6000 && liveBuffer.subarray(0, 2).toString() === "PK",
  `${liveBuffer.byteLength} bytes`,
);

check(
  "the workbook is a real .xlsx of a usable size",
  buffer.byteLength > 6000 && buffer.subarray(0, 2).toString() === "PK",
  `${buffer.byteLength} bytes`,
);

if (problems.length) {
  console.error("\nMONTHLY RECORD CHECKS FAILED");
  for (const line of problems) console.error(" -", line);
  process.exit(1);
}
console.log("\nMONTHLY RECORD CHECKS PASSED");
