import "server-only";
import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { auditEntries, type auditCategory, type auditOutcome } from "@/db/schema";
import { logError } from "@/server/log";

export type AuditCategory = (typeof auditCategory.enumValues)[number];
export type AuditOutcome = (typeof auditOutcome.enumValues)[number];

export type AuditInput = {
  adminId: string | null;
  /** Which module the entry belongs to; the history screen filters on exactly this. */
  category: AuditCategory;
  /** Dotted namespace, e.g. `qr.regenerated` or `attendance.corrected`. */
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  outcome?: AuditOutcome;
  details?: Record<string, unknown> | null;
};

/**
 * The column list the in-statement SQL writers (`qr`, `attendance`) insert against. It is a raw
 * fragment, not a string: interpolated into a `sql` template as text it would become a bound
 * parameter, and Postgres cannot take a placeholder where a column list belongs.
 */
export const AUDIT_INSERT_COLUMNS = sql.raw(
  `("admin_id", "category", "action", "outcome", "entity_type", "entity_id", "summary", "details")`,
);

/**
 * Details for one of those writers, sanitised the same way as the TypeScript path and serialised
 * for a `::jsonb` cast, so an atomic CTE cannot quietly grow a field the history screen does not
 * want stored.
 */
export function auditDetailsJson(details: Record<string, unknown> | null | undefined): string {
  return JSON.stringify(sanitiseDetails(details) ?? null);
}

/** The same treatment for a summary built out of an employee's name. */
export function auditSummary(summary: string): string {
  return sanitiseSummary(summary);
}

const SECRET_KEY =
  /(password|passwd|secret|token|credential|cookie|authorization|api_?key|hash|ciphertext|cipher|(^|_)iv$|(^|_)tag$|otp|magic|connection)/i;
const MAX_STRING = 160;
const MAX_ARRAY = 12;
const MAX_KEYS = 24;

/** A stored string never becomes a wall of text, and never keeps newline or NUL tricks. */
function cleanString(value: string): string {
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean.length <= MAX_STRING ? clean : `${clean.slice(0, MAX_STRING - 1)}…`;
}

function scalar(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "string") return null;
  return cleanString(value);
}

/**
 * A history row must never be the thing that leaks a secret, so the shape is enforced here instead
 * of trusting each caller: credential-shaped keys are dropped, nesting stops at one level, and only
 * scalars and short lists of scalars survive.
 */
export function sanitiseDetails(
  details: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!details) return null;

  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (Object.keys(safe).length >= MAX_KEYS) break;
    if (SECRET_KEY.test(key)) continue;

    if (Array.isArray(value)) {
      const items = value
        .slice(0, MAX_ARRAY)
        .map(scalar)
        .filter((item): item is NonNullable<typeof item> => item !== null);
      if (items.length > 0) safe[key] = items;
      continue;
    }

    if (value !== null && typeof value === "object") {
      const flat: Record<string, unknown> = {};
      for (const [inner, item] of Object.entries(value).slice(0, MAX_KEYS)) {
        if (SECRET_KEY.test(inner)) continue;
        const rendered = scalar(item);
        if (rendered !== null) flat[inner] = rendered;
      }
      if (Object.keys(flat).length > 0) safe[key] = flat;
      continue;
    }

    const rendered = scalar(value);
    if (rendered !== null) safe[key] = rendered;
  }

  return Object.keys(safe).length > 0 ? safe : null;
}

/**
 * Append-only record of what an admin did. Every caller awaits this, so a history write that fails
 * fails the action instead of quietly losing the entry: an unrecorded change to an attendance fact,
 * a credential or a publication is the one outcome this portal cannot offer.
 *
 * Where the business write and its entry must be unsplittable they share one SQL statement —
 * see `AUDIT_INSERT_COLUMNS` and the CTEs in `server/qr.ts` and `server/attendance.ts`, because the
 * Neon HTTP driver has no cross-statement transaction.
 */
export async function recordAudit(input: AuditInput): Promise<void> {
  await getDb()
    .insert(auditEntries)
    .values({
      adminId: input.adminId,
      category: input.category,
      action: input.action,
      outcome: input.outcome ?? "success",
      entityType: input.entityType,
      entityId: input.entityId,
      summary: sanitiseSummary(input.summary),
      details: sanitiseDetails(input.details),
    })
    .returning({ id: auditEntries.id });
}

/**
 * Security and authentication events a visitor or a hostile client triggers. Those must never turn
 * into a second failure on top of the one being reported — a locked-out admin or a flooded login
 * form is the attacker's win — so a broken history write is logged and swallowed here, and only
 * here.
 */
export async function recordSecurityAudit(input: AuditInput): Promise<void> {
  try {
    await recordAudit(input);
  } catch (error) {
    logError("audit.security_write_failed", { action: input.action, error });
  }
}

function sanitiseSummary(summary: string): string {
  return cleanString(summary ?? "");
}

/**
 * The address a security event was seen from, reduced to a salted one-way bucket. Repeated abuse
 * has to be recognisable (`the same source failed twelve times`) without the history table turning
 * into a log of every employee's IP address, which is exactly the kind of personal data a portal
 * like this should not be accumulating. Rotate `AUTH_SECRET` and the buckets change with it.
 */
export function addressBucket(ip: string): string {
  return createHmac("sha256", process.env.AUTH_SECRET ?? "unset")
    .update(ip)
    .digest("hex")
    .slice(0, 16);
}

/**
 * The same salted bucket for a login identifier. Repetition stays recognisable — "this address
 * tried that account eleven times" — while the history table keeps no copy of any email address.
 */
export function identifierBucket(login: string): string {
  return addressBucket(login.trim().toLowerCase());
}

/**
 * Where a security entry came from, as far as it is safe to say. Only the bucket is stored; the
 * address itself never leaves the request. `browser` is the first token of the user agent — enough
 * to tell a scripted run from a person, short enough to stay out of the way.
 */
export async function securityContext(): Promise<{ from: string; browser?: string }> {
  const head = await headers();
  const forwarded = head.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || head.get("x-real-ip") || "unknown";

  const agent = head.get("user-agent") ?? "";
  const browser = agent.slice(0, 48);

  return {
    from: addressBucket(ip),
    ...(browser ? { browser } : {}),
  };
}

/**
 * A request-scoped id tying one admin action to the entries it produced. Server Actions have no
 * built-in correlation, so this is generated per call and passed in by whatever writes more than
 * one row; it identifies the burst, not the person or the machine.
 */
export function correlationSuffix(correlationId: string | null): string {
  return correlationId ? ` · ref ${correlationId.slice(0, 8)}` : "";
}



