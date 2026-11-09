import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { admins } from "@/db/schema";
import { verifyPassword } from "@/lib/password";
import {
  clearAttempts,
  formatRetryAfter,
  recordFailedAttempt,
  retryAfterMs,
} from "@/lib/login-throttle";
import { logWarn } from "@/server/log";

export type Confirmation = { ok: true } | { ok: false; message: string };

/**
 * Proves the administrator is present before an irreversible write, using the same password check
 * the sign-in screen and the account forms already rely on. Every destructive action in the app
 * calls this first, so the rule "a password confirm comes before the destruction" lives in one
 * place and is not re-derived per form.
 *
 * Guesses are throttled per action scope, so hammering the reset dialog does not also lock the
 * login page — and vice versa. Nothing about the attempted password is retained anywhere.
 */
export async function confirmAdminPassword(
  adminId: string,
  password: string,
  scope: string,
): Promise<Confirmation> {
  const key = `confirm:${scope}:${adminId}`;

  const wait = retryAfterMs(key);
  if (wait > 0) {
    return {
      ok: false,
      message: `Too many incorrect confirmations. Try again in ${formatRetryAfter(wait)}.`,
    };
  }

  if (!password) {
    return { ok: false, message: "Enter your password to confirm this action." };
  }

  const [account] = await getDb()
    .select({ id: admins.id, passwordHash: admins.passwordHash })
    .from(admins)
    .where(eq(admins.id, adminId))
    .limit(1);

  if (!account) {
    return { ok: false, message: "This administrator account no longer exists." };
  }

  if (!(await verifyPassword(password, account.passwordHash))) {
    recordFailedAttempt(key);
    logWarn("admin.confirm_failed", { action: scope });
    return { ok: false, message: "Your password did not match." };
  }

  clearAttempts(key);
  return { ok: true };
}
