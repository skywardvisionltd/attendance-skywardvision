"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireAdmin, signIn, signOut } from "@/lib/auth";
import {
  ACCOUNT_MAX_FAILURES,
  clearAttempts,
  formatRetryAfter,
  recordFailedAttempt,
  retryAfterMs,
} from "@/lib/login-throttle";
import { logWarn } from "@/server/log";
import { fieldErrors, loginSchema, type FieldErrors } from "@/server/validation";

export type FormState = { ok: boolean; errors?: FieldErrors; message?: string };

/** Best-effort client address behind the proxy, paired with the login so one shared address does
 * not let a single person's guesses block out everyone behind it. The header is client-forgeable on
 * a direct connection, so the login alone is carried as a second, higher-threshold counter. */
async function attemptKeys(email: string): Promise<{ paired: string; account: string }> {
  const head = await headers();
  const forwarded = head.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || head.get("x-real-ip") || "unknown";
  const lower = email.toLowerCase();
  return { paired: `${ip}|${lower}`, account: `acct:${lower}` };
}

/**
 * Signing in is the one event the whole portal rests on, so a refusal says so in the process log.
 * Neither the address nor the login someone typed is logged with it: repeated guesses would
 * otherwise turn the log into a record of every account anybody ever tried.
 */
export async function loginAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email") ?? "",
    password: formData.get("password") ?? "",
  });

  if (!parsed.success) {
    return { ok: false, errors: fieldErrors(parsed.error.issues) };
  }

  const keys = await attemptKeys(parsed.data.email);
  const blocked = Math.max(retryAfterMs(keys.paired), retryAfterMs(keys.account));
  if (blocked > 0) {
    // The block is counted per address and login, so a scripted run cannot keep pressing the form.
    logWarn("auth.login_blocked");
    return {
      ok: false,
      message: `Too many failed attempts. Wait ${formatRetryAfter(blocked)} before trying again.`,
    };
  }

  const admin = await signIn(parsed.data.email, parsed.data.password);
  if (!admin) {
    recordFailedAttempt(keys.paired);
    // The address pair alone is rotatable with a forged header; this counter follows the account.
    recordFailedAttempt(keys.account, Date.now(), ACCOUNT_MAX_FAILURES);
    logWarn("auth.login_failed");
    return { ok: false, message: "Those credentials did not match an admin account." };
  }

  clearAttempts(keys.paired);
  clearAttempts(keys.account);
  redirect("/dashboard");
}

export async function logoutAction(): Promise<void> {
  await requireAdmin();
  await signOut();
  redirect("/login");
}
