import "server-only";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { admins } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/password";
import { recordAudit } from "@/server/audit";
import type { FieldErrors } from "@/server/validation";
import type { AccountInput, PasswordChangeInput } from "@/server/validation";

export type AccountResult =
  | { ok: true; sessionVersion: number }
  | { ok: false; errors: FieldErrors; message?: string };

const takenMessage = (field: string) => `Another administrator already uses that ${field}.`;

/** The stored hash for this admin, or null when the account no longer exists. */
async function readCredential(adminId: string) {
  const [row] = await getDb()
    .select({
      id: admins.id,
      username: admins.username,
      email: admins.email,
      fullName: admins.fullName,
      passwordHash: admins.passwordHash,
      sessionVersion: admins.sessionVersion,
    })
    .from(admins)
    .where(eq(admins.id, adminId))
    .limit(1);

  return row ?? null;
}

async function isTaken(field: "email" | "username", value: string, adminId: string) {
  const clash = await getDb()
    .select({ id: admins.id })
    .from(admins)
    .where(and(eq(admins[field], value), ne(admins.id, adminId)))
    .limit(1);

  return clash.length > 0;
}

/**
 * Username, display name and login email for the existing account. The row is updated in place —
 * an account change never inserts a second administrator.
 *
 * Changing the login email needs the current password because no verification email is sent:
 * in this architecture the password is the only proof the admin holds the account.
 */
export async function updateAccount(
  adminId: string,
  currentPassword: string,
  input: AccountInput,
): Promise<AccountResult> {
  const account = await readCredential(adminId);
  if (!account) return { ok: false, errors: { form: ["This administrator account no longer exists."] } };

  if (!(await verifyPassword(currentPassword, account.passwordHash))) {
    return { ok: false, errors: { currentPassword: ["Your current password did not match."] } };
  }

  const errors: FieldErrors = {};
  if (input.email !== account.email && (await isTaken("email", input.email, adminId))) {
    errors.email = [takenMessage("email")];
  }
  if (input.username !== account.username && (await isTaken("username", input.username, adminId))) {
    errors.username = [takenMessage("username")];
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  // Bumping the version invalidates every cookie sealed with the old credentials, this browser
  // included — the caller re-seals it immediately so the admin is not locked out mid-edit.
  const [updated] = await getDb()
    .update(admins)
    .set({
      username: input.username,
      fullName: input.fullName,
      email: input.email,
      sessionVersion: sql`${admins.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(admins.id, adminId))
    .returning({ sessionVersion: admins.sessionVersion });

  // Field names only. The login email is personal data and the username identifies the account;
  // neither belongs in a history row that other screens, exports and future integrations can read.
  const changed: string[] = [];
  if (input.email !== account.email) changed.push("login email");
  if (input.username !== account.username) changed.push("username");
  if (input.fullName !== account.fullName) changed.push("display name");

  await recordAudit({
    adminId,
    category: "admin_account",
    action: "account.updated",
    entityType: "admin",
    entityId: adminId,
    summary: changed.length > 0 ? `Administrator account updated: ${changed.join(", ")}.` : "Administrator account saved unchanged.",
    details: { fields: changed.length > 0 ? changed : ["none"] },
  });

  return { ok: true, sessionVersion: updated.sessionVersion };
}

/**
 * Replaces the password hash with a freshly derived one. Nothing about the old or new password
 * is written to the audit row, the response, or the logs.
 */
export async function changePassword(
  adminId: string,
  input: PasswordChangeInput,
): Promise<AccountResult> {
  const account = await readCredential(adminId);
  if (!account) return { ok: false, errors: { form: ["This administrator account no longer exists."] } };

  if (!(await verifyPassword(input.currentPassword, account.passwordHash))) {
    return { ok: false, errors: { currentPassword: ["Your current password did not match."] } };
  }

  if (input.newPassword === input.currentPassword) {
    return { ok: false, errors: { newPassword: ["Choose a password you have not used here before."] } };
  }

  const [updated] = await getDb()
    .update(admins)
    .set({
      passwordHash: await hashPassword(input.newPassword),
      sessionVersion: sql`${admins.sessionVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(admins.id, adminId))
    .returning({ sessionVersion: admins.sessionVersion });

  await recordAudit({
    adminId,
    category: "admin_account",
    action: "account.password_changed",
    entityType: "admin",
    entityId: adminId,
    summary: "Administrator password changed. Other sessions were signed out.",
    details: { sign_out_other_sessions: true },
  });

  return { ok: true, sessionVersion: updated.sessionVersion };
}

/** Account facts the settings screen shows; never the hash. */
export async function readAccountProfile(adminId: string) {
  const [row] = await getDb()
    .select({
      username: admins.username,
      email: admins.email,
      fullName: admins.fullName,
      lastLoginAt: admins.lastLoginAt,
      createdAt: admins.createdAt,
      updatedAt: admins.updatedAt,
    })
    .from(admins)
    .where(eq(admins.id, adminId))
    .limit(1);

  return row ?? null;
}
