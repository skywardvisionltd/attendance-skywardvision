/**
 * The QA harnesses borrow the real published profile and the real directory switch, so they have to
 * hand back what they found. `capturePublicState` is taken before a fixture writes anything and
 * `restorePublicState` runs in the harness's teardown: content, field approvals, the listing flags,
 * the shared password, whether a link existed, and the directory's own switch.
 *
 * One thing cannot come back exactly: a token that a run revoked stays revoked, so restoring a
 * profile that was published mints a new address. That is revocation working, not a bug — and the
 * note is returned so the harness prints it instead of pretending nothing moved.
 *
 * Loaded by `.mts` harnesses, so nothing here uses top-level await.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

async function modules() {
  const [{ eq }, { getDb }, schema, profiles, directory] = await Promise.all([
    import("drizzle-orm"),
    import("@/db/client"),
    import("@/db/schema"),
    import("@/server/profiles"),
    import("@/server/directory"),
  ]);
  return { eq, getDb, schema, profiles, directory };
}

type ProfileRow = Awaited<ReturnType<typeof import("@/server/profiles")["getProfileByEmployeeId"]>>;
type DirectoryRow = Awaited<ReturnType<typeof import("@/server/directory")["ensureDirectorySettings"]>>;

export type PublicState = {
  employeeId: string;
  profile: ProfileRow;
  directory: DirectoryRow | null;
};

export async function capturePublicState(employeeId: string): Promise<PublicState> {
  const { getDb, eq, schema, profiles } = await modules();
  const [dir] = await getDb().select().from(schema.directorySettings).where(eq(schema.directorySettings.id, 1)).limit(1);
  return { employeeId, profile: await profiles.getProfileByEmployeeId(employeeId), directory: dir ?? null };
}

function linksOf(stored: unknown): { label: string; url: string }[] {
  return Array.isArray(stored) ? (stored as { label: string; url: string }[]) : [];
}

/**
 * Puts the public side of one employee and the company directory back the way they were. Returns the
 * notes a harness should print: any address that had to be re-minted.
 */
export async function restorePublicState(state: PublicState, adminId: string): Promise<string[]> {
  const { eq, getDb, schema, profiles, directory } = await modules();
  const notes: string[] = [];
  const { employeeId } = state;

  if (state.profile) {
    const wanted = state.profile;
    const now = (await profiles.getProfileByEmployeeId(employeeId)) ?? wanted;

    await profiles.saveProfileDetails(employeeId, adminId, {
      biography: wanted.biography,
      skills: wanted.skills,
      links: linksOf(wanted.links),
    });
    await profiles.saveProfileVisibility(employeeId, adminId, profiles.normaliseVisibility(wanted.visibility));
    if (wanted.directoryListing !== now.directoryListing) {
      await profiles.setDirectoryListing(employeeId, adminId, wanted.directoryListing);
    }
    if (wanted.cardProfileQr !== now.cardProfileQr) {
      await profiles.setCardProfileQr(employeeId, adminId, wanted.cardProfileQr);
    }

    // The gate password is a hash on both sides, so it goes back without a plaintext in hand.
    if (wanted.passwordHash !== now.passwordHash) {
      await getDb()
        .update(schema.employeePublicProfiles)
        .set({ passwordHash: wanted.passwordHash, updatedAt: new Date() })
        .where(eq(schema.employeePublicProfiles.id, now.id));
    }

    if (wanted.status !== now.status) {
      if (wanted.status === "published") await profiles.publishProfile(employeeId, adminId);
      else if (wanted.status === "draft") await profiles.unpublishProfile(employeeId, adminId);
      else await profiles.revokeProfileLink(employeeId, adminId);
    }

    const after = await profiles.getProfileByEmployeeId(employeeId);
    if (wanted.activeTokenId && !after?.activeTokenId) {
      await profiles.publishProfile(employeeId, adminId);
      notes.push(`the profile of ${employeeId.slice(0, 8)} was published again on a new address (its old link was revoked during the run)`);
    } else if (wanted.status === "published" && after?.activeTokenId !== wanted.activeTokenId) {
      notes.push(`the profile of ${employeeId.slice(0, 8)} is published again; the address changed, the page did not`);
    }
  }

  if (state.directory) {
    const wanted = state.directory;
    const now = await directory.ensureDirectorySettings();

    if ((wanted.description ?? null) !== (now.description ?? null)) {
      await directory.saveDirectoryDescription(adminId, wanted.description);
    }
    if (wanted.passwordHash !== now.passwordHash) {
      await getDb()
        .update(schema.directorySettings)
        .set({ passwordHash: wanted.passwordHash, updatedAt: new Date() })
        .where(eq(schema.directorySettings.id, now.id));
    }
    if (wanted.enabled !== now.enabled) {
      if (wanted.enabled) await directory.enableDirectory(adminId);
      else await directory.disableDirectory(adminId);
    }

    const after = await directory.ensureDirectorySettings();
    if (wanted.activeTokenId && !after.activeTokenId) {
      await directory.regenerateDirectoryLink(adminId);
      if (wanted.enabled) await directory.enableDirectory(adminId);
      notes.push("the directory got a fresh address; its old link had been revoked during the run");
    } else if (wanted.enabled && after.activeTokenId !== wanted.activeTokenId) {
      notes.push("the directory is open again on a new address");
    }
  }

  return notes;
}
