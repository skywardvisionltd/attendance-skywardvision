import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { employeeSlugs, employees } from "@/db/schema";

const MAX_SLUG_LENGTH = 60;
const MAX_SUFFIX = 500;

/**
 * A URL-friendly form of a name. Diacritics are folded rather than dropped ("José" → "jose"), and
 * anything that is not a latin letter or digit becomes a single dash, so the result is safe in a
 * path and readable when printed.
 */
export function slugify(value: string): string {
  const base = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");

  return base || "employee";
}

async function taken(slug: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ slug: employeeSlugs.slug })
    .from(employeeSlugs)
    .where(eq(employeeSlugs.slug, slug))
    .limit(1);

  return Boolean(row);
}

/**
 * The first free variant of `base`. Every row counts — retired slugs included — because handing an
 * old address to a second person would send that person's visitors to somebody else.
 */
async function availableSlug(base: string): Promise<string> {
  if (!(await taken(base))) return base;

  for (let suffix = 2; suffix <= MAX_SUFFIX; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!(await taken(candidate))) return candidate;
  }

  // Practically unreachable, but an unbounded loop would be worse than a long honest address.
  return `${base}-${Date.now().toString(36)}`;
}

function isSlugConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current === "object" && "code" in current && current.code === "23505") return true;
    if (current instanceof Error && current.message.includes("duplicate key")) return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

/** The address this employee currently answers to, or null if none has been assigned yet. */
export async function activeEmployeeSlug(employeeId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ slug: employeeSlugs.slug })
    .from(employeeSlugs)
    .where(and(eq(employeeSlugs.employeeId, employeeId), isNull(employeeSlugs.retiredAt)))
    .limit(1);

  return row?.slug ?? null;
}

/**
 * Gives an employee their first slug if they have none. Called before any publication, so a
 * published profile always has an address a card or a shared link can point at.
 */
export async function ensureEmployeeSlug(employeeId: string, fullName?: string): Promise<string> {
  const existing = await activeEmployeeSlug(employeeId);
  if (existing) return existing;

  let name = fullName;
  if (!name) {
    const [row] = await getDb()
      .select({ fullName: employees.fullName })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    if (!row) throw new Error("Cannot assign a slug to an employee that no longer exists.");
    name = row.fullName;
  }

  const base = slugify(name);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    // A concurrent call may have given this employee an address while this one waited.
    const raced = await activeEmployeeSlug(employeeId);
    if (raced) return raced;

    const slug = await availableSlug(base);
    try {
      await getDb().insert(employeeSlugs).values({ slug, employeeId });
      return slug;
    } catch (error) {
      // A concurrent create took the same candidate between the check and the insert; try again.
      if (!isSlugConflict(error)) throw error;
    }
  }

  throw new Error("Could not assign a unique employee address.");
}

/**
 * Moves an employee to a new name-based address. The old row is retired, not deleted, so a URL that
 * was already shared keeps pointing at this person through a redirect. Returns the active slug; an
 * unchanged name is a no-op.
 *
 * Order matters: `employee_slugs_one_active_per_employee` allows only one unretired row, so the old
 * address has to be retired before the new one can be inserted. If no insert ever succeeds the old
 * row is restored rather than leaving the person with no address at all.
 */
export async function rotateEmployeeSlug(employeeId: string, fullName: string): Promise<string> {
  const current = await activeEmployeeSlug(employeeId);
  const desired = slugify(fullName);

  if (current === desired) return current;

  if (!current) return ensureEmployeeSlug(employeeId, fullName);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const slug = await availableSlug(desired);

    await getDb()
      .update(employeeSlugs)
      .set({ retiredAt: new Date() })
      .where(and(eq(employeeSlugs.employeeId, employeeId), isNull(employeeSlugs.retiredAt)));

    try {
      await getDb().insert(employeeSlugs).values({ slug, employeeId });
      return slug;
    } catch (error) {
      if (!isSlugConflict(error)) {
        await restoreSlug(current);
        throw error;
      }
      // The candidate was claimed between the check and the insert, or another writer assigned
      // this employee an address while the old row was being retired.
      const raced = await activeEmployeeSlug(employeeId);
      if (raced) return raced;
    }
  }

  await restoreSlug(current);
  throw new Error("Could not assign a unique employee address.");
}

/** Puts an address back into service after a rotation could not be completed. */
async function restoreSlug(slug: string): Promise<void> {
  await getDb()
    .update(employeeSlugs)
    .set({ retiredAt: null })
    .where(eq(employeeSlugs.slug, slug));
}

export type SlugEditResult =
  | { ok: true; slug: string; changed: boolean }
  | { ok: false; reason: "invalid" | "taken"; message: string };

/**
 * Moves an employee to an address the administrator chose, rather than one derived from their name.
 * The previous address is retired, not deleted, so anything already shared keeps redirecting to the
 * new one.
 *
 * A slug that any row has ever carried — including a retired one — is refused, because handing a
 * dead address to a second person would send their visitors to somebody else.
 */
export async function setEmployeeSlug(
  employeeId: string,
  requested: string,
): Promise<SlugEditResult> {
  const slug = slugify(requested);

  // `slugify` falls back to "employee" when nothing usable survives folding, so a request that has
  // no latin letter or digit in it at all is rejected instead of silently becoming a generic name.
  if (!/[a-z0-9]/.test(slug)) {
    return {
      ok: false,
      reason: "invalid",
      message: "That address needs at least one letter or number.",
    };
  }

  if (slug.length < 2) {
    return { ok: false, reason: "invalid", message: "That address is too short." };
  }

  const current = await activeEmployeeSlug(employeeId);
  if (current === slug) return { ok: true, slug, changed: false };

  if (await taken(slug)) {
    return {
      ok: false,
      reason: "taken",
      message: "Another profile already uses that address, or used it before.",
    };
  }

  // One unretired row per employee is enforced by `employee_slugs_one_active_per_employee`, so the
  // old address has to be retired before the new one can be inserted. If the insert fails, the old
  // row goes back into service rather than leaving the person with no address at all.
  if (current) {
    await getDb()
      .update(employeeSlugs)
      .set({ retiredAt: new Date() })
      .where(and(eq(employeeSlugs.employeeId, employeeId), isNull(employeeSlugs.retiredAt)));
  }

  try {
    await getDb().insert(employeeSlugs).values({ slug, employeeId });
    return { ok: true, slug, changed: true };
  } catch (error) {
    if (current) await restoreSlug(current);
    if (isSlugConflict(error)) {
      return {
        ok: false,
        reason: "taken",
        message: "Someone claimed that address a moment ago. Try again.",
      };
    }
    throw error;
  }
}

export type SlugResolution = {
  employeeId: string;
  /** The address this person uses now; null only if the record lost every slug. */
  activeSlug: string | null;
  /** True when the visitor used an address that has since been replaced. */
  retired: boolean;
};

/**
 * Finds the person behind a slug, including a slug that has since been retired. The caller decides
 * whether to serve the page or redirect to `activeSlug`.
 */
export async function resolveEmployeeSlug(slug: string): Promise<SlugResolution | null> {
  const [row] = await getDb()
    .select({
      employeeId: employeeSlugs.employeeId,
      retiredAt: employeeSlugs.retiredAt,
    })
    .from(employeeSlugs)
    .where(eq(employeeSlugs.slug, slug))
    .limit(1);

  if (!row) return null;

  return {
    employeeId: row.employeeId,
    activeSlug: await activeEmployeeSlug(row.employeeId),
    retired: row.retiredAt !== null,
  };
}
