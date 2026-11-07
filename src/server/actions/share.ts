"use server";

import { redirect } from "next/navigation";
import { clearAttempts, formatRetryAfter, recordFailedAttempt, retryAfterMs } from "@/lib/login-throttle";
import { grantShareAccess } from "@/lib/share-access";
import { recordSecurityAudit, securityContext } from "@/server/audit";
import { logWarn } from "@/server/log";
import { parseShareReference, verifySharePassword } from "@/server/share-links";
import { fieldErrors, shareUnlockSchema } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

/**
 * The only way a visitor gets past a shared-link password. Attempts are counted per link, so
 * guessing against one page never locks out another, and a correct password clears its own counter
 * instead of leaving the next visitor blocked.
 */
export async function unlockShareAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const reference = String(formData.get("reference") ?? "");
  const key = `share:${reference}`;

  const blocked = retryAfterMs(key);
  if (blocked > 0) {
    // The failures that tripped the block are in the history; a row per request would let a
    // scripted run grow the audit table at will.
    logWarn("share.unlock_blocked", { link: reference.slice(0, 40) });
    return { ok: false, message: `Too many attempts. Try again in ${formatRetryAfter(blocked)}.` };
  }

  const parsed = shareUnlockSchema.safeParse({
    reference,
    password: String(formData.get("password") ?? ""),
  });

  if (!parsed.success) {
    return { ok: false, errors: fieldErrors(parsed.error.issues) };
  }

  const share = parseShareReference(parsed.data.reference);
  if (!share) return { ok: false, message: "This link no longer opens. Ask for a fresh one." };

  const verified = await verifySharePassword(share, parsed.data.password);
  if (!verified) {
    recordFailedAttempt(key);
    await recordSecurityAudit({
      adminId: null,
      category: "security",
      action: "share.unlock_failed",
      outcome: "failure",
      entityType: "share_link",
      entityId: share.tokenId,
      summary: "A shared-link password was refused.",
      details: { ...(await securityContext()), link_kind: share.kind },
    });
    return { ok: false, message: "That password does not match this link." };
  }

  clearAttempts(key);
  await recordSecurityAudit({
    adminId: null,
    category: "security",
    action: "share.unlocked",
    entityType: "share_link",
    entityId: share.tokenId,
    summary: "A password-protected shared page was opened.",
    details: { ...(await securityContext()), link_kind: share.kind },
  });
  await grantShareAccess(verified.grantRef);

  // The visitor lands on the page they were already trying to read, at the address this server
  // built from the stored link — never from anything the form posted.
  redirect(verified.path);
}
