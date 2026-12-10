import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { employees } from "@/db/schema";
import { shiftCalendarDate } from "@/lib/date-range";
import { companyDayOf, dayBounds, minutesIntoDay, rangeBounds } from "@/lib/time";
import { listDepartments, type DepartmentRow } from "./departments";
import {
  getDailySummary,
  listAttendanceEvents,
  listAttendanceSessions,
  rollupByDay,
  summariseSessions,
  type AttendanceEventRow,
  type AttendanceSession,
  type AttendanceTotals,
  type DailyRollup,
  type DailySummary,
} from "./attendance";
import { listRecentlyAddedEmployees, type EmployeeRecord } from "./employees";
import { getSettings, type Settings } from "./settings";

export type Headcount = { total: number; active: number; inactive: number };

async function readHeadcount(): Promise<Headcount> {
  const [row] = await getDb()
    .select({
      // `::int` because Postgres `count()` is int8, which the HTTP driver hands back as a string.
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${employees.status} = 'active')::int`,
      inactive: sql<number>`count(*) filter (where ${employees.status} = 'inactive')::int`,
    })
    .from(employees);

  return { total: row?.total ?? 0, active: row?.active ?? 0, inactive: row?.inactive ?? 0 };
}

export type DashboardData = {
  settings: Settings;
  instant: Date;
  companyDay: string;
  dayWindow: { start: Date; end: Date };
  headcount: Headcount;
  totals: AttendanceTotals;
  /** Today's figures, counted by Postgres over the same rows the attendance page shows. */
  summary: DailySummary;
  /** Recent company days that actually have attendance, oldest first — nothing is padded. */
  trend: DailyRollup[];
  departments: DepartmentRow[];
  presentNow: AttendanceSession[];
  todaySessions: AttendanceSession[];
  recentEvents: AttendanceEventRow[];
  recentEmployees: EmployeeRecord[];
};

const TREND_DAYS = 14;

/** Every figure here is a query result; an empty company reads as zero, never as an invented number. */
export async function getDashboardData(now: Date): Promise<DashboardData> {
  const settings = await getSettings();
  const dayWindow = dayBounds(settings.timezone, now);
  const companyDay = companyDayOf(settings.timezone, now);
  const trendWindow = rangeBounds(
    settings.timezone,
    shiftCalendarDate(companyDay, -(TREND_DAYS - 1)),
    companyDay,
  );

  const [headcount, windowed, events, recentEmployees, departments, summary] = await Promise.all([
    readHeadcount(),
    listAttendanceSessions(settings, trendWindow.start, trendWindow.end, {}, companyDay, now),
    listAttendanceEvents(dayWindow.start, dayWindow.end, 8),
    listRecentlyAddedEmployees(5),
    listDepartments(),
    getDailySummary(companyDay, companyDay),
  ]);

  const todaySessions = windowed.filter((session) => session.companyDay === companyDay);

  const presentNow = todaySessions
    .filter((session) => session.status === "open")
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, "en", { numeric: true }));

  return {
    settings,
    instant: now,
    companyDay,
    dayWindow,
    headcount,
    totals: summariseSessions(todaySessions, companyDay),
    summary,
    trend: rollupByDay(windowed),
    departments,
    presentNow,
    todaySessions,
    recentEvents: events,
    recentEmployees,
  };
}

export function greetingFor(timeZone: string, instant: Date): string {
  const hour = Math.floor(minutesIntoDay(instant, timeZone) / 60);
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}
