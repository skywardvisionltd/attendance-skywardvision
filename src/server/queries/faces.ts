import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  isNull,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { executeRows, getDb } from "@/db/client";
import {
  admins,
  attendanceSessions,
  departments,
  employeeFaceProfiles,
  employees,
} from "@/db/schema";
import { containsPattern } from "@/lib/like";
import { isUuid } from "@/lib/search-params";

/**
 * Reads for the Faces screen. The row an administrator sees is one per *employee*, not one per
 * registration: a person with no template is a normal, expected line in this table, so the profile
 * is joined on from the left and its absence becomes `not_registered` here rather than a missing
 * row. Nothing in this file selects the template columns at all — the sealed bytes stay where the
 * matcher can reach them and nowhere else.
 */

export type FaceRegistrationStatus =
  | "registered"
  | "pending"
  | "failed"
  | "disabled"
  | "not_registered";

export type FaceRegistrationRecord = {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  designation: string | null;
  departmentName: string | null;
  departmentId: string | null;
  photoUrl: string | null;
  employeeStatus: "active" | "inactive";
  profileId: string | null;
  status: FaceRegistrationStatus;
  /** Null for a person who has never been through the enrollment flow at all. */
  sampleCount: number | null;
  modelId: string | null;
  modelVersion: string | null;
  embeddingDim: number | null;
  consentConfirmedAt: Date | null;
  enrolledByAdminName: string | null;
  registeredAt: Date | null;
  disabledAt: Date | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

const columns = {
  employeeId: employees.id,
  employeeCode: employees.employeeCode,
  fullName: employees.fullName,
  designation: employees.designation,
  departmentName: departments.name,
  departmentId: employees.departmentId,
  photoUrl: employees.photoUrl,
  employeeStatus: employees.status,
  profileId: employeeFaceProfiles.id,
  // Derived in Postgres: a person with no profile row reads as `not_registered` here rather than
  // leaving every screen to re-invent the same null check. The cast to text is what lets one CASE
  // return both an enum label and the absent case.
  status:
    sql<FaceRegistrationStatus>`(case when ${employeeFaceProfiles.id} is null then 'not_registered' else ${employeeFaceProfiles.status}::text end)`,
  sampleCount: employeeFaceProfiles.sampleCount,
  modelId: employeeFaceProfiles.modelId,
  modelVersion: employeeFaceProfiles.modelVersion,
  embeddingDim: employeeFaceProfiles.embeddingDim,
  consentConfirmedAt: employeeFaceProfiles.consentConfirmedAt,
  enrolledByAdminName: admins.fullName,
  registeredAt: employeeFaceProfiles.registeredAt,
  disabledAt: employeeFaceProfiles.disabledAt,
  createdAt: employeeFaceProfiles.createdAt,
  updatedAt: employeeFaceProfiles.updatedAt,
};

function source() {
  return getDb()
    .select(columns)
    .from(employees)
    .leftJoin(
      employeeFaceProfiles,
      eq(employeeFaceProfiles.employeeId, employees.id),
    )
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .leftJoin(
      admins,
      eq(admins.id, employeeFaceProfiles.enrolledByAdminId),
    );
}

export type FaceRegistrationQuery = {
  search?: string;
  /** `"all"`, `"none"`, or a department uuid. */
  department?: string;
  status?: "all" | FaceRegistrationStatus;
  employeeStatus?: "all" | "active" | "inactive";
  sort?: "name" | "code" | "department" | "registered";
  direction?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type FaceRegistrationListResult = {
  rows: FaceRegistrationRecord[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

function conditionsFor(query: FaceRegistrationQuery): SQLWrapper[] {
  const conditions: SQLWrapper[] = [];

  const search = query.search?.trim();
  if (search) {
    const pattern = containsPattern(search);
    conditions.push(
      or(
        ilike(employees.fullName, pattern),
        ilike(employees.employeeCode, pattern),
        ilike(employees.designation, pattern),
        ilike(departments.name, pattern),
      )!,
    );
  }

  if (query.department && query.department !== "all") {
    // A non-uuid filter value would make Postgres throw; an unrecognisable department is no filter.
    if (query.department === "none") {
      conditions.push(isNull(employees.departmentId));
    } else if (isUuid(query.department)) {
      conditions.push(eq(employees.departmentId, query.department));
    }
  }

  if (query.employeeStatus && query.employeeStatus !== "all") {
    conditions.push(eq(employees.status, query.employeeStatus));
  }

  // The status filter has to speak the same language the table displays, which includes the one
  // state that is defined by a row being absent.
  if (query.status && query.status !== "all") {
    switch (query.status) {
      case "not_registered":
        conditions.push(isNull(employeeFaceProfiles.id));
        break;
      case "disabled":
        conditions.push(eq(employeeFaceProfiles.status, "disabled"));
        break;
      default:
        conditions.push(
          and(
            eq(employeeFaceProfiles.status, query.status),
            isNull(employeeFaceProfiles.disabledAt),
          )!,
        );
    }
  }

  return conditions;
}

const sortColumns: Record<NonNullable<FaceRegistrationQuery["sort"]>, SQLWrapper> = {
  name: employees.fullName,
  code: employees.employeeCode,
  department: departments.name,
  registered: employeeFaceProfiles.registeredAt,
};

/** Search, filter, sort and paging all run in Postgres, so the counts match what is displayed. */
export async function queryFaceRegistrations(
  query: FaceRegistrationQuery,
): Promise<FaceRegistrationListResult> {
  const pageSize = Math.max(1, query.pageSize ?? 10);
  const where = conditionsFor(query);
  const filter = where.length > 0 ? and(...where) : undefined;

  const sort = sortColumns[query.sort ?? "name"];
  const order = query.direction === "desc" ? desc(sort) : asc(sort);
  // Registration date is null for most of this table, so it needs a stable fallback either way.
  const tieBreak = asc(employees.employeeCode);

  const matched = await getDb()
    .select({ value: count() })
    .from(employees)
    .leftJoin(
      employeeFaceProfiles,
      eq(employeeFaceProfiles.employeeId, employees.id),
    )
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .where(filter);

  const total = Number(matched[0]?.value ?? 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page ?? 1), pageCount);

  const rows = await source()
    .where(filter)
    .orderBy(order, tieBreak)
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { rows, total, page, pageSize, pageCount };
}

export type FaceRegistrationStats = {
  /** Templates on file for someone who is still an active employee. */
  registeredFaces: number;
  /** Active employees with nothing to match against — the queue this page exists to clear. */
  unenrolledEmployees: number;
  /** Attempts that stopped before a template was written. */
  awaitingAttention: number;
  /** Registrations switched off without deleting the person or their template. */
  disabledRegistrations: number;
};

/**
 * The four summary figures, counted in one statement so the cards cannot disagree with each other
 * the way four round-trips over HTTP could. Every number counts rows that exist right now; a card
 * that would be fed by a seeded total has no query behind it and is therefore not on the page.
 */
export async function faceRegistrationStats(): Promise<FaceRegistrationStats> {
  const [row] = await executeRows<{
    registered_faces: number;
    unenrolled_employees: number;
    awaiting_attention: number;
    disabled_registrations: number;
  }>(sql`SELECT
      (SELECT count(*)::int
         FROM employee_face_profiles p
         JOIN employees e ON e.id = p.employee_id
        WHERE p.status = 'registered' AND e.status = 'active')          AS registered_faces,
      (SELECT count(*)::int
         FROM employees e
        WHERE e.status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM employee_face_profiles p
             WHERE p.employee_id = e.id AND p.status = 'registered'))   AS unenrolled_employees,
      (SELECT count(*)::int
         FROM employee_face_profiles
        WHERE status IN ('pending', 'failed'))                          AS awaiting_attention,
      (SELECT count(*)::int
         FROM employee_face_profiles
        WHERE status = 'disabled')                                      AS disabled_registrations`);

  return {
    registeredFaces: Number(row?.registered_faces ?? 0),
    unenrolledEmployees: Number(row?.unenrolled_employees ?? 0),
    awaitingAttention: Number(row?.awaiting_attention ?? 0),
    disabledRegistrations: Number(row?.disabled_registrations ?? 0),
  };
}

export async function getFaceRegistrationForEmployee(
  employeeId: string,
): Promise<FaceRegistrationRecord | undefined> {
  const rows = await source().where(eq(employees.id, employeeId)).limit(1);
  return rows[0];
}

export type FaceAttendanceEntry = {
  sessionId: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  photoUrl: string | null;
  departmentName: string | null;
  checkInAt: Date;
  checkOutAt: Date | null;
  status: "open" | "complete";
};

/**
 * The scanner's activity feed: face-sourced sessions only. Reading them from `attendance_sessions`
 * rather than a parallel face log is what makes an entry here the same fact the attendance sheet
 * reports — one record, seen twice, never two records.
 */
export async function recentFaceAttendance(limit = 8): Promise<FaceAttendanceEntry[]> {
  return getDb()
    .select({
      sessionId: attendanceSessions.id,
      employeeId: employees.id,
      employeeName: employees.fullName,
      employeeCode: employees.employeeCode,
      photoUrl: employees.photoUrl,
      departmentName: departments.name,
      checkInAt: attendanceSessions.checkInAt,
      checkOutAt: attendanceSessions.checkOutAt,
      status: attendanceSessions.status,
    })
    .from(attendanceSessions)
    .innerJoin(employees, eq(employees.id, attendanceSessions.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .where(eq(attendanceSessions.source, "face"))
    .orderBy(desc(attendanceSessions.checkInAt))
    .limit(limit);
}
