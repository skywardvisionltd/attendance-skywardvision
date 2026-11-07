import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

/**
 * Share tokens are the only thing standing between a stranger and an employee's profile, so they
 * carry 256 bits and nothing else: no employee id, no code, no name, and no relationship at all to
 * the attendance QR credential. A profile link can therefore be handed out without ever exposing
 * the code that records attendance.
 */
const TOKEN_BYTES = 32; // 256 bits of entropy per link.
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/; // base64url of 32 bytes.
const KEY_BYTES = 32; // AES-256.

/**
 * Deliberately not `QR_CREDENTIAL_KEY`: rotating the key that seals share links must not
 * invalidate the attendance credentials stored beside them.
 */
function encryptionKey(): Buffer {
  const raw = process.env.SHARE_TOKEN_KEY?.trim();
  if (!raw) {
    throw new Error(
      "SHARE_TOKEN_KEY is not set. Run `npm run share:key` to add one to .env.local — it seals share-link tokens at rest.",
    );
  }

  const asHex = /^[\da-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : null;
  const key = asHex ?? Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `SHARE_TOKEN_KEY must be 32 bytes (64 hex characters or 44 base64 characters); received ${key.length}.`,
    );
  }
  return key;
}

export function generateShareToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

/** The lookup verifier a public request is matched against. One-way, so a table read is not a key read. */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

/** Cheap shape check before hashing, so a random path segment never reaches the database as a query. */
export function isShareToken(value: string | undefined): value is string {
  return typeof value === "string" && TOKEN_SHAPE.test(value);
}

export type SealedShareToken = {
  ciphertext: string;
  iv: string;
  tag: string;
};

/**
 * AES-256-GCM sealing, kept only so the admin can copy an already-issued link again without
 * minting a second one. Every public request is resolved from the hash alone.
 */
export function sealShareToken(token: string): SealedShareToken {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function openShareToken(sealed: SealedShareToken): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(sealed.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(sealed.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
