import "server-only";
import {
  scopeLabels,
  summaryLines,
  type ReportDataset,
} from "@/server/reports/dataset";
import { formatClock, formatDuration } from "@/lib/time";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { attendanceSourceLabel } from "@/lib/attendance-source";
import { SESSION_STATUS_LABEL } from "@/server/queries/attendance";

export type ExportColumn = {
  header: string;
  /** Excel character units. The PDF scales the same number to the printable width. */
  width: number;
  numeric?: boolean;
  /** Right-aligned text column, used for durations written as h + m. */
  align?: "right";
};

export type ExportTable = {
  name: string;
  description: string;
  columns: ExportColumn[];
  rows: (string | number | null)[][];
};

export type ExportReport = {
  filename: string;
  title: string;
  subtitle: string;
  company: string;
  generatedAt: Date;
  timezone: string;
  meta: { label: string; value: string }[];
  summary: { label: string; value: string }[];
  tables: ExportTable[];
  /** A CSV holds one table, so each report names the rows an admin can pivot on afterwards. */
  csvTable: ExportTable;
};

/** Hours to two decimals: a number a spreadsheet can total, not a sentence. */
function hours(minutes: number | null | undefined): number {
  return Math.round(((minutes ?? 0) / 60) * 100) / 100;
}

function stamp(from: string, to: string): string {
  return `${from}_to_${to}`;
}

function meta(dataset: ReportDataset, subtitle: string): Pick<ExportReport, "subtitle" | "meta"> {
  const subject = dataset.subject;

  return {
    subtitle,
    meta: [
      { label: "Company", value: dataset.settings.companyName },
      ...(subject
        ? [
            { label: "Employee", value: `${subject.fullName} · ${subject.employeeCode}` },
            { label: "Designation", value: subject.designation ?? "Not recorded" },
            { label: "Department", value: subject.departmentName ?? UNTITLED_DEPARTMENT },
          ]
        : []),
      ...scopeLabels(dataset).filter((line) => !(subject && line.label === "Employee")),
      {
        label: "Generated",
        value: `${dataset.now.toISOString().slice(0, 16).replace("T", " ")} UTC · shown in ${dataset.settings.timezone}`,
      },
    ],
  };
}

function dailyTable(dataset: ReportDataset): ExportTable {
  return {
    name: "Daily Attendance",
    description: "One row per company day with recorded activity inside the selected period.",
    columns: [
      { header: "Date", width: 13 },
      { header: "Employees", width: 11, numeric: true },
      { header: "Checked in", width: 11, numeric: true },
      { header: "Checked out", width: 12, numeric: true },
      { header: "Present now", width: 12, numeric: true },
      { header: "Late", width: 8, numeric: true },
      { header: "Missing check-outs", width: 18, numeric: true },
      { header: "Total hours", width: 12, numeric: true },
      { header: "Average hours", width: 14, numeric: true },
    ],
    rows: dataset.days.map((day) => [
      day.companyDay,
      day.employees,
      day.checkIns,
      day.checkOuts,
      day.presentNow,
      day.lateSessions,
      day.missingCheckOuts,
      hours(day.workedMinutes),
      day.averageWorkedMinutes === 0 ? 0 : hours(Math.round(day.averageWorkedMinutes)),
    ]),
  };
}

function employeeTable(dataset: ReportDataset): ExportTable {
  return {
    name: "Employee Summary",
    description: "Per-employee totals for the period, ranked by recorded working time.",
    columns: [
      { header: "Employee code", width: 15 },
      { header: "Name", width: 24 },
      { header: "Designation", width: 20 },
      { header: "Department", width: 20 },
      { header: "Recorded days", width: 14, numeric: true },
      { header: "Present days", width: 13, numeric: true },
      { header: "Completed sessions", width: 18, numeric: true },
      { header: "Late arrivals", width: 13, numeric: true },
      { header: "Missing check-outs", width: 18, numeric: true },
      { header: "Total hours", width: 12, numeric: true },
      { header: "Average hours", width: 14, numeric: true },
    ],
    rows: dataset.byEmployee.map((row) => [
      row.employeeCode,
      row.employeeName,
      row.designation,
      row.departmentName ?? UNTITLED_DEPARTMENT,
      row.employeeDays,
      row.presentDays,
      row.completedSessions,
      row.lateSessions,
      row.missingCheckOuts,
      hours(row.workedMinutes),
      row.completedSessions === 0 ? "" : hours(Math.round(row.averageWorkedMinutes)),
    ]),
  };
}

function departmentTable(dataset: ReportDataset): ExportTable {
  return {
    name: "Department Summary",
    description: "Departments that have recorded activity in the period, ranked by employee days.",
    columns: [
      { header: "Department", width: 26 },
      { header: "Employees", width: 11, numeric: true },
      { header: "Recorded days", width: 14, numeric: true },
      { header: "Checked in", width: 11, numeric: true },
      { header: "Checked out", width: 12, numeric: true },
      { header: "Late arrivals", width: 13, numeric: true },
      { header: "Total hours", width: 12, numeric: true },
    ],
    rows: dataset.byDepartment.map((row) => [
      row.name,
      row.employees,
      row.employeeDays,
      row.checkIns,
      row.checkOuts,
      row.lateSessions,
      hours(row.workedMinutes),
    ]),
  };
}

/** The recorded check-in/check-out pairs themselves, newest day first. */
export function recordsTable(dataset: ReportDataset, sessions = dataset.matching): ExportTable {
  const ordered = [...sessions].sort((a, b) =>
    b.companyDay.localeCompare(a.companyDay) || a.employeeCode.localeCompare(b.employeeCode, "en", { numeric: true }),
  );

  return {
    name: "Attendance Records",
    description:
      "Every stored attendance session inside the period. Unrecorded days are absent, never invented.",
    columns: [
      { header: "Date", width: 13 },
      ...(dataset.subject ? [] : [{ header: "Employee code", width: 15 }, { header: "Name", width: 24 }]),
      { header: "Check in", width: 11 },
      { header: "Check out", width: 11 },
      { header: "Working duration", width: 17, align: "right" as const },
      { header: "Hours", width: 10, numeric: true },
      { header: "Status", width: 18 },
      { header: "Late", width: 8 },
      { header: "Source", width: 15 },
      { header: "Corrected", width: 20 },
      { header: "Working day", width: 12 },
    ],
    rows: ordered.map((session) => [
      session.companyDay,
      ...(dataset.subject ? [] : [session.employeeCode, session.employeeName]),
      formatClock(session.checkInAt, dataset.settings.timezone),
      session.checkOutAt ? formatClock(session.checkOutAt, dataset.settings.timezone) : "",
      formatDuration(session.workedMinutes ?? session.openElapsedMinutes),
      session.workedMinutes === null ? "" : hours(session.workedMinutes),
      SESSION_STATUS_LABEL[session.status],
      session.late ? "Yes" : "No",
      attendanceSourceLabel(session.source),
      session.correctedAt
        ? `${session.correctedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`
        : "",
      session.workingDay ? "Yes" : "Rest day",
    ]),
  };
}

/** Company-wide report: the figures on screen plus the three breakdown tables. */
export function buildCompanyReport(dataset: ReportDataset): ExportReport {
  const tables = [
    dailyTable(dataset),
    employeeTable(dataset),
    departmentTable(dataset),
    recordsTable(dataset),
  ];

  return {
    filename: `skyward-attendance-report_${stamp(dataset.range.from, dataset.range.to)}`,
    title: "Attendance Report",
    ...meta(dataset, "Company-wide attendance report"),
    company: dataset.settings.companyName,
    generatedAt: dataset.now,
    timezone: dataset.settings.timezone,
    summary: summaryLines(dataset),
    tables,
    csvTable: tables[tables.length - 1]!,
  };
}

/** One employee's report: their own records only, plus the per-day rollup for the same window. */
export function buildEmployeeReport(dataset: ReportDataset): ExportReport {
  const subject = dataset.subject;
  const title = subject ? `${subject.fullName} (${subject.employeeCode})` : "Employee";
  const tables = [recordsTable(dataset), dailyTable(dataset)];

  return {
    filename: `attendance-${subject?.employeeCode ?? "employee"}_${stamp(dataset.range.from, dataset.range.to)}`,
    title: "Employee Attendance Report",
    ...meta(dataset, `Attendance report for ${title}`),
    company: dataset.settings.companyName,
    generatedAt: dataset.now,
    timezone: dataset.settings.timezone,
    summary: summaryLines(dataset),
    tables,
    csvTable: tables[0]!,
  };
}
