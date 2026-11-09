import "server-only";
import {
  filterSessionsByStatus,
  getSettings,
  departmentOptions,
  employeeOptions,
  listAttendanceSessions,
  rollupByDay,
  rollupByDepartment,
  rollupByEmployee,
  summariseSessions,
  type AttendanceSession,
  type AttendanceTotals,
  type DailyRollup,
  type DepartmentRollup,
  type EmployeeRollup,
  type SessionFilter,
} from "@/server/queries";
import type { Settings } from "@/server/queries/settings";
import { firstOfMonth, resolveRange } from "@/lib/date-range";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { companyDayOf, formatCalendarDate, formatDuration, rangeBounds, requestTime } from "@/lib/time";

export type ReportScope = {
  from?: string | null;
  to?: string | null;
  employeeId?: string;
  departmentId?: string;
  search?: string;
  status?: SessionFilter;
  /** Passed by the employee attendance export so a person with no records still headers correctly. */
  subject?: ReportSubject | null;
};

/** Enough of an employee record to header a report: name, code, role and department. */
export type ReportSubject = {
  employeeCode: string;
  fullName: string;
  designation: string | null;
  departmentName: string | null;
};

export type ReportRange = { from: string; to: string; days: number };

export type ReportDataset = {
  settings: Settings;
  now: Date;
  today: string;
  range: ReportRange;
  scope: ReportScope;
  /** Sessions inside the period, before the status filter narrows the view. */
  sessions: AttendanceSession[];
  /** What the screen — and therefore every file — is calculated from. */
  matching: AttendanceSession[];
  totals: AttendanceTotals;
  days: DailyRollup[];
  byDepartment: DepartmentRollup[];
  byEmployee: EmployeeRollup[];
  exceptions: AttendanceSession[];
  completed: AttendanceSession[];
  missingCheckOuts: AttendanceSession[];
  averageWorkedMinutes: number | null;
  busiestDay: DailyRollup | null;
  departments: { id: string; name: string }[];
  employees: { id: string; name: string; employeeCode: string }[];
  /** Set when the whole report is about one person, as on their attendance page. */
  subject: ReportSubject | null;
};

const STATUS_LABEL: Record<string, string> = {
  all: "All statuses",
  open: "Checked in",
  complete: "Complete day",
  missing_check_out: "Missing check-out",
  late: "Late arrival",
};

/** Every status a report can be narrowed to — the filter control and the export routes share it. */
export const REPORT_STATUSES = ["all", "open", "complete", "missing_check_out", "late"] as const;

export function reportStatusLabel(status: SessionFilter | undefined): string {
  return STATUS_LABEL[status ?? "all"] ?? "All statuses";
}

export function periodLabel(range: ReportRange): string {
  const cell = (day: string) =>
    formatCalendarDate(`${day}T12:00:00Z`, { day: "2-digit", month: "short", year: "numeric" });
  return `${cell(range.from)} – ${cell(range.to)}`;
}

function calendarCell(day: string): string {
  return formatCalendarDate(`${day}T12:00:00Z`, {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
}

/**
 * A late, unclosed, hand-written or corrected day — the records the administrator has to explain.
 * Export and screen share this rule so a downloaded file cannot disagree with what was on screen.
 */
export function isExceptionSession(session: AttendanceSession): boolean {
  return (
    session.late ||
    session.status !== "complete" ||
    session.source === "manual" ||
    session.correctedAt !== null
  );
}

/**
 * Everything a report is made of, assembled once from the same queries the pages run. The
 * default period is the month in progress, clamped to today like every other range control.
 */
export async function loadReportData(scope: ReportScope): Promise<ReportDataset> {
  const settings = await getSettings();
  const now = await requestTime();
  const today = companyDayOf(settings.timezone, now);

  const range = resolveRange({
    today,
    from: scope.from || firstOfMonth(today),
    to: scope.to,
  });

  const bounds = rangeBounds(settings.timezone, range.from, range.to);

  const [sessions, departments, employees] = await Promise.all([
    listAttendanceSessions(
      settings,
      bounds.start,
      bounds.end,
      {
        employeeId: scope.employeeId,
        departmentId: scope.departmentId,
        search: scope.search,
      },
      today,
      now,
    ),
    departmentOptions(),
    employeeOptions(),
  ]);

  const matching = filterSessionsByStatus(sessions, scope.status ?? "all");
  const completed = matching.filter((session) => session.workedMinutes !== null);
  const days = rollupByDay(matching);
  const byEmployee = rollupByEmployee(matching);

  const tracked = scope.employeeId
    ? byEmployee.find((row) => row.employeeId === scope.employeeId)
    : undefined;
  const subject: ReportSubject | null =
    scope.subject ??
    (tracked
      ? {
          employeeCode: tracked.employeeCode,
          fullName: tracked.employeeName,
          designation: tracked.designation,
          departmentName: tracked.departmentName,
        }
      : null);

  return {
    settings,
    now,
    today,
    range,
    scope,
    sessions,
    matching,
    totals: summariseSessions(matching, today),
    days,
    byDepartment: rollupByDepartment(matching),
    byEmployee,
    exceptions: matching.filter(isExceptionSession),
    completed,
    missingCheckOuts: matching.filter((session) => session.status === "missing_check_out"),
    averageWorkedMinutes:
      completed.length === 0
        ? null
        : completed.reduce((total, session) => total + (session.workedMinutes ?? 0), 0) /
          completed.length,
    busiestDay: pickBusiestDay(days),
    departments,
    employees,
    subject,
  };
}

function pickBusiestDay(days: DailyRollup[]): DailyRollup | null {
  let busiest: DailyRollup | null = null;
  for (const day of days) {
    if (!busiest || day.employees > busiest.employees) busiest = day;
  }
  return busiest;
}

/** Name behind a filter token, so a file says "IT & Media" rather than a uuid. */
export function scopeLabels(dataset: ReportDataset): { label: string; value: string }[] {
  const { scope, departments, employees, subject } = dataset;
  const lines: { label: string; value: string }[] = [
    { label: "Reporting period", value: periodLabel(dataset.range) },
    {
      label: "Days covered",
      value: `${dataset.range.days} day${dataset.range.days === 1 ? "" : "s"} up to ${calendarCell(dataset.today)}`,
    },
    { label: "Timezone", value: dataset.settings.timezone },
  ];

  if (scope.employeeId) {
    const named =
      subject?.fullName ??
      employees.find((employee) => employee.id === scope.employeeId)?.name ??
      scope.employeeId;
    lines.push({
      label: "Employee",
      value: subject ? `${named} · ${subject.employeeCode}` : named,
    });
  }

  if (scope.departmentId) {
    const named =
      scope.departmentId === "none"
        ? UNTITLED_DEPARTMENT
        : (departments.find((department) => department.id === scope.departmentId)?.name ??
          scope.departmentId);
    lines.push({ label: "Department", value: named });
  }

  if (scope.search) lines.push({ label: "Search", value: scope.search });

  lines.push({ label: "Status filter", value: reportStatusLabel(scope.status) });
  lines.push({
    label: "Records behind these figures",
    value: `${dataset.matching.length} employee day${dataset.matching.length === 1 ? "" : "s"}`,
  });

  return lines;
}

/** The seven figures the reports screen shows, as text a spreadsheet or page can print. */
export function summaryLines(dataset: ReportDataset): { label: string; value: string }[] {
  const { totals, days, byEmployee, completed, missingCheckOuts, averageWorkedMinutes, busiestDay } =
    dataset;

  return [
    {
      label: "Attendance records",
      value: `${totals.sessions} across ${days.length} day${days.length === 1 ? "" : "s"}`,
    },
    { label: "Employees present", value: String(byEmployee.length) },
    { label: "Completed sessions", value: String(completed.length) },
    { label: "Late arrivals", value: String(totals.lateSessions) },
    { label: "Missing check-outs", value: String(missingCheckOuts.length) },
    { label: "Recorded working time", value: formatDuration(totals.workedMinutes) },
    { label: "Average duration", value: formatDuration(averageWorkedMinutes) },
    {
      label: "Busiest day",
      value: busiestDay
        ? `${calendarCell(busiestDay.companyDay)} · ${busiestDay.employees}`
        : "No recorded activity",
    },
  ];
}
