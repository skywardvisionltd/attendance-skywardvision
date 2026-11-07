import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  admins,
  auditCategory,
  auditEntries,
  auditOutcome,
} from "@/db/schema";
import { containsPattern } from "@/lib/like";
import { rangeBounds } from "@/lib/time";
import type { AuditCategory, AuditOutcome } from "@/server/audit";

export type { AuditCategory, AuditOutcome };

export const AUDIT_PAGE_SIZE = 25;

export const AUDIT_CATEGORY_LABEL: Record<AuditCategory, string> = {
  authentication: "Authentication",
  admin_account: "Admin account",
  employee: "Employees",
  department: "Departments",
  qr: "QR credentials",
  attendance: "Attendance",
  public_profile: "Public profiles",
  public_directory: "Public directory",
  export: "Reports & exports",
  settings: "Company settings",
  security: "Security",
  system: "System",
};

export const AUDIT_OUTCOME_LABEL: Record<AuditOutcome, string> = {
  success: "Completed",
  failure: "Refused",
  denied: "Not allowed",
  error: "Failed",
};

/** Every value the history screen may filter on, straight from the enum the column uses. */
export const AUDIT_CATEGORIES = auditCategory.enumValues;
export const AUDIT_OUTCOMES = auditOutcome.enumValues;

export type AuditRow = {
  id: string;
  createdAt: Date;
  category: AuditCategory;
  action: string;
  outcome: AuditOutcome;
  entityType: string;
  entityId: string;
  summary: string;
  /** The admin who acted, or `null` when the account behind the entry no longer exists. */
  adminName: string | null;
  adminUsername: string | null;
};

export type AuditDetailRow = AuditRow & {
  adminId: string | null;
  details: Record<string, unknown> | null;
};

export type AuditFilters = {
  /** Inclusive company-local calendar dates, either may be empty. */
  from: string;
  to: string;
  category: AuditCategory | "all";
  outcome: AuditOutcome | "all";
  action: string;
  entityType: string;
  adminId: string;
  search: string;
  page: number;
};

export const emptyAuditFilters: AuditFilters = {
  from: "",
  to: "",
  category: "all",
  outcome: "all",
  action: "",
  entityType: "",
  adminId: "",
  search: "",
  page: 1,
};

const columns = {
  id: auditEntries.id,
  createdAt: auditEntries.createdAt,
  category: auditEntries.category,
  action: auditEntries.action,
  outcome: auditEntries.outcome,
  entityType: auditEntries.entityType,
  entityId: auditEntries.entityId,
  summary: auditEntries.summary,
  adminName: admins.fullName,
  adminUsername: admins.username,
};

/**
 * The whole filter set as one predicate. Dates arrive as company-local calendar days and are
 * converted to UTC instants here, so the screen never has to know that the column is stored UTC.
 */
function where(filters: AuditFilters, timezone: string): SQL | undefined {
  const parts: SQL[] = [];

  if (filters.from || filters.to) {
    const from = filters.from || filters.to;
    const to = filters.to || filters.from;
    const { start, end } = rangeBounds(timezone, from, to);
    parts.push(gte(auditEntries.createdAt, start), lte(auditEntries.createdAt, end));
  }

  if (filters.category !== "all") parts.push(eq(auditEntries.category, filters.category));
  if (filters.outcome !== "all") parts.push(eq(auditEntries.outcome, filters.outcome));
  if (filters.action) parts.push(eq(auditEntries.action, filters.action));
  if (filters.entityType) parts.push(eq(auditEntries.entityType, filters.entityType));
  if (filters.adminId) parts.push(eq(auditEntries.adminId, filters.adminId));

  // Search covers what an admin would actually remember: the sentence, the action, or the record
  // id the entry points at. Metacharacters are escaped, and the term binds as a parameter.
  const term = filters.search.trim();
  if (term) {
    parts.push(
      or(
        ilike(auditEntries.summary, containsPattern(term)),
        ilike(auditEntries.action, containsPattern(term)),
        ilike(auditEntries.entityId, containsPattern(term)),
      )!,
    );
  }

  return parts.length > 0 ? and(...parts) : undefined;
}

export type AuditPage = {
  rows: AuditRow[];
  total: number;
  page: number;
  pageCount: number;
};

/**
 * One page of history, newest first. The count is a second aggregate over the same predicate, so
 * the pagination footer describes exactly the rows being shown, and the whole table is never
 * fetched to work it out.
 */
export async function listAuditHistory(
  filters: AuditFilters,
  timezone: string,
): Promise<AuditPage> {
  const clause = where(filters, timezone);
  const page = Math.max(1, filters.page);

  const [rows, totals] = await Promise.all([
    getDb()
      .select(columns)
      .from(auditEntries)
      .leftJoin(admins, eq(admins.id, auditEntries.adminId))
      .where(clause)
      .orderBy(desc(auditEntries.createdAt), desc(auditEntries.id))
      .limit(AUDIT_PAGE_SIZE)
      .offset((page - 1) * AUDIT_PAGE_SIZE),
    getDb()
      .select({ value: count() })
      .from(auditEntries)
      .where(clause),
  ]);

  const total = totals[0]?.value ?? 0;
  return {
    rows,
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)),
  };
}

/**
 * A download is bounded, not exhaustive: an unlimited export of a table that grows on every action
 * is the one request that can take the portal down. The screen says so on the file it produces.
 */
export const AUDIT_EXPORT_CAP = 5000;

export type AuditExportRow = AuditRow & { details: Record<string, unknown> | null };

/** The same predicate as the screen, without pagination, for the CSV writer. */
export async function listAuditExportRows(
  filters: AuditFilters,
  timezone: string,
): Promise<AuditExportRow[]> {
  const rows = await getDb()
    .select({ ...columns, details: auditEntries.details })
    .from(auditEntries)
    .leftJoin(admins, eq(admins.id, auditEntries.adminId))
    .where(where(filters, timezone))
    .orderBy(desc(auditEntries.createdAt), desc(auditEntries.id))
    .limit(AUDIT_EXPORT_CAP);

  return rows.map((row) => ({ ...row, details: (row.details as Record<string, unknown> | null) ?? null }));
}

/** Every stored column of one entry, for the detail view. `null` when the id is not in the table. */
export async function getAuditDetail(id: string): Promise<AuditDetailRow | null> {
  const [row] = await getDb()
    .select({ ...columns, adminId: auditEntries.adminId, details: auditEntries.details })
    .from(auditEntries)
    .leftJoin(admins, eq(admins.id, auditEntries.adminId))
    .where(eq(auditEntries.id, id))
    .limit(1);

  return row ? { ...row, details: (row.details as Record<string, unknown> | null) ?? null } : null;
}

export type AuditStats = {
  total: number;
  last30Days: number;
  /** Non-success outcomes in the last 30 days — refusals, denials and errors. */
  warningsLast30Days: number;
  byCategory: { category: AuditCategory; count: number }[];
  admins: number;
  newestAt: Date | null;
};

/**
 * The overview figures, every one of them a `count()` or `max()` against `audit_entries`, in two
 * queries. The 30-day window is measured from the newest recorded event rather than the wall clock:
 * a portal that has been untouched for a month shows an honest zero instead of relying on server
 * time, which Cache Components would not let a prerendered segment read anyway.
 */
export async function getAuditStats(): Promise<AuditStats> {
  const db = getDb();

  // The HTTP driver returns a bare `max(timestamp)` as text, so the instant leaves SQL as an
  // ISO-8601 string and becomes a Date here rather than by assumption.
  const window30 = sql`(select max(${auditEntries.createdAt}) - interval '30 days' from ${auditEntries})`;

  const [totals, perCategory] = await Promise.all([
    db
      .select({
        total: count(),
        last30Days: sql<number>`count(*) filter (where ${auditEntries.createdAt} >= ${window30})::int`,
        warningsLast30Days: sql<number>`count(*) filter (where ${auditEntries.outcome} <> 'success' and ${auditEntries.createdAt} >= ${window30})::int`,
        admins: sql<number>`count(distinct ${auditEntries.adminId})::int`,
        newestAt: sql<string | null>`to_char(max(${auditEntries.createdAt}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
      })
      .from(auditEntries),
    db
      .select({ category: auditEntries.category, value: count() })
      .from(auditEntries)
      .groupBy(auditEntries.category)
      .orderBy(desc(count())),
  ]);

  const head = totals[0];
  const newestAt = head?.newestAt ? new Date(head.newestAt) : null;
  const counts = new Map(perCategory.map((row) => [row.category, row.value]));
  return {
    total: head?.total ?? 0,
    last30Days: head?.last30Days ?? 0,
    warningsLast30Days: head?.warningsLast30Days ?? 0,
    // Keep the enum order so the chips do not reshuffle between renders.
    byCategory: AUDIT_CATEGORIES.filter((category) => (counts.get(category) ?? 0) > 0).map(
      (category) => ({ category, count: counts.get(category) ?? 0 }),
    ),
    admins: head?.admins ?? 0,
    newestAt,
  };
}

export type AuditFacets = {
  actions: string[];
  entityTypes: string[];
  admins: { id: string; name: string }[];
};

/**
 * The option lists the filter pickers are built from, read out of the history itself. A picker
 * never offers a value no entry has, which is what keeps "0 results" from becoming the normal
 * state of this screen.
 */
export async function getAuditFacets(): Promise<AuditFacets> {
  const db = getDb();
  const [actions, entityTypes, people] = await Promise.all([
    db
      .select({ value: auditEntries.action })
      .from(auditEntries)
      .groupBy(auditEntries.action)
      .orderBy(asc(auditEntries.action)),
    db
      .select({ value: auditEntries.entityType })
      .from(auditEntries)
      .where(isNotNull(auditEntries.entityType))
      .groupBy(auditEntries.entityType)
      .orderBy(asc(auditEntries.entityType)),
    db
      .select({ id: admins.id, name: admins.fullName })
      .from(admins)
      .where(inArray(admins.id, liveAdminIds()))
      .orderBy(asc(admins.fullName)),
  ]);

  return {
    actions: actions.map((row) => row.value),
    entityTypes: entityTypes.map((row) => row.value),
    admins: people,
  };
}

/**
 * Drizzle needs a subquery for "admins that appear in the log"; `inArray` over a select keeps it
 * one round trip instead of fetching ids first.
 */
function liveAdminIds() {
  return getDb()
    .select({ id: auditEntries.adminId })
    .from(auditEntries)
    .where(isNotNull(auditEntries.adminId))
    .groupBy(auditEntries.adminId);
}

