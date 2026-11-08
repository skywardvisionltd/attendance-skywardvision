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
import { recordAudit } from "@/server/audit";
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
 * Published, listed, still an active employee, and not behind a password. The last condition is
 * deliberate: a password gate belongs to the private token link, and the open directory must not
 * advertise a page it cannot open.
 */
function directoryListingConditions() {
  return and(
    eq(employeePublicProfiles.directoryListing, true),
    eq(employeePublicProfiles.status, "published"),
    eq(employees.status, "active"),
    isNull(employeePublicProfiles.passwordHash),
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

export async function saveDirectoryDescription(adminId: string, description: string | null): Promise<void> {
  const row = await ensureDirectorySettings();
  const now = new Date();

  await getDb()
    .update(directorySettings)
    .set({ description, updatedAt: now })
    .where(eq(directorySettings.id, row.id));

  await recordAudit({
    adminId,
    category: "public_directory",
    action: "directory.description_updated",
    entityType: "directory_settings",
    entityId: String(row.id),
    summary: description ? "Public directory description saved." : "Public directory description cleared.",
    details: { characters: description?.length ?? 0 },
  });
}

/**
 * Turning the directory on mints a link when none exists, because a switch that produced no
 * address would be a dead button. Minting happens before the flag flips, so a failure in between
 * leaves a live-but-unpointed token row and a directory that is still closed.
 */
export async function enableDirectory(adminId: string): Promise<{ url: string; linkCreated: boolean }> {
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

  await recordAudit({
    adminId,
    category: "public_directory",
    action: "directory.enabled",
    entityType: "directory_settings",
    entityId: String(row.id),
    summary: linkCreated
      ? "Public directory enabled with a newly generated link."
      : "Public directory enabled.",
    details: { linkCreated },
  });

  return { url: directoryUrl(await publicBaseUrl(), token), linkCreated };
}

/**
 * Closing the directory stops every visitor immediately while keeping the address and the listing
 * decisions intact, so switching it back on does not mean rebuilding the page.
 */
export async function disableDirectory(adminId: string): Promise<void> {
  const row = await ensureDirectorySettings();
  const now = new Date();

  await getDb()
    .update(directorySettings)
    .set({ enabled: false, disabledAt: now, updatedAt: now })
    .where(eq(directorySettings.id, row.id));

  await recordAudit({
    adminId,
    category: "public_directory",
    action: "directory.disabled",
    entityType: "directory_settings",
    entityId: String(row.id),
    summary: "Public directory disabled. The share link no longer opens.",
    details: null,
  });
}

export async function revokeDirectoryLink(adminId: string): Promise<boolean> {
  const row = await ensureDirectorySettings();
  const now = new Date();
  const hadLink = row.activeTokenId !== null;

  await retireShareToken(row.activeTokenId);
  await getDb()
    .update(directorySettings)
    .set({ activeTokenId: null, updatedAt: now })
    .where(eq(directorySettings.id, row.id));

  await recordAudit({
    adminId,
    category: "public_directory",
    action: "directory.link_revoked",
    entityType: "directory_settings",
    entityId: String(row.id),
    summary: hadLink
      ? "Public directory link revoked. The switch stays on, but no address opens it."
      : "Public directory link cleared; it had none.",
    details: { hadLink },
  });

  return hadLink;
}

/** A new address, with the old one retired in the same step. */
export async function regenerateDirectoryLink(adminId: string): Promise<string> {
  const row = await ensureDirectorySettings();
  const created = await createShareToken("directory");
  await retireShareToken(row.activeTokenId);

  await getDb()
    .update(directorySettings)
    .set({ activeTokenId: created.id, updatedAt: new Date() })
    .where(eq(directorySettings.id, row.id));

  await recordAudit({
    adminId,
    category: "public_directory",
    action: "directory.link_regenerated",
    entityType: "directory_settings",
    entityId: String(row.id),
    summary: "Public directory link regenerated; the previous URL stopped working.",
    details: null,
  });

  return directoryUrl(await publicBaseUrl(), created.token);
}

export async function setDirectoryPassword(adminId: string, password: string | null): Promise<void> {
  const row = await ensureDirectorySettings();

  await getDb()
    .update(directorySettings)
    .set({ passwordHash: password ? await hashPassword(password) : null, updatedAt: new Date() })
    .where(eq(directorySettings.id, row.id));

  await recordAudit({
    adminId,
    category: "public_directory",
    action: "directory.password_changed",
    entityType: "directory_settings",
    entityId: String(row.id),
    summary: password
      ? "Shared-link password set for the public directory."
      : "Shared-link password removed from the public directory.",
    details: { protected: Boolean(password) },
  });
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
 * The listed people, already narrowed to the approved fields. Ordered by name so the page reads
 * like a directory rather than an insert log.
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
    conditions.push(
      filters.departmentId === "none" ? sql`${employees.departmentId} is null` : eq(employees.departmentId, filters.departmentId),
    );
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
    .orderBy(asc(employees.fullName))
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
