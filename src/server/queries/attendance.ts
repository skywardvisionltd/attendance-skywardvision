import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  isNull,
  lt,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { getDb } from "@/db/client";
import { containsPattern } from "@/lib/like";
import { isUuid } from "@/lib/search-params";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { type AttendanceSource } from "@/lib/attendance-source";
import {
  admins,
  attendanceEvents,
  attendanceSessions,
  departments,
  employees,
} from "@/db/schema";
import { companyDayOf, minutesIntoDay, parseClockMinutes, weekdayKey } from "@/lib/time";
import type { Settings } from "@/server/queries/settings";

/**
 * `open` is what the database stores while a day is unfinished. Once the company day moves on,
 * an unfinished day is reported as `missing_check_out` — the stored row is never rewritten.
 */
export type SessionStatus = "open" | "complete" | "missing_check_out";

/** How a stored session reads to whoever is looking at it, on screen or in a file. */
export const SESSION_STATUS_LABEL: Record<SessionStatus, string> = {
  complete: "Checked out",
  open: "Checked in",
  missing_check_out: "Missing check-out",
};

export type AttendanceSession = {
  sessionId: string;
  key: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string | null;
  photoUrl: string | null;
  departmentName: string | null;
  departmentId: string | null;
  companyDay: string;
  checkInAt: Date;
  checkOutAt: Date | null;
  checkInCount: number;
  checkOutCount: number;
  workedMinutes: number | null;
  openElapsedMinutes: number | null;
  late: boolean;
  workingDay: boolean;
  status: SessionStatus;
  source: AttendanceSource;
  correctedAt: Date | null;
};

type RawSessionRow = {
  sessionId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string | null;
  photoUrl: string | null;
  departmentName: string | null;
  departmentId: string | null;
  companyDay: string;
  checkInAt: Date;
  checkOutAt: Date | null;
  durationSeconds: number | null;
  late: boolean;
  status: "open" | "complete";
  source: AttendanceSource;
  correctedAt: Date | null;
  checkInCount: number;
  checkOutCount: number;
};

const eventCount = (type: "check_in" | "check_out") =>
  sql<number>`(
    select count(*)::int from "attendance_events" as "evt"
    where "evt"."session_id" = "attendance_sessions"."id" and "evt"."type" = ${type}
  )`.as(`${type}_count`);

const sessionSelect = {
  sessionId: attendanceSessions.id,
  employeeId: employees.id,
  employeeCode: employees.employeeCode,
  employeeName: employees.fullName,
  designation: employees.designation,
  photoUrl: employees.photoUrl,
  departmentName: departments.name,
  departmentId: employees.departmentId,
  companyDay: attendanceSessions.workDate,
  checkInAt: attendanceSessions.checkInAt,
  checkOutAt: attendanceSessions.checkOutAt,
  durationSeconds: attendanceSessions.durationSeconds,
  late: attendanceSessions.late,
  status: attendanceSessions.status,
  source: attendanceSessions.source,
  correctedAt: attendanceSessions.correctedAt,
  checkInCount: eventCount("check_in"),
  checkOutCount: eventCount("check_out"),
};

function sessionsSource() {
  return getDb()
    .select(sessionSelect)
    .from(attendanceSessions)
    .innerJoin(employees, eq(employees.id, attendanceSessions.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId));
}

/**
 * Inclusive company-local day window matching an instant range. `rangeBounds` hands back the
 * first instant of the day *after* the period, so the last company day in range is one instant
 * before it — otherwise the day after the period leaks into every report.
 */
function dayWindow(timeZone: string, start: Date, end: Date) {
  return { fromDay: companyDayOf(timeZone, start), toDay: companyDayOf(timeZone, new Date(end.getTime() - 1)) };
}

/**
 * One row per employee per company day, read straight from `attendance_sessions`. Nothing here
 * synthesises a session: a row exists only because an admin recorded a check-in.
 */
function toSession(
  row: RawSessionRow,
  settings: Settings,
  today: string,
  now: Date,
): AttendanceSession {
  const checkInAt = new Date(row.checkInAt);
  const checkOutAt = row.checkOutAt ? new Date(row.checkOutAt) : null;

  const status: SessionStatus =
    row.status === "complete" ? "complete" : row.companyDay < today ? "missing_check_out" : "open";

  const workedMinutes =
    row.durationSeconds !== null
      ? row.durationSeconds / 60
      : checkOutAt
        ? Math.max(0, (checkOutAt.getTime() - checkInAt.getTime()) / 60_000)
        : null;

  const openElapsedMinutes =
    status === "open" ? Math.max(0, (now.getTime() - checkInAt.getTime()) / 60_000) : null;

  // The bucket is a calendar date; noon keeps the weekday lookup zone-safe.
  const weekday = weekdayKey(new Date(`${row.companyDay}T12:00:00Z`), "UTC");

  return {
    sessionId: row.sessionId,
    key: `${row.employeeId}:${row.companyDay}`,
    employeeId: row.employeeId,
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    designation: row.designation,
    photoUrl: row.photoUrl,
    departmentName: row.departmentName,
    departmentId: row.departmentId,
    companyDay: row.companyDay,
    checkInAt,
    checkOutAt,
    checkInCount: row.checkInCount,
    checkOutCount: row.checkOutCount,
    workedMinutes,
    openElapsedMinutes,
    late: row.late,
    workingDay: settings.workingDays.includes(weekday),
    status,
    source: row.source,
    correctedAt: row.correctedAt ? new Date(row.correctedAt) : null,
  };
}

/**
 * Whether a check-in instant counts as late under the settings row at that moment. The result
 * is stored on the session, so later settings changes never restate history.
 */
export function isLateInstant(instant: Date, settings: Settings): boolean {
  const startMinutes = parseClockMinutes(settings.standardCheckIn);
  if (startMinutes === null) return false;
  return minutesIntoDay(instant, settings.timezone) > startMinutes + settings.lateGraceMinutes;
}

export type AttendanceSessionFilters = {
  /** Roster uuid, or `""` for no restriction. */
  employeeId?: string;
  /** Department uuid, or `"none"` for employees without a department. */
  departmentId?: string;
  /** Matches name, code or designation. */
  search?: string;
};

function sessionConditions(filters: AttendanceSessionFilters) {
  const conditions: SQLWrapper[] = [];

  // A hand-edited uuid in a query string would make Postgres throw instead of returning nothing,
  // so unrecognisable ids are dropped and the page reads as "no filter".
  if (filters.employeeId && isUuid(filters.employeeId)) {
    conditions.push(eq(employees.id, filters.employeeId));
  }

  if (filters.departmentId) {
    if (filters.departmentId === "none") {
      conditions.push(isNull(employees.departmentId));
    } else if (isUuid(filters.departmentId)) {
      conditions.push(eq(employees.departmentId, filters.departmentId));
    }
  }

  const search = filters.search?.trim();
  if (search) {
    const pattern = containsPattern(search);
    conditions.push(
      or(
        ilike(employees.fullName, pattern),
        ilike(employees.employeeCode, pattern),
        ilike(employees.designation, pattern),
      )!,
    );
  }

  return conditions;
}

/**
 * Sessions inside the instant window, narrowed by the identity filters. `today` and `now` come
 * from the caller so one page renders against a single clock.
 */
export async function listAttendanceSessions(
  settings: Settings,
  start: Date,
  end: Date,
  filters: AttendanceSessionFilters = {},
  today: string,
  now: Date,
): Promise<AttendanceSession[]> {
  const { fromDay, toDay } = dayWindow(settings.timezone, start, end);

  const rows = await sessionsSource()
    .where(
      and(
        gte(attendanceSessions.workDate, fromDay),
        sql`${attendanceSessions.workDate} <= ${toDay}`,
        ...sessionConditions(filters),
      ),
    )
    .orderBy(desc(attendanceSessions.workDate), asc(employees.employeeCode));

  return rows.map((row) => toSession(row, settings, today, now));
}

export async function listEmployeeSessions(
  settings: Settings,
  employeeId: string,
  start: Date,
  end: Date,
  today: string,
  now: Date,
  limit = 400,
): Promise<AttendanceSession[]> {
  const { fromDay, toDay } = dayWindow(settings.timezone, start, end);

  const rows = await sessionsSource()
    .where(
      and(
        eq(attendanceSessions.employeeId, employeeId),
        gte(attendanceSessions.workDate, fromDay),
        sql`${attendanceSessions.workDate} <= ${toDay}`,
      ),
    )
    .orderBy(desc(attendanceSessions.workDate))
    .limit(limit);

  return rows.map((row) => toSession(row, settings, today, now));
}

/** The still-unfinished session for this employee's company day, if there is one. */
export async function getOpenSession(
  settings: Settings,
  employeeId: string,
  today: string,
  now: Date,
): Promise<AttendanceSession | null> {
  const session = await getSessionByDay(settings, employeeId, today, now);
  return session && session.status === "open" ? session : null;
}

export async function getSessionByDay(
  settings: Settings,
  employeeId: string,
  workDate: string,
  now: Date,
): Promise<AttendanceSession | null> {
  const rows = await sessionsSource()
    .where(and(eq(attendanceSessions.employeeId, employeeId), eq(attendanceSessions.workDate, workDate)))
    .limit(1);

  const row = rows[0];
  // A day is only "missing a check-out" once the company has moved past it.
  return row ? toSession(row, settings, companyDayOf(settings.timezone, now), now) : null;
}

export async function getSessionById(
  settings: Settings,
  sessionId: string,
  today: string,
  now: Date,
): Promise<AttendanceSession | null> {
  const rows = await sessionsSource()
    .where(eq(attendanceSessions.id, sessionId))
    .limit(1);

  return rows[0] ? toSession(rows[0], settings, today, now) : null;
}

export type DailyRosterRow = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string | null;
  photoUrl: string | null;
  departmentName: string | null;
  departmentId: string | null;
  employeeStatus: "active" | "inactive";
  session: AttendanceSession | null;
};

/**
 * The whole roster for one company day with that day's session left-joined on, so employees
 * without a record still appear instead of silently disappearing from the table.
 */
export async function listDailyRoster(
  settings: Settings,
  workDate: string,
  today: string,
  now: Date,
  filters: AttendanceSessionFilters = {},
): Promise<DailyRosterRow[]> {
  const conditions = sessionConditions(filters);

  const rows = await getDb()
    .select({
      ...sessionSelect,
      employeeStatus: employees.status,
    })
    .from(employees)
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .leftJoin(
      attendanceSessions,
      and(
        eq(attendanceSessions.employeeId, employees.id),
        eq(attendanceSessions.workDate, workDate),
      ),
    )
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(employees.employeeCode));

  return rows.map((row) => ({
    employeeId: row.employeeId,
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    designation: row.designation,
    photoUrl: row.photoUrl,
    departmentName: row.departmentName,
    departmentId: row.departmentId,
    employeeStatus: row.employeeStatus,
    session: row.sessionId
      ? toSession({ ...row, companyDay: workDate } as unknown as RawSessionRow, settings, today, now)
      : null,
  }));
}

export type DailySummary = {
  totalEmployees: number;
  checkedIn: number;
  checkedOut: number;
  currentlyPresent: number;
  notCheckedIn: number;
  lateArrivals: number;
  missingCheckOuts: number;
  workedMinutes: number;
};

/**
 * Every headline figure for one company day, counted by Postgres over the real rows. The roster
 * half is counted with the same identity filters as the session half, so a filtered sheet never
 * compares a department's check-ins against the whole company.
 */
export async function getDailySummary(
  workDate: string,
  today: string,
  filters: AttendanceSessionFilters = {},
): Promise<DailySummary> {
  const conditions = [eq(attendanceSessions.workDate, workDate), ...sessionConditions(filters)];

  const [row] = await getDb()
    .select({
      // `::int` because Postgres `count()` is int8, which the HTTP driver hands back as a string.
      checkedIn: sql<number>`count(*)::int`.as("checked_in"),
      checkedOut: sql<number>`count(*) filter (where ${attendanceSessions.status} = 'complete')::int`.as(
        "checked_out",
      ),
      present: sql<number>`count(*) filter (where ${attendanceSessions.status} = 'open' and ${workDate} = ${today})::int`.as(
        "present",
      ),
      lateArrivals: sql<number>`count(*) filter (where ${attendanceSessions.late})::int`.as("late_arrivals"),
      missing: sql<number>`count(*) filter (where ${attendanceSessions.status} = 'open' and ${workDate} < ${today})::int`.as(
        "missing",
      ),
      workedSeconds: sql<number>`coalesce(sum(${attendanceSessions.durationSeconds}), 0)::int`.as(
        "worked_seconds",
      ),
    })
    .from(attendanceSessions)
    .innerJoin(employees, eq(employees.id, attendanceSessions.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .where(and(...conditions));

  const identityFilters = sessionConditions(filters);
  const [rosterRow] = await getDb()
    .select({ total: sql<number>`count(*)::int`.as("total") })
    .from(employees)
    .where(identityFilters.length > 0 ? and(...identityFilters) : undefined);

  const totalEmployees = rosterRow?.total ?? 0;
  const checkedIn = row?.checkedIn ?? 0;

  return {
    totalEmployees,
    checkedIn,
    checkedOut: row?.checkedOut ?? 0,
    currentlyPresent: row?.present ?? 0,
    notCheckedIn: Math.max(0, totalEmployees - checkedIn),
    lateArrivals: row?.lateArrivals ?? 0,
    missingCheckOuts: row?.missing ?? 0,
    workedMinutes: (row?.workedSeconds ?? 0) / 60,
  };
}

/**
 * Unfinished sessions from days the company has already moved past — the exceptions feed.
 * These are the stored rows, not a guess about who forgot to clock out.
 */
export async function listMissingCheckOuts(
  settings: Settings,
  today: string,
  now: Date,
  fromDay: string,
  limit = 100,
): Promise<AttendanceSession[]> {
  const rows = await sessionsSource()
    .where(
      and(
        eq(attendanceSessions.status, "open"),
        lt(attendanceSessions.workDate, today),
        gte(attendanceSessions.workDate, fromDay),
      ),
    )
    .orderBy(desc(attendanceSessions.workDate), asc(employees.employeeCode))
    .limit(limit);

  return rows.map((row) => toSession(row, settings, today, now));
}

export type AttendanceEventRow = {
  id: string;
  type: "check_in" | "check_out";
  occurredAt: Date;
  createdAt: Date;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  adminName: string | null;
  reason: string | null;
  correctsEventId: string | null;
};

const eventSelect = {
  id: attendanceEvents.id,
  type: attendanceEvents.type,
  occurredAt: attendanceEvents.occurredAt,
  createdAt: attendanceEvents.createdAt,
  employeeId: employees.id,
  employeeCode: employees.employeeCode,
  employeeName: employees.fullName,
  departmentName: departments.name,
  adminName: admins.fullName,
  reason: attendanceEvents.reason,
  correctsEventId: attendanceEvents.correctsEventId,
};

function eventsSource(where: SQL<unknown>) {
  return getDb()
    .select(eventSelect)
    .from(attendanceEvents)
    .innerJoin(employees, eq(attendanceEvents.employeeId, employees.id))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .leftJoin(admins, eq(admins.id, attendanceEvents.adminId))
    .where(where);
}

/** Raw events, newest first — used for the activity feeds. Corrections stay visible. */
export async function listAttendanceEvents(
  start: Date,
  end: Date,
  limit = 200,
): Promise<AttendanceEventRow[]> {
  return eventsSource(
    and(gte(attendanceEvents.occurredAt, start), lt(attendanceEvents.occurredAt, end))!,
  )
    .orderBy(desc(attendanceEvents.occurredAt))
    .limit(limit);
}

/** Every event behind one session, oldest first — how the day was actually recorded. */
export async function listSessionEvents(sessionId: string): Promise<AttendanceEventRow[]> {
  return eventsSource(eq(attendanceEvents.sessionId, sessionId)).orderBy(asc(attendanceEvents.occurredAt));
}

export async function listEmployeeEvents(
  employeeId: string,
  start: Date,
  end: Date,
  limit = 300,
): Promise<AttendanceEventRow[]> {
  return eventsSource(
    and(
      eq(attendanceEvents.employeeId, employeeId),
      gte(attendanceEvents.occurredAt, start),
      lt(attendanceEvents.occurredAt, end),
    )!,
  )
    .orderBy(desc(attendanceEvents.occurredAt))
    .limit(limit);
}

export type AttendanceTotals = {
  sessions: number;
  presentNow: number;
  checkIns: number;
  checkOuts: number;
  lateSessions: number;
  workedMinutes: number;
};

export function summariseSessions(
  sessions: AttendanceSession[],
  todayCalendarDay: string,
): AttendanceTotals {
  const present = sessions.filter(
    (session) => session.companyDay === todayCalendarDay && session.status === "open",
  );

  return {
    sessions: sessions.length,
    presentNow: present.length,
    checkIns: sessions.reduce((total, session) => total + session.checkInCount, 0),
    checkOuts: sessions.reduce((total, session) => total + session.checkOutCount, 0),
    lateSessions: sessions.filter((session) => session.late).length,
    workedMinutes: sessions.reduce((total, session) => total + (session.workedMinutes ?? 0), 0),
  };
}

export function sortSessionsMostRecent(sessions: AttendanceSession[]) {
  return [...sessions].sort((a, b) => {
    const dayOrder = b.companyDay.localeCompare(a.companyDay);
    if (dayOrder !== 0) return dayOrder;
    return a.employeeCode.localeCompare(b.employeeCode, "en", { numeric: true });
  });
}

export type DepartmentRollup = {
  name: string;
  employees: number;
  employeeDays: number;
  checkIns: number;
  checkOuts: number;
  lateSessions: number;
  workedMinutes: number;
};

/** Attendance grouped by the department each employee belonged to when the event was read. */
export function rollupByDepartment(sessions: AttendanceSession[]): DepartmentRollup[] {
  const groups = new Map<string, AttendanceSession[]>();
  for (const session of sessions) {
    const name = session.departmentName ?? UNTITLED_DEPARTMENT;
    const bucket = groups.get(name);
    if (bucket) bucket.push(session);
    else groups.set(name, [session]);
  }

  return [...groups.entries()]
    .map(([name, rows]) => ({
      name,
      employees: new Set(rows.map((row) => row.employeeId)).size,
      employeeDays: rows.length,
      checkIns: rows.reduce((total, row) => total + row.checkInCount, 0),
      checkOuts: rows.reduce((total, row) => total + row.checkOutCount, 0),
      lateSessions: rows.filter((row) => row.late).length,
      workedMinutes: rows.reduce((total, row) => total + (row.workedMinutes ?? 0), 0),
    }))
    .sort((a, b) => b.employeeDays - a.employeeDays || a.name.localeCompare(b.name));
}

export type EmployeeRollup = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  photoUrl: string | null;
  designation: string | null;
  departmentName: string | null;
  employeeDays: number;
  /** Recorded days that fall on a scheduled company working day. */
  presentDays: number;
  completedSessions: number;
  checkIns: number;
  checkOuts: number;
  lateSessions: number;
  /** Days that never got a check-out, including an open session carried into today. */
  missingCheckOuts: number;
  workedMinutes: number;
  averageWorkedMinutes: number;
};

/** Per-person totals across the selected window, busiest first. */
export function rollupByEmployee(sessions: AttendanceSession[]): EmployeeRollup[] {
  const groups = new Map<string, AttendanceSession[]>();
  for (const session of sessions) {
    const bucket = groups.get(session.employeeId);
    if (bucket) bucket.push(session);
    else groups.set(session.employeeId, [session]);
  }

  return [...groups.values()]
    .map((rows) => {
      const workedMinutes = rows.reduce((total, row) => total + (row.workedMinutes ?? 0), 0);
      const completed = rows.filter((row) => row.workedMinutes !== null);

      return {
        employeeId: rows[0]!.employeeId,
        employeeCode: rows[0]!.employeeCode,
        employeeName: rows[0]!.employeeName,
        photoUrl: rows[0]!.photoUrl,
        designation: rows[0]!.designation,
        departmentName: rows[0]!.departmentName,
        employeeDays: rows.length,
        presentDays: rows.filter((row) => row.workingDay).length,
        completedSessions: completed.length,
        checkIns: rows.reduce((total, row) => total + row.checkInCount, 0),
        checkOuts: rows.reduce((total, row) => total + row.checkOutCount, 0),
        lateSessions: rows.filter((row) => row.late).length,
        missingCheckOuts: rows.filter((row) => row.status === "missing_check_out").length,
        workedMinutes,
        averageWorkedMinutes:
          completed.length === 0
            ? 0
            : completed.reduce((total, row) => total + (row.workedMinutes ?? 0), 0) /
              completed.length,
      };
    })
    .sort(
      (a, b) =>
        b.workedMinutes - a.workedMinutes ||
        b.employeeDays - a.employeeDays ||
        a.employeeCode.localeCompare(b.employeeCode, "en", { numeric: true }),
    );
}


export type SessionFilter = "all" | SessionStatus | "late";

const SESSION_FILTERS: SessionFilter[] = [
  "all",
  "open",
  "complete",
  "missing_check_out",
  "late",
];

export function isSessionFilter(value: string): value is SessionFilter {
  return (SESSION_FILTERS as string[]).includes(value);
}

/** Status is derived from the settings row, so it is narrowed after aggregation. */
export function filterSessionsByStatus(
  sessions: AttendanceSession[],
  status: SessionFilter,
): AttendanceSession[] {
  if (status === "all") return sessions;
  if (status === "late") return sessions.filter((session) => session.late);
  return sessions.filter((session) => session.status === status);
}

export type DailyRollup = {
  companyDay: string;
  employees: number;
  checkIns: number;
  checkOuts: number;
  /** Still-open sessions on this day — only ever non-zero for the current company day. */
  presentNow: number;
  lateSessions: number;
  missingCheckOuts: number;
  workedMinutes: number;
  averageWorkedMinutes: number;
};

/** One row per company day — the shape the reports screen presents activity in. */
export function rollupByDay(sessions: AttendanceSession[]): DailyRollup[] {
  const days = new Map<string, AttendanceSession[]>();
  for (const session of sessions) {
    const bucket = days.get(session.companyDay);
    if (bucket) bucket.push(session);
    else days.set(session.companyDay, [session]);
  }

  return [...days.entries()]
    .map(([companyDay, rows]) => {
      const workedMinutes = rows.reduce((total, row) => total + (row.workedMinutes ?? 0), 0);
      const completed = rows.filter((row) => row.workedMinutes !== null).length;

      return {
        companyDay,
        employees: rows.length,
        checkIns: rows.reduce((total, row) => total + row.checkInCount, 0),
        checkOuts: rows.reduce((total, row) => total + row.checkOutCount, 0),
        presentNow: rows.filter((row) => row.status === "open").length,
        lateSessions: rows.filter((row) => row.late).length,
        missingCheckOuts: rows.filter((row) => row.status === "missing_check_out").length,
        workedMinutes,
        averageWorkedMinutes: completed === 0 ? 0 : workedMinutes / completed,
      };
    })
    .sort((a, b) => a.companyDay.localeCompare(b.companyDay));
}
