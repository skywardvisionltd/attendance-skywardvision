import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { getDb, runInTransaction } from "@/db/client";
import { departments, employeePublicProfiles, employeeSlugs, employees } from "@/db/schema";
import { hasShareAccess, shareEpoch, shareRef } from "@/lib/share-access";
import { employeePath, employeeUrl, profileUrl, publicBaseUrl } from "@/lib/public-url";
import { activeEmployeeSlug, ensureEmployeeSlug, setEmployeeSlug } from "@/server/slugs";
import {
  createShareToken,
  findLiveShareToken,
  revealShareToken,
  revealShareTokens,
  type RevealedShareToken,
} from "@/server/share-tokens";
import { hashPassword } from "@/lib/password";
import {
  DEFAULT_PROFILE_VISIBILITY,
  profileVisibilitySchema,
  type PublicProfileField,
} from "@/server/validation";

export type ProfileStatus = "draft" | "published" | "revoked";

export type ProfileLinkState = "live" | "none" | "unreadable";

/** Everything the admin screen needs about one profile, minus the link secret itself. */
export type ProfileAdminView = {
  profileId: string;
  employeeId: string;
  status: ProfileStatus;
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
  /**
   * The readable `/employee/<slug>` address, which is the one handed out by default now. It is not
   * a secret, so unlike `link` it is safe to show in a roster. It is `null` when no address has been
   * assigned, and when the link behind it is gone: a revoked profile's address resolves nowhere, so
   * there is nothing worth copying.
   */
  address: { slug: string; path: string; url: string } | null;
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
  slug: string | null,
): ProfileAdminView {
  const link = linkView(row, base, tokens);

  return {
    profileId: row.id,
    employeeId: row.employeeId,
    status: row.status,
    visibility: normaliseVisibility(row.visibility),
    directoryListing: row.directoryListing,
    cardProfileQr: row.cardProfileQr,
    passwordProtected: Boolean(row.passwordHash),
    link,
    // The readable address is a front door onto the link row, not a credential of its own: revoke
    // the link and the page behind the address stops resolving, so the roster offers nothing.
    address:
      slug && link.state !== "none"
        ? { slug, path: employeePath(slug), url: employeeUrl(base, slug) }
        : null,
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
    await activeEmployeeSlug(employeeId),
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
    await activeEmployeeSlug(employeeId),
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
      // `employee_slugs_one_active_per_employee` keeps this to at most one row per person.
      slug: employeeSlugs.slug,
    })
    .from(employeePublicProfiles)
    .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .leftJoin(
      employeeSlugs,
      and(eq(employeeSlugs.employeeId, employees.id), isNull(employeeSlugs.retiredAt)),
    )
    // The same order the public directory uses, so the roster and the listing people see agree.
    .orderBy(sql`length(${employees.employeeCode})`, asc(employees.employeeCode));

  const base = await publicBaseUrl();
  const tokens = await revealShareTokens(rows.map((row) => row.profile.activeTokenId));

  return rows.map((row) => ({
    ...buildProfileAdminView(row.profile, base, tokens, row.slug),
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    employeeStatus: row.employeeStatus,
    departmentName: row.departmentName,
    photoUrl: row.photoUrl,
  }));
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
}

/**
 * Mints a link for a profile that has none, or replaces the one it has. The pointer swap and the
 * retirement of the old row run as one transaction, so a crash between them can never leave the
 * profile pointing at a retired link; if the token was minted but the swap never ran, the orphaned
 * row is referenced by nothing and simply never resolves.
 */
async function attachNewLink(row: ProfileRow): Promise<string> {
  const created = await createShareToken("profile");

  await runInTransaction([
    {
      text: "UPDATE employee_public_profiles SET active_token_id = $1, updated_at = now() WHERE id = $2",
      params: [created.id, row.id],
    },
    ...(row.activeTokenId
      ? [
          {
            text: "UPDATE share_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL",
            params: [row.activeTokenId],
          },
        ]
      : []),
  ]);

  return created.token;
}

export type PublishOutcome = { url: string; linkCreated: boolean };

/**
 * Publishing is the only thing that makes a link resolvable, and a profile with no link at all
 * would be a dead button — so publishing mints one when it has to.
 */
export async function publishProfile(employeeId: string): Promise<PublishOutcome> {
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

  return { url: profileUrl(await publicBaseUrl(), token), linkCreated };
}

/**
 * Unpublishing keeps the link and the content but stops public access immediately, which is what
 * makes "publish again later" a real option rather than a new share.
 */
export async function unpublishProfile(employeeId: string): Promise<void> {
  const row = await ensureProfile(employeeId);
  const now = new Date();

  await getDb()
    .update(employeePublicProfiles)
    .set({ status: "draft", unpublishedAt: now, revokedAt: null, updatedAt: now })
    .where(eq(employeePublicProfiles.id, row.id));
}

export async function revokeProfileLink(employeeId: string): Promise<boolean> {
  const row = await ensureProfile(employeeId);
  const now = new Date();
  const hadLink = row.activeTokenId !== null;

  await runInTransaction([
    {
      text: `UPDATE employee_public_profiles
             SET status = 'revoked', active_token_id = NULL, revoked_at = $1,
                 unpublished_at = NULL, updated_at = $1
             WHERE id = $2`,
      params: [now.toISOString(), row.id],
    },
    ...(hadLink
      ? [
          {
            text: "UPDATE share_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL",
            params: [row.activeTokenId],
          },
        ]
      : []),
  ]);

  return hadLink;
}

/**
 * A fresh URL, with the old one retired in the same step. A revoked profile does not silently
 * become public again: it comes back as a draft holding a new link, and publishing stays the
 * admin's decision.
 */
export async function regenerateProfileLink(employeeId: string): Promise<{ url: string; status: ProfileStatus }> {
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
}

export type AddressEditResult = { ok: true; slug: string } | { ok: false; message: string };

/**
 * Points an employee's readable address wherever the administrator typed. The old address is
 * retired rather than dropped, so a card or message already carrying it still arrives here.
 *
 * A slug is not a secret, so it is the one public-facing value this screen is willing to echo back
 * in a confirmation message.
 */
export async function setProfileAddress(
  employeeId: string,
  adminId: string,
  requested: string,
): Promise<AddressEditResult> {
  await ensureProfile(employeeId);

  const result = await setEmployeeSlug(employeeId, requested);
  if (!result.ok) return { ok: false, message: result.message };

  return { ok: true, slug: result.slug };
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
}

/**
 * New active employees belong on the public side from the moment they exist: they get a readable
 * address, a published profile and a directory listing. The directory itself still decides what a
 * visitor sees from the visibility switches, and an admin can take any of this back afterwards.
 */
export async function listEmployeePublicly(
  employeeId: string,
  fullName: string,
  adminId: string,
): Promise<void> {
  await ensureEmployeeSlug(employeeId, fullName);

  const row = await getProfileByEmployeeId(employeeId);
  if (!row || row.status !== "published") {
    await publishProfile(employeeId);
  }

  const current = await getProfileByEmployeeId(employeeId);
  if (!current?.directoryListing) {
    await setDirectoryListing(employeeId, adminId, true);
  }
}

/**
 * Deactivating an employee hides them from the public side by default: the directory drops them
 * because it only lists active staff, and their page is unpublished here. An admin who wants a
 * retired employee's page to stay reachable republishes it deliberately — the record itself is
 * never touched.
 */
export async function hideEmployeeFromPublic(employeeId: string): Promise<void> {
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
