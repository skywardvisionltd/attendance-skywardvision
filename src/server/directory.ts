import "server-only";
import { and, asc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  departments,
  directorySettings,
  employeePublicProfiles,
  employeeSlugs,
  employees,
} from "@/db/schema";
import { containsPattern } from "@/lib/like";
import { isUuid } from "@/lib/search-params";
import { hashPassword } from "@/lib/password";
import { directoryUrl, employeePath, publicBaseUrl } from "@/lib/public-url";
import { hasShareAccess, shareEpoch, shareRef } from "@/lib/share-access";
import {
  createShareToken,
  findLiveShareToken,
  revealShareToken,
  revealShareTokens,
  retireShareToken,
} from "@/server/share-tokens";
import { publicProfileColumns, toPublicProfileView, type PublicProfileView } from "@/server/public-profile";

export type DirectoryRow = typeof directorySettings.$inferSelect;

const SINGLETON_ID = 1;

/**
 * The directory is a single switch for the whole company, so its row is created on first read
 * rather than by a migration step that could be skipped on an existing database.
 */
export async function ensureDirectorySettings(): Promise<DirectoryRow> {
  const db = getDb();

  const [existing] = await db.select().from(directorySettings).where(eq(directorySettings.id, SINGLETON_ID)).limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(directorySettings)
    .values({ id: SINGLETON_ID })
    .onConflictDoNothing()
    .returning();

  if (created) return created;

  const [row] = await db.select().from(directorySettings).where(eq(directorySettings.id, SINGLETON_ID)).limit(1);
  return row;
}

export type DirectoryLinkState = "live" | "none" | "unreadable";

export type DirectoryAdminView = {
  enabled: boolean;
  description: string | null;
  passwordProtected: boolean;
  link: {
    state: DirectoryLinkState;
    tokenId: string | null;
    url: string | null;
    issuedAt: Date | null;
  };
  /** How many employees would appear if the directory were opened right now. */
  listedEmployees: number;
  enabledAt: Date | null;
  disabledAt: Date | null;
  updatedAt: Date;
};

export async function getDirectoryAdminView(): Promise<DirectoryAdminView> {
  const row = await ensureDirectorySettings();

  let link: DirectoryAdminView["link"] = { state: "none", tokenId: null, url: null, issuedAt: null };
  if (row.activeTokenId) {
    const revealed = (await revealShareTokens([row.activeTokenId])).get(row.activeTokenId);
    link = revealed
      ? {
          state: "live",
          tokenId: row.activeTokenId,
          url: directoryUrl(await publicBaseUrl(), revealed.token),
          issuedAt: revealed.createdAt,
        }
      : { state: "unreadable", tokenId: row.activeTokenId, url: null, issuedAt: null };
  }

  const [counted] = await getDb()
    .select({ listed: sql<number>`count(*)::int`.as("listed") })
    .from(employeePublicProfiles)
    .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
    .where(directoryListingConditions());

  return {
    enabled: row.enabled,
    description: row.description,
    passwordProtected: Boolean(row.passwordHash),
    link,
    listedEmployees: counted?.listed ?? 0,
    enabledAt: row.enabledAt,
    disabledAt: row.disabledAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Published, listed, and still an active employee. A profile's own password is not a reason to hide
 * it: the card stays in the directory and the page behind it asks for the password, which is what
 * happens to a visitor who arrives by the address directly.
 */
function directoryListingConditions() {
  return and(
    eq(employeePublicProfiles.directoryListing, true),
    eq(employeePublicProfiles.status, "published"),
    eq(employees.status, "active"),
  );
}

export type PublicDirectoryOverview = {
  enabled: boolean;
  description: string | null;
  passwordProtected: boolean;
};

/**
 * The root page's only question. The directory-wide password still means something here: when it
 * is set, the open address stays closed and the private `/directory/<token>` link is the way in.
 */
export async function getPublicDirectoryOverview(): Promise<PublicDirectoryOverview> {
  const row = await ensureDirectorySettings();

  return {
    enabled: row.enabled,
    description: row.description,
    passwordProtected: Boolean(row.passwordHash),
  };
}

export async function saveDirectoryDescription(description: string | null): Promise<void> {
  const row = await ensureDirectorySettings();
  const now = new Date();

  await getDb()
    .update(directorySettings)
    .set({ description, updatedAt: now })
    .where(eq(directorySettings.id, row.id));
}

/**
 * Turning the directory on mints a link when none exists, because a switch that produced no
 * address would be a dead button. Minting happens before the flag flips, so a failure in between
 * leaves a live-but-unpointed token row and a directory that is still closed.
 */
export async function enableDirectory(): Promise<{ url: string; linkCreated: boolean }> {
  const row = await ensureDirectorySettings();
  const now = new Date();

  let token = row.activeTokenId ? await revealShareToken(row.activeTokenId) : null;
  let linkCreated = false;

  if (token === null) {
    const created = await createShareToken("directory");
    await retireShareToken(row.activeTokenId);
    await getDb()
      .update(directorySettings)
      .set({ activeTokenId: created.id, updatedAt: now })
      .where(eq(directorySettings.id, row.id));
    token = created.token;
    linkCreated = true;
  }

  await getDb()
    .update(directorySettings)
    .set({ enabled: true, enabledAt: now, disabledAt: null, updatedAt: now })
    .where(eq(directorySettings.id, row.id));

  return { url: directoryUrl(await publicBaseUrl(), token), linkCreated };
}

/**
 * Closing the directory stops every visitor immediately while keeping the address and the listing
 * decisions intact, so switching it back on does not mean rebuilding the page.
 */
export async function disableDirectory(): Promise<void> {
  const row = await ensureDirectorySettings();
  const now = new Date();

  await getDb()
    .update(directorySettings)
    .set({ enabled: false, disabledAt: now, updatedAt: now })
    .where(eq(directorySettings.id, row.id));
}

export async function revokeDirectoryLink(): Promise<boolean> {
  const row = await ensureDirectorySettings();
  const now = new Date();
  const hadLink = row.activeTokenId !== null;

  await retireShareToken(row.activeTokenId);
  await getDb()
    .update(directorySettings)
    .set({ activeTokenId: null, updatedAt: now })
    .where(eq(directorySettings.id, row.id));

  return hadLink;
}

/** A new address, with the old one retired in the same step. */
export async function regenerateDirectoryLink(): Promise<string> {
  const row = await ensureDirectorySettings();
  const created = await createShareToken("directory");
  await retireShareToken(row.activeTokenId);

  await getDb()
    .update(directorySettings)
    .set({ activeTokenId: created.id, updatedAt: new Date() })
    .where(eq(directorySettings.id, row.id));

  return directoryUrl(await publicBaseUrl(), created.token);
}

export async function setDirectoryPassword(adminId: string, password: string | null): Promise<void> {
  const row = await ensureDirectorySettings();

  await getDb()
    .update(directorySettings)
    .set({ passwordHash: password ? await hashPassword(password) : null, updatedAt: new Date() })
    .where(eq(directorySettings.id, row.id));
}

export type PublicDirectoryAccess =
  | { kind: "unavailable" }
  | { kind: "locked"; tokenId: string }
  | { kind: "ok"; tokenId: string; description: string | null };

/**
 * Two independent questions, both answered on every request: is a live token still pointed at the
 * directory, and is the directory switched on? Rotating the link or closing the switch each stop
 * access on their own.
 */
export async function resolvePublicDirectory(token: string): Promise<PublicDirectoryAccess> {
  const share = await findLiveShareToken("directory", token);
  if (!share) return { kind: "unavailable" };

  const [row] = await getDb()
    .select({
      id: directorySettings.id,
      enabled: directorySettings.enabled,
      passwordHash: directorySettings.passwordHash,
      description: directorySettings.description,
    })
    .from(directorySettings)
    .where(and(eq(directorySettings.id, SINGLETON_ID), eq(directorySettings.activeTokenId, share.id)))
    .limit(1);

  if (!row || !row.enabled) return { kind: "unavailable" };

  const epoch = shareEpoch(row.passwordHash);
  if (epoch === null) return { kind: "ok", tokenId: share.id, description: row.description };

  return (await hasShareAccess(shareRef("directory", share.id, epoch)))
    ? { kind: "ok", tokenId: share.id, description: row.description }
    : { kind: "locked", tokenId: share.id };
}

export type DirectoryEntry = PublicProfileView & {
  profileId: string;
  /** Same-origin `/employee/<slug>` path, or `null` when the person has no slug yet. */
  profileHref: string | null;
};

export type DirectoryFilters = {
  search?: string;
  /** Department uuid, or `"none"` for employees without one. */
  departmentId?: string;
};

/**
 * The listed people, already narrowed to the approved fields. Ordered by employee code, the way the
 * company numbers its people, so the directory reads like the staff list rather than an insert log.
 */
export async function listDirectoryEntries(
  filters: DirectoryFilters = {},
  limit = 200,
): Promise<DirectoryEntry[]> {
  const conditions = [directoryListingConditions()];

  const search = filters.search?.trim();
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

  if (filters.departmentId) {
    // A hand-typed `department=` that is not a uuid would make Postgres throw on a public page;
    // an unrecognisable value is simply no filter.
    if (filters.departmentId === "none") {
      conditions.push(sql`${employees.departmentId} is null`);
    } else if (isUuid(filters.departmentId)) {
      conditions.push(eq(employees.departmentId, filters.departmentId));
    }
  }

  const rows = await getDb()
    .select({ ...publicProfileColumns, slug: employeeSlugs.slug })
    .from(employeePublicProfiles)
    .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .leftJoin(
      employeeSlugs,
      and(eq(employeeSlugs.employeeId, employees.id), isNull(employeeSlugs.retiredAt)),
    )
    .where(and(...conditions))
    // Employee code first, the way the company numbers its people: length before value so that a
    // one-digit code does not sort after a two-digit one.
    .orderBy(sql`length(${employees.employeeCode})`, asc(employees.employeeCode))
    .limit(limit);

  return rows.map((row) => ({
    ...toPublicProfileView(row),
    profileId: row.profileId,
    profileHref: row.slug ? employeePath(row.slug) : null,
  }));
}

/** Department names that actually hold listed people, for the filter chips. */
export async function directoryDepartments(): Promise<{ id: string; name: string; listed: number }[]> {
  const rows = await getDb()
    .select({
      id: departments.id,
      name: departments.name,
      listed: sql<number>`count(*)::int`.as("listed"),
    })
    .from(employeePublicProfiles)
    .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
    .innerJoin(departments, eq(departments.id, employees.departmentId))
    .where(directoryListingConditions())
    .groupBy(departments.id, departments.name)
    .orderBy(asc(departments.name));

  return rows;
}
