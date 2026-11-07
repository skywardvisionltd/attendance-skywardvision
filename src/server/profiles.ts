import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { departments, employeePublicProfiles, employees } from "@/db/schema";
import { hasShareAccess, shareEpoch, shareRef } from "@/lib/share-access";
import { publicBaseUrl, profileUrl } from "@/lib/public-url";
import {
  createShareToken,
  findLiveShareToken,
  revealShareToken,
  revealShareTokens,
  retireShareToken,
  type RevealedShareToken,
} from "@/server/share-tokens";
import { recordAudit } from "@/server/audit";
import { hashPassword } from "@/lib/password";
import {
  DEFAULT_PROFILE_VISIBILITY,
  profileLinksSchema,
  profileVisibilitySchema,
  PUBLIC_PROFILE_FIELDS,
  type PublicProfileField,
} from "@/server/validation";

export type ProfileStatus = "draft" | "published" | "revoked";

export type ProfileLinkState = "live" | "none" | "unreadable";

/** Everything the admin screen needs about one profile, minus the link secret itself. */
export type ProfileAdminView = {
  profileId: string;
  employeeId: string;
  status: ProfileStatus;
  biography: string | null;
  skills: string[];
  links: { label: string; url: string }[];
  visibility: Record<PublicProfileField, boolean>;
  directoryListing: boolean;
  cardProfileQr: boolean;
  passwordProtected: boolean;
  link: {
    state: ProfileLinkState;
    tokenId: string | null;
    /** Absolute URL, present only while the sealed token can still be opened for copying. */
    url: string | null;
    issuedAt: Date | null;
  };
  publishedAt: Date | null;
  unpublishedAt: Date | null;
  revokedAt: Date | null;
  updatedAt: Date;
};

export type ProfileRow = typeof employeePublicProfiles.$inferSelect;

export function normaliseVisibility(stored: unknown): Record<PublicProfileField, boolean> {
  const parsed = profileVisibilitySchema.safeParse(stored);
  // Anything unreadable falls back to the shipped defaults, never to "all visible".
  return parsed.success ? { ...DEFAULT_PROFILE_VISIBILITY, ...parsed.data } : { ...DEFAULT_PROFILE_VISIBILITY };
}

function normaliseLinks(stored: unknown): { label: string; url: string }[] {
  const parsed = profileLinksSchema.safeParse(stored);
  return parsed.success ? parsed.data : [];
}

/**
 * A profile row is created the first time an admin touches the Public Profile section, so the
 * roster never needs a second record and an employee can exist without ever having one.
 */
export async function ensureProfile(employeeId: string): Promise<ProfileRow> {
  const db = getDb();

  const [existing] = await db
    .select()
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, employeeId))
    .limit(1);

  if (existing) return existing;

  const [created] = await db
    .insert(employeePublicProfiles)
    .values({
      employeeId,
      visibility: { ...DEFAULT_PROFILE_VISIBILITY },
      links: [],
      skills: [],
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;

  // Another request won the race for the one-row-per-employee unique index.
  const [row] = await db
    .select()
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, employeeId))
    .limit(1);

  return row;
}

/**
 * The link column, from a batch already opened. `live` and `unreadable` are different answers on
 * purpose: reissuing fixes the second, while the first only needs copying.
 */
function linkView(
  row: ProfileRow,
  base: string,
  tokens: Map<string, RevealedShareToken>,
): ProfileAdminView["link"] {
  const tokenId = row.activeTokenId;
  if (!tokenId) return { state: "none", tokenId: null, url: null, issuedAt: null };

  const revealed = tokens.get(tokenId);
  if (!revealed) {
    // The row is there but the sealing key no longer opens it; only reissuing helps.
    return { state: "unreadable", tokenId, url: null, issuedAt: null };
  }

  return {
    state: "live",
    tokenId,
    url: profileUrl(base, revealed.token),
    issuedAt: revealed.createdAt,
  };
}

function buildProfileAdminView(
  row: ProfileRow,
  base: string,
  tokens: Map<string, RevealedShareToken>,
): ProfileAdminView {
  return {
    profileId: row.id,
    employeeId: row.employeeId,
    status: row.status,
    biography: row.biography,
    skills: row.skills,
    links: normaliseLinks(row.links),
    visibility: normaliseVisibility(row.visibility),
    directoryListing: row.directoryListing,
    cardProfileQr: row.cardProfileQr,
    passwordProtected: Boolean(row.passwordHash),
    link: linkView(row, base, tokens),
    publishedAt: row.publishedAt,
    unpublishedAt: row.unpublishedAt,
    revokedAt: row.revokedAt,
    updatedAt: row.updatedAt,
  };
}

export async function getProfileByEmployeeId(employeeId: string): Promise<ProfileRow | null> {
  const [row] = await getDb()
    .select()
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, employeeId))
    .limit(1);

  return row ?? null;
}

export async function getProfileAdminView(employeeId: string): Promise<ProfileAdminView> {
  const row = await ensureProfile(employeeId);
  return buildProfileAdminView(
    row,
    await publicBaseUrl(),
    await revealShareTokens([row.activeTokenId]),
  );
}

/**
 * The same view, without creating a row. An admin merely opening an employee record must not leave
 * a half-empty profile behind on the roster; the first write creates it.
 */
export async function peekProfileAdminView(employeeId: string): Promise<ProfileAdminView | null> {
  const row = await getProfileByEmployeeId(employeeId);
  if (!row) return null;

  return buildProfileAdminView(
    row,
    await publicBaseUrl(),
    await revealShareTokens([row.activeTokenId]),
  );
}

/** One profile plus the person behind it — the row the public-profile management list shows. */
export type ProfileRosterRow = ProfileAdminView & {
  employeeCode: string;
  employeeName: string;
  employeeStatus: "active" | "inactive";
  departmentName: string | null;
  photoUrl: string | null;
};

/**
 * Every profile the roster has, whoever is missing one simply never appears. The links are opened
 * in one batch so a company-sized list costs a query, not a query per employee.
 */
export async function listProfileAdminViews(): Promise<ProfileRosterRow[]> {
  const rows = await getDb()
    .select({
      profile: employeePublicProfiles,
      employeeCode: employees.employeeCode,
      employeeName: employees.fullName,
      employeeStatus: employees.status,
      departmentName: departments.name,
      photoUrl: employees.photoUrl,
    })
    .from(employeePublicProfiles)
    .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .orderBy(asc(employees.fullName));

  const base = await publicBaseUrl();
  const tokens = await revealShareTokens(rows.map((row) => row.profile.activeTokenId));

  return rows.map((row) => ({
    ...buildProfileAdminView(row.profile, base, tokens),
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    employeeStatus: row.employeeStatus,
    departmentName: row.departmentName,
    photoUrl: row.photoUrl,
  }));
}

export type ProfileDetailsInput = {
  biography: string | null;
  skills: string[];
  links: { label: string; url: string }[];
};

export async function saveProfileDetails(
  employeeId: string,
  adminId: string,
  details: ProfileDetailsInput,
): Promise<void> {
  const row = await ensureProfile(employeeId);

  await getDb()
    .update(employeePublicProfiles)
    .set({
      biography: details.biography,
      skills: details.skills,
      links: details.links,
      updatedAt: new Date(),
    })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.updated",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: "Public profile details saved.",
    details: {
      employeeId,
      biography: details.biography !== null,
      skills: details.skills.length,
      links: details.links.length,
    },
  });
}

export async function saveProfileVisibility(
  employeeId: string,
  adminId: string,
  visibility: Record<PublicProfileField, boolean>,
): Promise<void> {
  const row = await ensureProfile(employeeId);
  const safe = { ...DEFAULT_PROFILE_VISIBILITY, ...visibility };

  await getDb()
    .update(employeePublicProfiles)
    .set({ visibility: safe, updatedAt: new Date() })
    .where(eq(employeePublicProfiles.id, row.id));

  const off = PUBLIC_PROFILE_FIELDS.filter((field) => !safe[field]);
  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.visibility_changed",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary:
      off.length === 0
        ? "All public profile fields marked visible."
        : `Public profile fields hidden: ${off.join(", ")}.`,
    details: { employeeId, visibility: safe },
  });
}

/**
 * Mints a link for a profile that has none, or replaces the one it has. The old row is retired
 * first, so a rotated URL stops resolving in the same step; if the pointer update somehow fails,
 * the orphaned row is referenced by nothing and simply never resolves.
 */
async function attachNewLink(row: ProfileRow): Promise<string> {
  const created = await createShareToken("profile");
  await retireShareToken(row.activeTokenId);

  await getDb()
    .update(employeePublicProfiles)
    .set({ activeTokenId: created.id, updatedAt: new Date() })
    .where(eq(employeePublicProfiles.id, row.id));

  return created.token;
}

export type PublishOutcome = { url: string; linkCreated: boolean };

/**
 * Publishing is the only thing that makes a link resolvable, and a profile with no link at all
 * would be a dead button — so publishing mints one when it has to.
 */
export async function publishProfile(employeeId: string, adminId: string): Promise<PublishOutcome> {
  const row = await ensureProfile(employeeId);
  const now = new Date();

  let token: string | null = row.activeTokenId ? await revealShareToken(row.activeTokenId) : null;
  let linkCreated = false;

  if (token === null) {
    token = await attachNewLink(row);
    linkCreated = true;
  }

  await getDb()
    .update(employeePublicProfiles)
    .set({
      status: "published",
      publishedAt: now,
      unpublishedAt: null,
      revokedAt: null,
      updatedAt: now,
    })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.published",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: linkCreated
      ? "Public profile published with a newly generated link."
      : "Public profile published.",
    details: { employeeId, linkCreated },
  });

  return { url: profileUrl(await publicBaseUrl(), token), linkCreated };
}

/**
 * Unpublishing keeps the link and the content but stops public access immediately, which is what
 * makes "publish again later" a real option rather than a new share.
 */
export async function unpublishProfile(employeeId: string, adminId: string): Promise<void> {
  const row = await ensureProfile(employeeId);
  const now = new Date();

  await getDb()
    .update(employeePublicProfiles)
    .set({ status: "draft", unpublishedAt: now, revokedAt: null, updatedAt: now })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.unpublished",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: "Public profile unpublished. The share link no longer opens.",
    details: { employeeId },
  });
}

export async function revokeProfileLink(employeeId: string, adminId: string): Promise<boolean> {
  const row = await ensureProfile(employeeId);
  const now = new Date();
  const hadLink = row.activeTokenId !== null;

  await retireShareToken(row.activeTokenId);
  await getDb()
    .update(employeePublicProfiles)
    .set({
      status: "revoked",
      activeTokenId: null,
      revokedAt: now,
      unpublishedAt: null,
      updatedAt: now,
    })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.link_revoked",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: hadLink
      ? "Public profile link revoked."
      : "Public profile marked revoked; it had no link to revoke.",
    details: { employeeId, hadLink },
  });

  return hadLink;
}

/**
 * A fresh URL, with the old one retired in the same step. A revoked profile does not silently
 * become public again: it comes back as a draft holding a new link, and publishing stays the
 * admin's decision.
 */
export async function regenerateProfileLink(
  employeeId: string,
  adminId: string,
): Promise<{ url: string; status: ProfileStatus }> {
  const row = await ensureProfile(employeeId);
  const token = await attachNewLink(row);

  // Coming from `revoked`, the old URL is gone by revocation and the new one is not live until
  // published; from `published` the swap keeps the page reachable at its new address.
  const status: ProfileStatus = row.status === "published" ? "published" : "draft";
  if (row.status === "revoked") {
    await getDb()
      .update(employeePublicProfiles)
      .set({ status, revokedAt: null, updatedAt: new Date() })
      .where(eq(employeePublicProfiles.id, row.id));
  }

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.link_regenerated",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary:
      status === "published"
        ? "Public profile link regenerated; the previous URL stopped working."
        : "Public profile link generated. The profile stays unpublished until it is published.",
    details: { employeeId, status },
  });

  return { url: profileUrl(await publicBaseUrl(), token), status };
}

export async function setProfilePassword(
  employeeId: string,
  adminId: string,
  password: string | null,
): Promise<void> {
  const row = await ensureProfile(employeeId);

  await getDb()
    .update(employeePublicProfiles)
    .set({
      passwordHash: password ? await hashPassword(password) : null,
      updatedAt: new Date(),
    })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.password_changed",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: password
      ? "Shared-link password set for this public profile."
      : "Shared-link password removed from this public profile.",
    details: { employeeId, protected: Boolean(password) },
  });
}

export async function setDirectoryListing(
  employeeId: string,
  adminId: string,
  enabled: boolean,
): Promise<void> {
  const row = await ensureProfile(employeeId);

  await getDb()
    .update(employeePublicProfiles)
    .set({ directoryListing: enabled, updatedAt: new Date() })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_directory",
    action: enabled ? "directory.listing_enabled" : "directory.listing_disabled",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: enabled
      ? "Employee approved for the public directory."
      : "Employee removed from the public directory.",
    details: { employeeId },
  });
}

export async function setCardProfileQr(
  employeeId: string,
  adminId: string,
  enabled: boolean,
): Promise<void> {
  const row = await ensureProfile(employeeId);

  await getDb()
    .update(employeePublicProfiles)
    .set({ cardProfileQr: enabled, updatedAt: new Date() })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.card_qr_changed",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: enabled
      ? "Public profile QR enabled on this employee's card."
      : "Public profile QR removed from this employee's card.",
    details: { employeeId, enabled },
  });
}

/**
 * Deactivating an employee hides them from the public side by default: the directory drops them
 * because it only lists active staff, and their page is unpublished here. An admin who wants a
 * retired employee's page to stay reachable republishes it deliberately — the record itself is
 * never touched.
 */
export async function hideEmployeeFromPublic(employeeId: string, adminId: string): Promise<void> {
  const row = await getProfileByEmployeeId(employeeId);
  if (!row || row.status === "draft") return;

  const now = new Date();
  await getDb()
    .update(employeePublicProfiles)
    .set({
      status: "draft",
      directoryListing: false,
      unpublishedAt: now,
      updatedAt: now,
    })
    .where(eq(employeePublicProfiles.id, row.id));

  await recordAudit({
    adminId,
    category: "public_profile",
    action: "profile.hidden_on_deactivation",
    entityType: "employee_public_profile",
    entityId: row.id,
    summary: "Employee deactivated: public profile unpublished and directory listing removed.",
    details: { employeeId },
  });
}

/**
 * The single question a public request has to answer: does this secret belong to a published
 * profile that is still pointed at it? Nothing else in the application is consulted, so a private
 * field cannot reach a visitor through this path.
 */
export type PublicProfileAccess =
  | { kind: "unavailable" }
  | { kind: "locked"; tokenId: string; profileId: string }
  | { kind: "ok"; tokenId: string; profileId: string };

export async function resolvePublicProfile(token: string): Promise<PublicProfileAccess> {
  const share = await findLiveShareToken("profile", token);
  if (!share) return { kind: "unavailable" };

  const [row] = await getDb()
    .select()
    .from(employeePublicProfiles)
    .where(
      and(
        eq(employeePublicProfiles.activeTokenId, share.id),
        eq(employeePublicProfiles.status, "published"),
      ),
    )
    .limit(1);

  if (!row) return { kind: "unavailable" };

  const epoch = shareEpoch(row.passwordHash);
  if (epoch === null) return { kind: "ok", tokenId: share.id, profileId: row.id };

  if (await hasShareAccess(shareRef("profile", share.id, epoch))) {
    return { kind: "ok", tokenId: share.id, profileId: row.id };
  }

  return { kind: "locked", tokenId: share.id, profileId: row.id };
}
