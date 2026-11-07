import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { directorySettings, employeePublicProfiles } from "@/db/schema";
import { verifyPassword } from "@/lib/password";
import { shareEpoch, shareRef } from "@/lib/share-access";
import { directoryPath, profilePath } from "@/lib/public-url";
import { revealShareToken, type ShareKind } from "@/server/share-tokens";

/**
 * Which share a password form is answering for: the id of its token row, never the secret in the
 * URL. A visitor already holds the URL, and a wrong guess posted against a reference proves nothing
 * about whether a link resolves — unlike one that carries the link itself.
 */
export function shareReference(kind: ShareKind, tokenId: string): string {
  return `${kind}:${tokenId}`;
}

export type ShareReference = { kind: ShareKind; tokenId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseShareReference(raw: string): ShareReference | null {
  const [kind, tokenId] = raw.split(":");
  if (kind !== "profile" && kind !== "directory") return null;
  if (!tokenId || !UUID.test(tokenId)) return null;
  return { kind, tokenId };
}

/** The gate in force on a share, plus where a visitor who passes it belongs. */
export type ShareGate = {
  passwordHash: string | null;
  path: string;
};

/**
 * `null` means the reference addresses nothing open: the pointer moved on, the profile was
 * unpublished, or the directory is switched off. The row is read by its own pointer rather than by
 * anything the form claimed, so the gate cannot be aimed at a different employee.
 */
export async function shareGate(reference: ShareReference): Promise<ShareGate | null> {
  const gate =
    reference.kind === "profile"
      ? await profileGate(reference.tokenId)
      : await directoryGate(reference.tokenId);

  if (!gate) return null;

  // The address is rebuilt from the stored link, so a posted path never decides where anyone goes.
  const token = await revealShareToken(reference.tokenId);
  if (!token) return null;

  return {
    passwordHash: gate.passwordHash,
    path: reference.kind === "profile" ? profilePath(token) : directoryPath(token),
  };
}

async function profileGate(tokenId: string): Promise<{ passwordHash: string | null } | null> {
  const [row] = await getDb()
    .select({
      passwordHash: employeePublicProfiles.passwordHash,
      status: employeePublicProfiles.status,
    })
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.activeTokenId, tokenId))
    .limit(1);

  // An unpublished profile has nothing to unlock, and a grant earned now would only sit around
  // waiting for the page to come back on its own.
  if (!row || row.status !== "published") return null;
  return { passwordHash: row.passwordHash };
}

async function directoryGate(tokenId: string): Promise<{ passwordHash: string | null } | null> {
  const [row] = await getDb()
    .select({
      passwordHash: directorySettings.passwordHash,
      enabled: directorySettings.enabled,
      activeTokenId: directorySettings.activeTokenId,
    })
    .from(directorySettings)
    .where(eq(directorySettings.id, 1))
    .limit(1);

  if (!row || !row.enabled || row.activeTokenId !== tokenId) return null;
  return { passwordHash: row.passwordHash };
}

/**
 * Checks a typed password against the gate it was asked for and returns what to write into the
 * unlock cookie. A share with no gate reports the same failure as a wrong password: both mean this
 * page has nothing to open, and saying so differently would only help whoever is probing.
 */
export async function verifySharePassword(
  reference: ShareReference,
  password: string,
): Promise<{ grantRef: string; path: string } | null> {
  const gate = await shareGate(reference);
  if (!gate?.passwordHash) return null;

  if (!(await verifyPassword(password, gate.passwordHash))) return null;

  return {
    grantRef: shareRef(reference.kind, reference.tokenId, shareEpoch(gate.passwordHash)),
    path: gate.path,
  };
}
