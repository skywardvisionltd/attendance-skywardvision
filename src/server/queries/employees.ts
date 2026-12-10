import "server-only";
import { and, asc, desc, eq, ilike, isNull, or, sql, type SQLWrapper } from "drizzle-orm";
import { getDb } from "@/db/client";
import { departments, employees } from "@/db/schema";
import { containsPattern } from "@/lib/like";
import { isUuid } from "@/lib/search-params";

const columns = {
  id: employees.id,
  employeeCode: employees.employeeCode,
  fullName: employees.fullName,
  designation: employees.designation,
  email: employees.email,
  phone: employees.phone,
  photoUrl: employees.photoUrl,
  hireDate: employees.hireDate,
  status: employees.status,
  departmentId: employees.departmentId,
  departmentName: departments.name,
  createdAt: employees.createdAt,
  updatedAt: employees.updatedAt,
};

export type EmployeeRecord = {
  id: string;
  employeeCode: string;
  fullName: string;
  designation: string | null;
  email: string | null;
  phone: string | null;
  photoUrl: string | null;
  hireDate: string | null;
  status: "active" | "inactive";
  departmentId: string | null;
  departmentName: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function source() {
  return getDb()
    .select(columns)
    .from(employees)
    .leftJoin(departments, eq(departments.id, employees.departmentId));
}

export async function listEmployees(): Promise<EmployeeRecord[]> {
  return source().orderBy(asc(employees.employeeCode));
}

export async function getEmployee(id: string): Promise<EmployeeRecord | undefined> {
  const rows = await source().where(eq(employees.id, id)).limit(1);
  return rows[0];
}

export async function listRecentlyAddedEmployees(limit = 5): Promise<EmployeeRecord[]> {
  return source().orderBy(desc(employees.createdAt)).limit(limit);
}

export async function countEmployees(): Promise<number> {
  // `::int` because Postgres `count()` is int8, which the HTTP driver hands back as a string.
  const [row] = await getDb().select({ value: sql<number>`count(*)::int` }).from(employees);
  return row?.value ?? 0;
}

export type EmployeeOption = { id: string; name: string; employeeCode: string };

/** Every roster entry, including inactive ones, for the filter pickers. */
export async function employeeOptions(): Promise<EmployeeOption[]> {
  return getDb()
    .select({ id: employees.id, name: employees.fullName, employeeCode: employees.employeeCode })
    .from(employees)
    .orderBy(asc(employees.fullName), asc(employees.employeeCode));
}

export type EmployeeSortField =
  | "name"
  | "department"
  | "designation"
  | "hireDate"
  | "status";

export type SortDirection = "asc" | "desc";

export type EmployeeQuery = {
  search?: string;
  status?: "all" | "active" | "inactive";
  /** `"all"`, `"none"`, or a department uuid. */
  department?: string;
  sort?: EmployeeSortField;
  direction?: SortDirection;
  page?: number;
  pageSize?: number;
};

export type EmployeeListResult = {
  rows: EmployeeRecord[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

const sortColumns: Record<EmployeeSortField, SQLWrapper> = {
  name: employees.fullName,
  department: departments.name,
  designation: employees.designation,
  hireDate: employees.hireDate,
  status: employees.status,
};

function conditionsFor(query: EmployeeQuery): SQLWrapper[] {
  const conditions: SQLWrapper[] = [];

  const search = query.search?.trim();
  if (search) {
    const pattern = containsPattern(search);
    conditions.push(
      or(
        ilike(employees.fullName, pattern),
        ilike(employees.employeeCode, pattern),
        ilike(employees.designation, pattern),
        ilike(employees.email, pattern),
        ilike(employees.phone, pattern),
        ilike(departments.name, pattern),
      )!,
    );
  }

  if (query.status && query.status !== "all") {
    conditions.push(eq(employees.status, query.status));
  }

  if (query.department && query.department !== "all") {
    // A hand-edited filter value that is not a uuid makes Postgres throw, not return nothing; the
    // filter is dropped instead, so a bad URL reads as "no filter", never as a 500.
    if (query.department === "none") {
      conditions.push(isNull(employees.departmentId));
    } else if (isUuid(query.department)) {
      conditions.push(eq(employees.departmentId, query.department));
    }
  }

  return conditions;
}

/** Search, filter, sort and pagination all happen in Postgres against the live rows. */
export async function queryEmployees(query: EmployeeQuery): Promise<EmployeeListResult> {
  const pageSize = Math.max(1, query.pageSize ?? 10);
  const where = conditionsFor(query);
  const sort = sortColumns[query.sort ?? "name"];
  const order = query.direction === "desc" ? desc(sort) : asc(sort);
  // Secondary key keeps pagination stable when the sorted column repeats.
  const tieBreak = asc(employees.employeeCode);

  // `::int` because Postgres `count()` is int8, which the HTTP driver hands back as a string.
  const matched = await getDb()
    .select({ value: sql<number>`count(*)::int` })
    .from(employees)
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .where(where.length > 0 ? and(...where) : undefined);

  const total = matched[0]?.value ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page ?? 1), pageCount);

  const rows = await source()
    .where(where.length > 0 ? and(...where) : undefined)
    .orderBy(order, tieBreak)
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { rows, total, page, pageSize, pageCount };
}
