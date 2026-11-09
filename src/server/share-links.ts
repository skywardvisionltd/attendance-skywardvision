import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { directorySettings, employeePublicProfiles } from "@/db/schema";
import { verifyPassword } from "@/lib/password";
import { hasShareAccess, shareEpoch, shareRef } from "@/lib/share-access";
import { directoryPath, employeePath, profilePath } from "@/lib/public-url";
import { activeEmployeeSlug } from "@/server/slugs";
import { revealShareToken, type ShareKind } from "@/server/share-tokens";

/**
 * Which share a password form is answering for: the id of its token row, never the secret in the
 * URL. A visitor already holds the URL, and a wrong guess posted against a reference proves nothing
 * about whether a link resolves — unlike one that carries the link itself.
 */
export function shareReference(
  kind: ShareKind,
  tokenId: string,
  surface: ShareSurface = "token",
): string {
  return surface === "token" ? `${kind}:${tokenId}` : `${kind}:${tokenId}:${READABLE_SURFACE}`;
}

/**
 * Which address rendered the form. One profile has two entrances — the private `/p/<token>` link and
 * the readable `/employee/<slug>` — and both are guarded by the same password, the same token row and
 * the same unlock cookie; only where a visitor who passes is *sent* differs. The surface travels
 * inside the reference this server minted, never as a path a posted form is free to name.
 */
export type ShareSurface = "token" | "readable";

export type ShareReference = { kind: ShareKind; tokenId: string; surface: ShareSurface };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const READABLE_SURFACE = "readable";

export function parseShareReference(raw: string): ShareReference | null {
  const parts = raw.split(":");
  if (parts.length < 2 || parts.length > 3) return null;

  const [kind, tokenId, surface] = parts;
  if (kind !== "profile" && kind !== "directory") return null;
  if (!tokenId || !UUID.test(tokenId)) return null;
  // A surface is either absent — the private link, exactly as it has always been — or this one word.
  if (surface !== undefined && surface !== READABLE_SURFACE) return null;

  return { kind, tokenId, surface: surface === READABLE_SURFACE ? "readable" : "token" };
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
  return reference.kind === "profile"
    ? profileShareGate(reference)
    : directoryShareGate(reference);
}

async function profileShareGate(reference: ShareReference): Promise<ShareGate | null> {
  const [row] = await getDb()
    .select({
      passwordHash: employeePublicProfiles.passwordHash,
      employeeId: employeePublicProfiles.employeeId,
      status: employeePublicProfiles.status,
    })
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.activeTokenId, reference.tokenId))
    .limit(1);

  // An unpublished profile has nothing to unlock, and a grant earned now would only sit around
  // waiting for the page to come back on its own.
  if (!row || row.status !== "published") return null;

  const path = await landingPath(reference, row.employeeId);
  if (!path) return null;

  return { passwordHash: row.passwordHash, path };
}

async function directoryShareGate(reference: ShareReference): Promise<ShareGate | null> {
  const row = await directoryRow();
  if (!row || !row.enabled || row.activeTokenId !== reference.tokenId) return null;

  const path = await landingPath(reference, null);
  if (!path) return null;

  return { passwordHash: row.passwordHash, path };
}

async function directoryRow(): Promise<{
  passwordHash: string | null;
  enabled: boolean;
  activeTokenId: string | null;
} | null> {
  const [row] = await getDb()
    .select({
      passwordHash: directorySettings.passwordHash,
      enabled: directorySettings.enabled,
      activeTokenId: directorySettings.activeTokenId,
    })
    .from(directorySettings)
    .where(eq(directorySettings.id, 1))
    .limit(1);

  return row ?? null;
}

/**
 * Where a visitor who passes this gate belongs, decided from the stored rows and from the surface
 * this server stamped into the reference — never from anything the form posted.
 *
 * A readable reference is answered from the readable rows alone: the sealed secret is never opened,
 * so a visitor who only ever held `/employee/<slug>` or `/` is not handed a token address they were
 * never given. `null` means there is no address to land on — the employee has lost every slug — so
 * the reference can no longer be honoured and the password is refused like any other dead one.
 */
async function landingPath(
  reference: ShareReference,
  employeeId: string | null,
): Promise<string | null> {
  if (reference.surface === "readable") {
    if (reference.kind === "directory") return "/";

    const slug = employeeId ? await activeEmployeeSlug(employeeId) : null;
    return slug ? employeePath(slug) : null;
  }

  const token = await revealShareToken(reference.tokenId);
  if (!token) return null;

  return reference.kind === "profile" ? profilePath(token) : directoryPath(token);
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
    // Keyed by the token row and the hash epoch only, never by the surface: one grant opens both
    // entrances to a share, and expires exactly when the other one would.
    grantRef: shareRef(reference.kind, reference.tokenId, shareEpoch(gate.passwordHash)),
    path: gate.path,
  };
}

/**
 * What a readable address makes of the gate on its own row. `open` covers both the share that has no
 * password and the browser that already passed one: the unlock cookie is keyed by the token row plus
 * the hash epoch, so a grant earned at either entrance opens both, for the same eight hours.
 * `unavailable` is a password with no live share row left to answer it — nothing can open it.
 */
export type ReadableGate =
  | { kind: "open" }
  | { kind: "locked"; reference: string }
  | { kind: "unavailable" };

/** The gate in front of `/employee/<slug>`, for the profile row that slug resolved to. */
export async function readableProfileGate(
  tokenId: string | null,
  passwordHash: string | null,
): Promise<ReadableGate> {
  const epoch = shareEpoch(passwordHash);
  if (epoch === null) return { kind: "open" };
  if (!tokenId) return { kind: "unavailable" };

  if (await hasShareAccess(shareRef("profile", tokenId, epoch))) return { kind: "open" };

  return { kind: "locked", reference: shareReference("profile", tokenId, "readable") };
}

/**
 * The same question for the directory-wide password, which guards the site root as well as the
 * private `/directory/<token>` address.
 */
export async function readableDirectoryGate(): Promise<ReadableGate> {
  const row = await directoryRow();
  if (!row?.enabled) return { kind: "unavailable" };

  const epoch = shareEpoch(row.passwordHash);
  if (epoch === null) return { kind: "open" };
  if (!row.activeTokenId) return { kind: "unavailable" };

  if (await hasShareAccess(shareRef("directory", row.activeTokenId, epoch))) return { kind: "open" };

  return {
    kind: "locked",
    reference: shareReference("directory", row.activeTokenId, "readable"),
  };
}
