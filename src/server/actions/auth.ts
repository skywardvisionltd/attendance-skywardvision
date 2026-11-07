"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireAdmin, signIn, signOut } from "@/lib/auth";
import {
  clearAttempts,
  formatRetryAfter,
  recordFailedAttempt,
  retryAfterMs,
} from "@/lib/login-throttle";
import {
  identifierBucket,
  recordAudit,
  recordSecurityAudit,
  securityContext,
} from "@/server/audit";
import { logWarn } from "@/server/log";
import { fieldErrors, loginSchema, type FieldErrors } from "@/server/validation";

export type FormState = { ok: boolean; errors?: FieldErrors; message?: string };

/** Best-effort client address behind the proxy; the email keeps a shared bucket honest. */
async function attemptKey(email: string): Promise<string> {
  const head = await headers();
  const forwarded = head.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || head.get("x-real-ip") || "unknown";
  return `${ip}|${email.toLowerCase()}`;
}

/**
 * Signing in is the one event the whole portal rests on, so both outcomes are recorded. A failure
 * stores the salted bucket of the address and of the address someone typed as a login, never the
 * typed address itself: repeated guesses have to stay recognisable without the history table
 * collecting every attempt at every email ever tried.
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

  const email = parsed.data.email.trim().toLowerCase();
  const key = await attemptKey(parsed.data.email);
  const blocked = retryAfterMs(key);
  if (blocked > 0) {
    // Deliberately not a history row: the five failures that tripped the block are already there,
    // and letting a scripted run write one row per request would make the audit table the victim.
    logWarn("auth.login_blocked", { target: identifierBucket(email) });
    return {
      ok: false,
      message: `Too many failed attempts. Wait ${formatRetryAfter(blocked)} before trying again.`,
    };
  }

  const admin = await signIn(parsed.data.email, parsed.data.password);
  if (!admin) {
    recordFailedAttempt(key);
    await recordSecurityAudit({
      adminId: null,
      category: "security",
      action: "auth.login_failed",
      outcome: "failure",
      entityType: "admin_account",
      entityId: identifierBucket(email),
      summary: "A sign-in attempt was refused.",
      details: { ...(await securityContext()), target: identifierBucket(email) },
    });
    return { ok: false, message: "Those credentials did not match an admin account." };
  }

  clearAttempts(key);
  await recordAudit({
    adminId: admin.id,
    category: "authentication",
    action: "auth.login",
    entityType: "admin",
    entityId: admin.id,
    summary: `${admin.fullName} signed in.`,
    details: await securityContext(),
  });

  redirect("/dashboard");
}

export async function logoutAction(): Promise<void> {
  const admin = await requireAdmin();
  await recordAudit({
    adminId: admin.id,
    category: "authentication",
    action: "auth.logout",
    entityType: "admin",
    entityId: admin.id,
    summary: `${admin.fullName} signed out.`,
    details: await securityContext(),
  });
  await signOut();
  redirect("/login");
}
