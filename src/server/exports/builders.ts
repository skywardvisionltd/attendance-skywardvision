import "server-only";
import { formatCalendarDate, formatDay, formatDuration, formatInstant, companyDayOf, requestTime } from "@/lib/time";
import { getQrCredentialView } from "@/server/qr";
import { getSettings, type Settings } from "@/server/queries";
import { getEmployee, type EmployeeRecord } from "@/server/queries";
import { peekProfileAdminView, type ProfileAdminView } from "@/server/profiles";
import {
  readAttendanceSummary,
  type AttendanceSummary,
  type PublicProfileView,
} from "@/server/public-profile";
import { qrPng } from "@/lib/qr-art";
import { PUBLIC_PERIODS, type PublicPeriod } from "@/server/validation";
import { readPhotograph } from "@/server/exports/photo";
import type { CardDocument } from "@/server/exports/card";
import type { ProfileDocument, ProfileField } from "@/server/exports/profile-document";

const BLANK = "—";

/**
 * Everything a printed artefact needs, gathered from the live record when the request arrives. The
 * builders are the only place export documents get their data, so a route cannot skip a permission
 * check and the renderer cannot invent a figure.
 */

export async function buildCardDocument(employeeId: string): Promise<CardDocument | null> {
  const employee = await getEmployee(employeeId);
  if (!employee) return null;

  const [settings, credential, profile] = await Promise.all([
    getSettings(),
    getQrCredentialView(employee.id),
    peekProfileAdminView(employee.id),
  ]);

  // A card carries a profile code only when the admin switched it on and a live address exists.
  const shareUrl =
    profile?.cardProfileQr && profile.status === "published" && profile.link.state === "live"
      ? profile.link.url
      : null;

  const [attendanceQr, profileQr, photograph] = await Promise.all([
    credential.payload ? qrPng(credential.payload, 520) : Promise.resolve(null),
    shareUrl ? qrPng(shareUrl, 520) : Promise.resolve(null),
    readPhotograph(employee.photoUrl),
  ]);

  return {
    company: settings.companyName,
    employeeName: employee.fullName,
    employeeCode: employee.employeeCode,
    designation: employee.designation,
    department: employee.departmentName,
    hireDate: formatCalendarDate(employee.hireDate),
    status: employee.status,
    issuedOn: credential.issuedAt ? formatDay(credential.issuedAt, settings.timezone) : null,
    photograph,
    attendanceQr: attendanceQr ? Buffer.from(attendanceQr) : null,
    profileQr: profileQr ? Buffer.from(profileQr) : null,
  };
}

/** The four figures the summary page shows — the same projection, on paper. */
function summaryFigures(summary: AttendanceSummary): ProfileField[] {
  return [
    { label: "Days present", value: String(summary.presentDays) },
    { label: "Late arrivals", value: String(summary.lateDays) },
    { label: "Hours worked", value: formatDuration(summary.workedMinutes) },
    { label: "Average day", value: formatDuration(summary.averageWorkedMinutes) },
  ];
}

function summaryCaption(period: PublicPeriod, summary: AttendanceSummary): string {
  return period === "all"
    ? "Everything recorded for this employee"
    : `${PUBLIC_PERIODS[period]} · ${formatCalendarDate(summary.fromDay)} to ${formatCalendarDate(summary.toDay)}`;
}

/** The whole record on paper: contact details, approved text, and the attendance totals. */
export async function buildProfileDocument(employeeId: string): Promise<ProfileDocument | null> {
  const employee = await getEmployee(employeeId);
  if (!employee) return null;

  const [settings, profile, now] = await Promise.all([
    getSettings(),
    peekProfileAdminView(employeeId),
    requestTime(),
  ]);

  const summary = await readAttendanceSummary(
    employee.id,
    "all",
    companyDayOf(settings.timezone, now),
  );

  return {
    ...documentShell(
      settings,
      "internal",
      `${settings.companyName} internal record — attendance figures count whole days and never show clock-in or clock-out times.`,
    ),
    title: "Employee profile",
    subtitle: employee.fullName,
    name: employee.fullName,
    photograph: await readPhotograph(employee.photoUrl),
    generatedOn: formatInstant(now, settings.timezone),
    fields: internalFields(employee, profile, settings),
    biography: profile?.biography ?? null,
    skills: profile?.skills ?? [],
    links: profile?.links ?? [],
    summary: { caption: summaryCaption("all", summary), figures: summaryFigures(summary) },
  };
}

function internalFields(
  employee: EmployeeRecord,
  profile: ProfileAdminView | null,
  settings: Settings,
): ProfileField[] {
  return [
    { label: "Employee code", value: employee.employeeCode },
    { label: "Designation", value: employee.designation ?? BLANK },
    { label: "Department", value: employee.departmentName ?? BLANK },
    { label: "Status", value: employee.status === "active" ? "Active" : "Inactive" },
    { label: "Email", value: employee.email ?? BLANK },
    { label: "Phone", value: employee.phone ?? BLANK },
    { label: "Joined", value: formatCalendarDate(employee.hireDate) },
    { label: "Record updated", value: formatDay(employee.updatedAt, settings.timezone) },
    {
      label: "Public profile",
      value: profile ? `${profile.status} · ${profile.directoryListing ? "listed" : "not listed"}` : "not started",
    },
  ];
}

/**
 * The approved view of one person, as a visitor sees it. Every slot comes from `PublicProfileView`,
 * which is already `null` for anything held back, so there is no private column left to hide.
 */
export async function buildPublicProfileDocument(
  profile: PublicProfileView,
): Promise<ProfileDocument | null> {
  const [settings, now] = await Promise.all([getSettings(), requestTime()]);

  return {
    ...documentShell(settings, "public"),
    title: "Shared employee profile",
    subtitle: profile.displayName ?? "Details as approved",
    name: profile.displayName ?? "Name not shared",
    photograph: await readPhotograph(profile.photograph),
    generatedOn: formatInstant(now, settings.timezone),
    fields: [
      { label: "Designation", value: profile.designation ?? BLANK },
      { label: "Department", value: profile.department ?? BLANK },
    ].filter((field) => field.value !== BLANK),
    biography: profile.biography,
    skills: profile.skills,
    links: profile.links,
    summary: null,
  };
}

/** The public attendance summary on paper, for the same period the visitor is looking at. */
export async function buildPublicSummaryDocument(
  profile: PublicProfileView,
  period: PublicPeriod,
): Promise<ProfileDocument | null> {
  const [settings, now] = await Promise.all([getSettings(), requestTime()]);
  const summary = await readAttendanceSummary(
    profile.employeeId,
    period,
    companyDayOf(settings.timezone, now),
  );

  return {
    ...documentShell(
      settings,
      "public",
      `${settings.companyName} attendance summary — days and hours only, never clock-in or clock-out times.`,
    ),
    title: "Attendance summary",
    subtitle: profile.displayName ?? "Employee",
    name: profile.displayName ?? "Name not shared",
    photograph: await readPhotograph(profile.photograph),
    generatedOn: formatInstant(now, settings.timezone),
    fields: [],
    biography: null,
    skills: [],
    links: [],
    summary: { caption: summaryCaption(period, summary), figures: summaryFigures(summary) },
  };
}

function documentShell(
  settings: Settings,
  scope: ProfileDocument["scope"],
  note?: string,
): Pick<ProfileDocument, "company" | "timezone" | "scope" | "note"> {
  return {
    company: settings.companyName,
    timezone: settings.timezone,
    scope,
    note:
      note ??
      (scope === "internal"
        ? `${settings.companyName} internal record — contact details included, never for distribution.`
        : `${settings.companyName} profile, shared with the administrator's approval.`),
  };
}
