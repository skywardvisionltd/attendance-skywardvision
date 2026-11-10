/**
 * Skyward Vision — Employees Monthly Record.
 *
 * Adapted from the owner-supplied `monthly-attendance-template.ts`. Two deliberate departures
 * from it, both because of how this database actually stores attendance:
 *
 * 1. The day bucket is the session's stored `work_date`, never a date re-derived from the
 *    clocking instant. `attendance_sessions.work_date` is documented as "never re-derived", and
 *    an overnight shift whose check-out lands after midnight belongs to the day it started.
 * 2. One session is one cell. The table is unique on `(employee_id, work_date)`, so the
 *    earliest-in / latest-out rule is applied by the check-in and correction flow that writes the
 *    row, not by this pivot. Reading the row instead of `attendance_events` keeps the session
 *    table the single source of truth and carries the correction audit through to the grid.
 */

import { attendanceSourceLabel, type AttendanceSource } from "@/lib/attendance-source";

export type MonthlyRecordDirection = "IN" | "OUT";

export interface MonthlyRecordEmployee {
  id: string;
  name: string;
  employeeCode: string;
}

/** The fields this grid reads off an attendance session — a structural subset, not a second model. */
export interface MonthlyRecordSession {
  employeeId: string;
  /** `YYYY-MM-DD` in the company timezone, straight from `work_date`. */
  companyDay: string;
  sessionId: string;
  checkInAt: Date;
  checkOutAt: Date | null;
  status: "open" | "complete" | "missing_check_out";
  /** Spelled by the server, which owns `SESSION_STATUS_LABEL`. */
  statusLabel: string;
  late: boolean;
  workingDay: boolean;
  source: string;
  workedMinutes: number | null;
  /** Spelled by the server, which owns the only duration formatter in the app. */
  workedLabel: string;
  correctedAt: Date | null;
  checkInCount: number;
  checkOutCount: number;
}

export interface MonthlyRecordDay {
  /** Local calendar date, `YYYY-MM-DD`. */
  dateKey: string;
  dayNumber: number;
  weekday: string;
  isWeekend: boolean;
}

/** Everything the detail popover needs, already rendered in the company timezone. */
export interface MonthlyRecordEntry {
  direction: MonthlyRecordDirection;
  /** Clock text from the platform's own formatter, so screen and download agree. */
  time: string;
  /** Full timestamp text in the company timezone. */
  stamp: string;
  /** ISO instant — the popover's `title` and the export's audit trail. */
  instant: string;
  sessionId: string;
  statusLabel: string;
  late: boolean;
  workingDay: boolean;
  sourceLabel: string;
  workedLabel: string;
  corrected: boolean;
}

export interface MonthlyRecordCell {
  dateKey: string;
  inTime: string | null;
  outTime: string | null;
  inEntry: MonthlyRecordEntry | null;
  outEntry: MonthlyRecordEntry | null;
}

export interface MonthlyRecordRow {
  serialNumber: number;
  employee: MonthlyRecordEmployee;
  cells: MonthlyRecordCell[];
}

export interface MonthlyRecordMatrix {
  year: number;
  month: number;
  monthLabel: string;
  fromDay: string;
  toDay: string;
  days: MonthlyRecordDay[];
  rows: MonthlyRecordRow[];
}

/**
 * Enumerates every real calendar date in the month. Built from `Date.UTC` parts, so February
 * yields 28, 29, or 31 days as the year demands and no nonexistent date can appear.
 */
export function getMonthlyRecordDays(year: number, month: number): MonthlyRecordDay[] {
  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    throw new RangeError("Year must be an integer between 1900 and 9999.");
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError("Month must be an integer from 1 to 12.");
  }

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weekdayFormatter = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });

  return Array.from({ length: daysInMonth }, (_, index) => {
    const dayNumber = index + 1;
    const utcDate = new Date(Date.UTC(year, month - 1, dayNumber));

    return {
      dateKey: `${year}-${String(month).padStart(2, "0")}-${String(dayNumber).padStart(2, "0")}`,
      dayNumber,
      weekday: weekdayFormatter.format(utcDate),
      isWeekend: utcDate.getUTCDay() === 0 || utcDate.getUTCDay() === 6,
    };
  });
}

export function monthRecordLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

/**
 * Pivots the month's sessions into one row per roster member and one cell per calendar date.
 *
 * Employees arrive in the caller's order and keep it, so the grid, the print view and the
 * workbook all number the same person the same way. A roster member with no session in the
 * period still gets a row — the report is the whole company for that month, not only whoever
 * clocked in.
 */
export function buildMonthlyRecordMatrix(args: {
  year: number;
  month: number;
  employees: MonthlyRecordEmployee[];
  sessions: MonthlyRecordSession[];
  /** Renders an instant as clock text. Supplied by the server so one formatter owns every figure. */
  formatTime: (instant: Date) => string;
  /** Renders an instant as the full date-and-time line. */
  formatStamp: (instant: Date) => string;
}): MonthlyRecordMatrix {
  const { year, month, employees, sessions, formatTime, formatStamp } = args;
  const days = getMonthlyRecordDays(year, month);
  const dateKeys = new Set(days.map((day) => day.dateKey));

  // Sessions outside the month are dropped here rather than in SQL so the same loader can be
  // pointed at any period, and so a `work_date` that somehow falls outside can never spill into
  // a neighbouring column.
  const byEmployeeAndDay = new Map<string, MonthlyRecordSession>();
  for (const session of sessions) {
    if (!dateKeys.has(session.companyDay)) continue;
    byEmployeeAndDay.set(`${session.employeeId}::${session.companyDay}`, session);
  }

  const entry = (
    session: MonthlyRecordSession,
    direction: MonthlyRecordDirection,
    instant: Date,
  ): MonthlyRecordEntry => ({
    direction,
    time: formatTime(instant),
    stamp: formatStamp(instant),
    instant: instant.toISOString(),
    sessionId: session.sessionId,
    statusLabel: session.statusLabel,
    late: session.late,
    workingDay: session.workingDay,
    sourceLabel: attendanceSourceLabel(session.source as AttendanceSource),
    workedLabel: session.workedLabel,
    corrected: session.correctedAt !== null,
  });

  const rows = employees.map((employee, employeeIndex): MonthlyRecordRow => ({
    serialNumber: employeeIndex + 1,
    employee,
    cells: days.map((day): MonthlyRecordCell => {
      const session = byEmployeeAndDay.get(`${employee.id}::${day.dateKey}`);
      const checkOutAt = session?.checkOutAt ?? null;

      return {
        dateKey: day.dateKey,
        inTime: session ? formatTime(session.checkInAt) : null,
        outTime: session && checkOutAt ? formatTime(checkOutAt) : null,
        inEntry: session ? entry(session, "IN", session.checkInAt) : null,
        outEntry: session && checkOutAt ? entry(session, "OUT", checkOutAt) : null,
      };
    }),
  }));

  const first = days[0]!;
  const last = days[days.length - 1]!;

  return {
    year,
    month,
    monthLabel: monthRecordLabel(year, month),
    fromDay: first.dateKey,
    toDay: last.dateKey,
    days,
    rows,
  };
}

/** The month a viewer lands on: the one the company is currently in, read from today's bucket. */
export function monthOfCalendarDay(todayCalendarDay: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayCalendarDay);
  if (!match) throw new RangeError(`Expected a YYYY-MM-DD calendar day, received ${todayCalendarDay}.`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function shiftMonth(year: number, month: number, months: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + months;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}
