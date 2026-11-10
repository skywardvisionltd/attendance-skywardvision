import "server-only";
import {
  getSettings,
  listAttendanceSessions,
  SESSION_STATUS_LABEL,
  type AttendanceSession,
} from "@/server/queries";
import type { Settings } from "@/server/queries/settings";
import { listEmployees } from "@/server/queries/employees";
import {
  companyDayOf,
  formatClock,
  formatDuration,
  formatInstant,
  rangeBounds,
  requestTime,
} from "@/lib/time";
import {
  buildMonthlyRecordMatrix,
  getMonthlyRecordDays,
  monthOfCalendarDay,
  type MonthlyRecordMatrix,
} from "@/lib/monthly-attendance-record";

export type MonthlyRecordScope = {
  /** Four-digit year from the `?year=` param; anything else falls back to the month in progress. */
  year?: string | null;
  month?: string | null;
};

export type MonthlyRecord = {
  settings: Settings;
  /** `YYYY-MM-DD` for the company, so "today" can be shaded without a second clock. */
  today: string;
  timezone: string;
  matrix: MonthlyRecordMatrix;
  sessions: AttendanceSession[];
};

const YEAR = /^\d{4}$/;
const MONTH = /^\d{1,2}$/;

/**
 * Reads the month out of the query string. A missing or nonsense pair lands on the month the
 * company is in; an out-of-range single value is rejected rather than silently wrapped, because
 * month 13 would otherwise render a grid with no columns.
 */
export function readMonthScope(
  scope: MonthlyRecordScope,
  today: string,
): { year: number; month: number } {
  const fallback = monthOfCalendarDay(today);
  const year = scope.year ?? "";
  const month = scope.month ?? "";

  if (YEAR.test(year) && MONTH.test(month)) {
    const parsedYear = Number(year);
    const parsedMonth = Number(month);
    if (parsedYear >= 1900 && parsedYear <= 9999 && parsedMonth >= 1 && parsedMonth <= 12) {
      return { year: parsedYear, month: parsedMonth };
    }
  }

  return fallback;
}

/**
 * One month of the whole company, in the shape the grid and the workbook both consume.
 *
 * Deliberately not `resolveRange`: that clamps a period to today and caps it at 92 days, which
 * would make a future month collapse into a single column. This report is allowed to look ahead.
 *
 * `now` is a caller-supplied clock for the QA harnesses, which run outside any request scope and
 * so cannot await `connection()`. A page leaves it out and gets the request time.
 */
export async function loadMonthlyRecord(
  scope: MonthlyRecordScope = {},
  now?: Date,
): Promise<MonthlyRecord> {
  const settings = await getSettings();
  const stamp = now ?? (await requestTime());
  const today = companyDayOf(settings.timezone, stamp);

  const { year, month } = readMonthScope(scope, today);
  const days = getMonthlyRecordDays(year, month);
  const bounds = rangeBounds(settings.timezone, days[0]!.dateKey, days[days.length - 1]!.dateKey);

  const [roster, sessions] = await Promise.all([
    listEmployees(),
    listAttendanceSessions(settings, bounds.start, bounds.end, {}, today, stamp),
  ]);

  return {
    settings,
    today,
    timezone: settings.timezone,
    sessions,
    matrix: buildMonthlyRecordMatrix({
      year,
      month,
      employees: roster.map((employee) => ({
        id: employee.id,
        name: employee.fullName,
        employeeCode: employee.employeeCode,
      })),
      sessions: sessions.map((session) => ({
        employeeId: session.employeeId,
        companyDay: session.companyDay,
        sessionId: session.sessionId,
        checkInAt: session.checkInAt,
        checkOutAt: session.checkOutAt,
        status: session.status,
        statusLabel: SESSION_STATUS_LABEL[session.status],
        late: session.late,
        workingDay: session.workingDay,
        source: session.source,
        workedMinutes: session.workedMinutes,
        workedLabel: formatDuration(session.workedMinutes),
        correctedAt: session.correctedAt,
        checkInCount: session.checkInCount,
        checkOutCount: session.checkOutCount,
      })),
      formatTime: (instant) => formatClock(instant, settings.timezone),
      formatStamp: (instant) => formatInstant(instant, settings.timezone),
    }),
  };
}
