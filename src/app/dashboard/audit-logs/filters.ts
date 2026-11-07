import { readIntParam, readParam, type RawParams } from "@/lib/search-params";
import {
  AUDIT_CATEGORIES,
  AUDIT_OUTCOMES,
  type AuditCategory,
  type AuditOutcome,
} from "@/server/queries/audit";

/** Anything the enum does not contain means "no filter on this", never a query that fails. */
function readChoice<T extends readonly string[]>(
  raw: RawParams,
  key: string,
  allowed: T,
): T[number] | "all" {
  const value = readParam(raw, key);
  return (allowed as readonly string[]).includes(value) ? (value as T[number]) : "all";
}

/**
 * The query string as a filter set, shared by the screen and the CSV export so a download always
 * contains exactly the rows the admin was looking at. A page number is clamped to something
 * positive, and the footer clamps it again against the real count.
 */
export function readAuditFilters(raw: RawParams) {
  return {
    from: readParam(raw, "from"),
    to: readParam(raw, "to"),
    category: readChoice(raw, "category", AUDIT_CATEGORIES) as AuditCategory | "all",
    outcome: readChoice(raw, "outcome", AUDIT_OUTCOMES) as AuditOutcome | "all",
    action: readParam(raw, "action"),
    entityType: readParam(raw, "entity"),
    adminId: readParam(raw, "admin"),
    search: readParam(raw, "q"),
    page: Math.max(1, readIntParam(raw, "page", 1)),
  };
}
