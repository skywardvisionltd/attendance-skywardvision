import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Sealing for the one kind of data in this portal that can never be recovered by re-issuing it: an
 * employee's face template. A wrong QR is printed again; a leaked biometric belongs to a person for
 * the rest of their life, which is why this key is separate from `QR_CREDENTIAL_KEY` and
 * `SHARE_TOKEN_KEY` on purpose — losing or rotating one of the three must not quietly affect the
 * others.
 *
 * The template is sealed before it is stored and opened only inside the server process that runs a
 * match. Nothing here is ever called on behalf of a browser: an opened template must not be able to
 * reach a client payload, a public page, or a log line.
 */
const KEY_BYTES = 32; // AES-256.

function encryptionKey(): Buffer {
  const raw = process.env.FACE_TEMPLATE_KEY?.trim();
  if (!raw) {
    throw new Error(
      "FACE_TEMPLATE_KEY is not set. Run `npm run face:key` to add one to .env.local — it seals face templates at rest.",
    );
  }

  const asHex = /^[\da-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : null;
  const key = asHex ?? Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `FACE_TEMPLATE_KEY must be 32 bytes (64 hex characters or 44 base64 characters); received ${key.length}.`,
    );
  }
  return key;
}

export type SealedFaceTemplate = {
  ciphertext: string;
  iv: string;
  tag: string;
};

/** AES-256-GCM. The auth tag is what makes a tampered template fail instead of matching wrongly. */
export function sealFaceTemplate(plaintext: string): SealedFaceTemplate {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

/** Throws if the row was altered or sealed under a different key — never returns partial data. */
export function openFaceTemplate(sealed: SealedFaceTemplate): string {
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
