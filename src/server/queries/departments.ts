import "server-only";
import { and, asc, count, eq, ilike, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { departments, employees } from "@/db/schema";

export type DepartmentRow = {
  id: string;
  name: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  employeeCount: number;
};

export type DepartmentStatusFilter = "all" | "active" | "inactive";

export async function listDepartments(
  search = "",
  status: DepartmentStatusFilter = "all",
): Promise<DepartmentRow[]> {
  const pattern = search.trim() ? `%${search.trim().replace(/[\\%_]/g, "\\$&")}%` : null;
  const conditions = [
    pattern ? ilike(departments.name, pattern) : undefined,
    status === "all" ? undefined : eq(departments.active, status === "active"),
  ];

  return getDb()
    .select({
      id: departments.id,
      name: departments.name,
      active: departments.active,
      createdAt: departments.createdAt,
      updatedAt: departments.updatedAt,
      employeeCount: count(employees.id),
    })
    .from(departments)
    .leftJoin(employees, eq(employees.departmentId, departments.id))
    .where(and(...conditions))
    .groupBy(departments.id, departments.name, departments.active, departments.createdAt, departments.updatedAt)
    .orderBy(asc(departments.name));
}

export type DepartmentTotals = {
  total: number;
  active: number;
  inactive: number;
  assigned: number;
};

/**
 * Company-wide figures for the summary card. The list above is filterable, so the card cannot read
 * its totals from it without telling the admin a department count changed when none did. Each
 * figure comes from its own table: joining employees here would multiply the department rows.
 */
export async function departmentTotals(): Promise<DepartmentTotals> {
  const [[counts], [assigned]] = await Promise.all([
    getDb()
      .select({
        total: count(departments.id),
        active: sql<number>`count(*) filter (where ${departments.active})::int`,
      })
      .from(departments),
    getDb()
      .select({ n: count(employees.id) })
      .from(employees)
      .where(isNotNull(employees.departmentId)),
  ]);

  const total = counts?.total ?? 0;
  const active = counts?.active ?? 0;

  return { total, active, inactive: total - active, assigned: assigned?.n ?? 0 };
}

export type DepartmentOption = { id: string; name: string; active: boolean };

export async function departmentOptions(): Promise<DepartmentOption[]> {
  return getDb()
    .select({ id: departments.id, name: departments.name, active: departments.active })
    .from(departments)
    .orderBy(asc(departments.name));
}

export type DepartmentChoice = { value: string; label: string };

/**
 * Selectable departments for the employee form. Inactive ones stay listed when an
 * employee already belongs to them, so editing a record never silently drops its
 * department or forces the admin to reactivate one first.
 */
export async function departmentChoices(
  currentDepartmentId?: string | null,
): Promise<DepartmentChoice[]> {
  const all = await departmentOptions();

  return all
    .filter((option) => option.active || option.id === currentDepartmentId)
    .map((option) => ({
      value: option.id,
      label: option.active ? option.name : `${option.name} (inactive)`,
    }));
}
