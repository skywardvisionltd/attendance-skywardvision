import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A share link can be opened by anyone who has the complete URL, so the optional password gate
 * needs a way to remember that this browser already passed it. The cookie says nothing about who is
 * looking: it carries only which link was unlocked and until when, signed the same way the admin
 * session is, and it is never written by anything but a verified password.
 */
export const SHARE_COOKIE = "sv_share";
const GRANT_MAX_AGE_SECONDS = 60 * 60 * 8;

type GrantPayload = {
  /**
   * `profile:<token row id>:<password epoch>` — ids and a hash suffix, never the public secret or
   * the password. Carrying the epoch means changing or removing the gate stops old cookies from
   * opening the link, without anything having to be re-checked against a stored value.
   */
  ref: string;
  expiresAt: number;
};

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) {
    throw new Error(
      "AUTH_SECRET is not set. Add it to .env.local — it signs the share-link unlock cookie.",
    );
  }
  return value;
}

function sign(body: string): string {
  return createHmac("sha256", secret()).update(body).digest("base64url");
}

/**
 * Which link was unlocked, and for which version of its password. `epoch` is the tail of the
 * stored hash; pass `null` when the share has no gate.
 */
export function shareRef(kind: "profile" | "directory", tokenId: string, epoch: string | null): string {
  return `${kind}:${tokenId}:${epoch ?? "open"}`;
}

/** A stable, non-secret fingerprint of the gate in force, so changing it logs shared links out. */
export function shareEpoch(passwordHash: string | null): string | null {
  return passwordHash ? passwordHash.slice(-8) : null;
}

function seal(payload: GrantPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function unseal(token: string): GrantPayload | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;

  const expected = Buffer.from(sign(body));
  const provided = Buffer.from(signature);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as GrantPayload;
    if (typeof payload.ref !== "string" || payload.expiresAt < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function grantShareAccess(ref: string): Promise<void> {
  const store = await cookies();
  store.set(SHARE_COOKIE, seal({ ref, expiresAt: Date.now() + GRANT_MAX_AGE_SECONDS * 1000 }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: GRANT_MAX_AGE_SECONDS,
  });
}

export async function clearShareAccess(): Promise<void> {
  const store = await cookies();
  store.delete(SHARE_COOKIE);
}

/** True when this browser already unlocked exactly this link. */
export async function hasShareAccess(ref: string): Promise<boolean> {
  await connection();
  const store = await cookies();
  const token = store.get(SHARE_COOKIE)?.value;
  if (!token) return false;

  const grant = unseal(token);
  return grant !== null && grant.ref === ref;
}
