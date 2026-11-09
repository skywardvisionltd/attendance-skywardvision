import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { attendanceSessions, departments, employees, employeePublicProfiles } from "@/db/schema";
import { firstOfMonth, shiftCalendarDate } from "@/lib/date-range";
import { type PublicPeriod } from "@/server/validation";
import { normaliseVisibility } from "@/server/profiles";
import { readableProfileGate } from "@/server/share-links";
import { resolveEmployeeSlug } from "@/server/slugs";

/**
 * What a visitor is allowed to read about one employee. Every slot is `null` unless the admin
 * approved that field, so a public surface has no private column to forget to hide. Free-text
 * profile sections are deliberately absent: this is an identity page, not a portfolio.
 */
export type PublicProfileView = {
  employeeId: string;
  displayName: string | null;
  employeeCode: string | null;
  photograph: string | null;
  designation: string | null;
  department: string | null;
  email: string | null;
  phone: string | null;
  /** The summary page exists only when this is true; the figures themselves are never stored here. */
  attendanceApproved: boolean;
  updatedAt: Date;
};

/** The joined columns a public surface reads, for the profile page and every directory card. */
export const publicProfileColumns = {
  profileId: employeePublicProfiles.id,
  employeeId: employees.id,
  fullName: employees.fullName,
  employeeCode: employees.employeeCode,
  designation: employees.designation,
  departmentName: departments.name,
  photoUrl: employees.photoUrl,
  email: employees.email,
  phone: employees.phone,
  visibility: employeePublicProfiles.visibility,
  updatedAt: employeePublicProfiles.updatedAt,
};

export type PublicProfileSource = {
  profileId: string;
  employeeId: string;
  fullName: string;
  employeeCode: string;
  designation: string | null;
  departmentName: string | null;
  photoUrl: string | null;
  email: string | null;
  phone: string | null;
  visibility: unknown;
  updatedAt: Date;
};

export function toPublicProfileView(source: PublicProfileSource): PublicProfileView {
  const visibility = normaliseVisibility(source.visibility);

  return {
    employeeId: source.employeeId,
    displayName: visibility.displayName ? source.fullName : null,
    employeeCode: visibility.employeeCode ? source.employeeCode : null,
    photograph: visibility.photograph ? source.photoUrl?.trim() || null : null,
    designation: visibility.designation ? source.designation : null,
    department: visibility.department ? source.departmentName : null,
    email: visibility.email ? source.email?.trim() || null : null,
    phone: visibility.phone ? source.phone?.trim() || null : null,
    attendanceApproved: visibility.attendance,
    updatedAt: source.updatedAt,
  };
}

/**
 * The answers a readable address can give. `locked` carries only the gate reference — which token
 * row the typed password will be checked against — and no part of the person at all.
 */
export type PublicProfileBySlug =
  | { kind: "ok"; profile: PublicProfileView; slug: string }
  | { kind: "locked"; reference: string }
  | { kind: "moved"; toSlug: string }
  | { kind: "unavailable" };

/**
 * The published page behind `/employee/<slug>`. A retired slug answers with the person's current
 * address so an old shared URL keeps working. Where the profile carries a gate password nothing of
 * the person is projected at all: the reader gets the same dialog the private link shows, answered
 * by the same password and the same unlock cookie, so the readable path is a second entrance to one
 * gate rather than a way around it.
 */
export async function readPublicProfileBySlug(slug: string): Promise<PublicProfileBySlug> {
  const resolution = await resolveEmployeeSlug(slug);
  if (!resolution) return { kind: "unavailable" };

  if (resolution.retired && resolution.activeSlug && resolution.activeSlug !== slug) {
    return { kind: "moved", toSlug: resolution.activeSlug };
  }

  const [row] = await getDb()
    .select({
      ...publicProfileColumns,
      passwordHash: employeePublicProfiles.passwordHash,
      tokenId: employeePublicProfiles.activeTokenId,
    })
    .from(employeePublicProfiles)
    .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .where(
      and(
        eq(employeePublicProfiles.employeeId, resolution.employeeId),
        eq(employeePublicProfiles.status, "published"),
        eq(employees.status, "active"),
      ),
    )
    .limit(1);

  if (!row) return { kind: "unavailable" };

  const gate = await readableProfileGate(row.tokenId, row.passwordHash);

  if (gate.kind === "locked") return { kind: "locked", reference: gate.reference };
  if (gate.kind === "unavailable") return { kind: "unavailable" };

  return { kind: "ok", profile: toPublicProfileView(row), slug };
}

/** The published page behind one profile row. `null` when its employee has since been deleted. */
export async function readPublicProfile(profileId: string): Promise<PublicProfileView | null> {
  const [row] = await getDb()
    .select(publicProfileColumns)
    .from(employeePublicProfiles)
    .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .where(eq(employeePublicProfiles.id, profileId))
    .limit(1);

  return row ? toPublicProfileView(row) : null;
}

export type AttendanceSummary = {
  period: PublicPeriod;
  /** Company-local days the window covers, so the page can caption the figures honestly. */
  fromDay: string;
  toDay: string;
  presentDays: number;
  lateDays: number;
  completedDays: number;
  /** Days inside the window still waiting for a check-out. */
  openDays: number;
  /** Days with a recorded check-out — the denominator for the average, so it is never a quiet guess. */
  measuredDays: number;
  workedMinutes: number;
  averageWorkedMinutes: number;
};

/**
 * Inclusive company-local day range for the visitor's period choice. `all` starts at the employee's
 * first recorded day, so a caption never claims a window that predates the record.
 */
export async function summaryWindow(
  employeeId: string,
  period: PublicPeriod,
  today: string,
): Promise<{ fromDay: string; toDay: string }> {
  if (period === "month") return { fromDay: firstOfMonth(today), toDay: today };
  if (period === "quarter") return { fromDay: shiftCalendarDate(today, -89), toDay: today };
  if (period === "year") return { fromDay: shiftCalendarDate(today, -364), toDay: today };

  const [first] = await getDb()
    .select({ workDate: attendanceSessions.workDate })
    .from(attendanceSessions)
    .where(eq(attendanceSessions.employeeId, employeeId))
    .orderBy(asc(attendanceSessions.workDate))
    .limit(1);

  return { fromDay: first?.workDate ?? today, toDay: today };
}

/**
 * Aggregate attendance for a public summary. Deliberately a count and a sum over the sessions table
 * with no timestamp in the projection: a visitor sees how much was worked, never when or on which
 * day. Hours only ever come from `duration_seconds`, so an unfinished day contributes a day count
 * and no time.
 */
export async function readAttendanceSummary(
  employeeId: string,
  period: PublicPeriod,
  today: string,
): Promise<AttendanceSummary> {
  const { fromDay, toDay } = await summaryWindow(employeeId, period, today);

  const [row] = await getDb()
    .select({
      presentDays: sql<number>`count(*)::int`.as("present_days"),
      lateDays: sql<number>`count(*) filter (where ${attendanceSessions.late})::int`.as("late_days"),
      completedDays: sql<number>`count(*) filter (where ${attendanceSessions.status} = 'complete')::int`.as(
        "completed_days",
      ),
      openDays: sql<number>`count(*) filter (where ${attendanceSessions.status} = 'open')::int`.as(
        "open_days",
      ),
      measuredDays: sql<number>`count(*) filter (where ${attendanceSessions.durationSeconds} is not null)::int`.as(
        "measured_days",
      ),
      workedSeconds: sql<number>`coalesce(sum(${attendanceSessions.durationSeconds}), 0)::bigint`.as(
        "worked_seconds",
      ),
    })
    .from(attendanceSessions)
    .where(
      and(
        eq(attendanceSessions.employeeId, employeeId),
        sql`${attendanceSessions.workDate} >= ${fromDay}`,
        sql`${attendanceSessions.workDate} <= ${toDay}`,
      ),
    );

  const measuredDays = row?.measuredDays ?? 0;
  const workedMinutes = Number(row?.workedSeconds ?? 0) / 60;

  return {
    period,
    fromDay,
    toDay,
    presentDays: row?.presentDays ?? 0,
    lateDays: row?.lateDays ?? 0,
    completedDays: row?.completedDays ?? 0,
    openDays: row?.openDays ?? 0,
    measuredDays,
    workedMinutes,
    averageWorkedMinutes: measuredDays === 0 ? 0 : workedMinutes / measuredDays,
  };
}
