import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "sv_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

type SessionPayload = {
  adminId: string;
  expiresAt: number;
  /**
   * The admin's `session_version` when the cookie was issued. Credentials changing bumps the
   * stored version, so every cookie sealed before that moment stops matching and dies.
   */
  ver: number;
};

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) {
    throw new Error(
      "AUTH_SECRET is not set. Add it to .env.local — it signs the admin session cookie.",
    );
  }
  return value;
}

function sign(body: string): string {
  return createHmac("sha256", secret()).update(body).digest("base64url");
}

function seal(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function unseal(token: string): SessionPayload | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;

  const expected = Buffer.from(sign(body));
  const provided = Buffer.from(signature);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as SessionPayload;
    if (typeof payload.adminId !== "string" || payload.expiresAt < Date.now()) return null;
    // Cookies sealed before the version existed carried nothing; they read as version 0.
    return { ...payload, ver: typeof payload.ver === "number" ? payload.ver : 0 };
  } catch {
    return null;
  }
}

export async function createSession(adminId: string, ver = 0): Promise<void> {
  const store = await cookies();
  store.set(
    SESSION_COOKIE,
    seal({ adminId, expiresAt: Date.now() + SESSION_MAX_AGE_SECONDS * 1000, ver }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    },
  );
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export async function readSession(): Promise<SessionPayload | null> {
  // The seal is checked against the current clock, so this can never be prerendered.
  await connection();
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return unseal(token);
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}
