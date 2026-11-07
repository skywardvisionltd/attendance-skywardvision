import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

/**
 * A scanned QR carries nothing but this prefix and the employee's opaque token — no name, code,
 * contact detail or database identifier. The prefix only lets the scanner tell our credentials
 * apart from a random QR it was pointed at.
 */
const PAYLOAD_PREFIX = "skyward-attendance:v1:";

/**
 * 256 bits per credential. Cards issued before this raise carry 192-bit tokens and still scan —
 * `readQrPayload` accepts both lengths, so nothing that is already printed stops working.
 */
const TOKEN_BYTES = 32;
const KEY_BYTES = 32; // AES-256.

function encryptionKey(): Buffer {
  const raw = process.env.QR_CREDENTIAL_KEY?.trim();
  if (!raw) {
    throw new Error(
      "QR_CREDENTIAL_KEY is not set. Run `npm run qr:key` to add one to .env.local — it seals QR credential tokens at rest.",
    );
  }

  const asHex = /^[\da-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : null;
  const key = asHex ?? Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `QR_CREDENTIAL_KEY must be 32 bytes (64 hex characters or 44 base64 characters); received ${key.length}.`,
    );
  }
  return key;
}

export function generateQrToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

/** The lookup verifier stored beside each credential. One-way, so a table read is not a key read. */
export function hashQrToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

export type SealedQrToken = {
  ciphertext: string;
  iv: string;
  tag: string;
};

/**
 * AES-256-GCM sealing, kept only so an already-issued QR can be redrawn without asking the
 * employee to rescan. Scanning never needs it: the hash alone identifies a credential.
 */
export function sealQrToken(token: string): SealedQrToken {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function openQrToken(sealed: SealedQrToken): string {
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

export function buildQrPayload(token: string): string {
  return `${PAYLOAD_PREFIX}${token}`;
}

/** Returns the token from a payload we issued, or null for anything else — never throws. */
export function readQrPayload(scanned: string): string | null {
  const value = typeof scanned === "string" ? scanned.trim() : "";
  if (!value.startsWith(PAYLOAD_PREFIX)) return null;

  const token = value.slice(PAYLOAD_PREFIX.length);
  // base64url of 32 bytes (43 characters), or of the 24 bytes credentials issued before that raise.
  if (!/^[A-Za-z0-9_-]{43}$|^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  return token;
}
