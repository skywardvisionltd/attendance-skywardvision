"use client";

import { useActionState } from "react";
import { KeyRound, Save, ShieldCheck, TriangleAlert } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormActions, Input } from "@/components/ui/field";
import { changePasswordAction, updateAccountAction } from "@/server/actions/account";
import type { FormState } from "@/server/actions/auth";

export type AccountProfile = {
  username: string;
  fullName: string;
  email: string;
};

const initialState: FormState = { ok: false };

function InlineError({ shown }: { shown: boolean }) {
  if (!shown) return null;
  return (
    <p className="flex items-center gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy">
      <TriangleAlert className="size-4 shrink-0 text-negative" aria-hidden />
      Some values need attention. Nothing was saved.
    </p>
  );
}

/**
 * Login identity for the one administrator. Saved onto the existing row, and confirmed with the
 * current password because there is no email verification in this application.
 */
export function AccountProfileForm({ account }: { account: AccountProfile }) {
  const [state, formAction, pending] = useActionState(updateAccountAction, initialState);
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <Card>
        <CardHeader
          description="The username identifies the account, the email is what you type at the login screen, and the name is what the portal greets you with."
          title="Account profile"
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            errors={errors.username}
            hint="Letters, numbers, dot, dash or underscore."
            htmlFor="username"
            label="Username"
            required
          >
            <Input
              autoComplete="username"
              defaultValue={account.username}
              id="username"
              invalid={Boolean(errors.username)}
              name="username"
              required
            />
          </Field>

          <Field errors={errors.fullName} htmlFor="fullName" label="Display name" required>
            <Input
              autoComplete="name"
              defaultValue={account.fullName}
              id="fullName"
              invalid={Boolean(errors.fullName)}
              name="fullName"
              required
            />
          </Field>

          <Field
            errors={errors.email}
            hint="This becomes the login email; the old one stops working immediately."
            htmlFor="email"
            label="Login email"
            required
          >
            <Input
              autoComplete="email"
              defaultValue={account.email}
              id="email"
              invalid={Boolean(errors.email)}
              name="email"
              required
              type="email"
            />
          </Field>

          <Field
            errors={errors.currentPassword}
            hint="Confirms this is you — there is no email verification step here."
            htmlFor="profilePassword"
            label="Current password"
            required
          >
            <Input
              autoComplete="current-password"
              id="profilePassword"
              invalid={Boolean(errors.currentPassword)}
              name="currentPassword"
              required
              type="password"
            />
          </Field>
        </div>
      </Card>

      <InlineError shown={!state.ok && Object.keys(errors).length > 0} />

      <FormActions>
        <Button disabled={pending} type="submit">
          <Save className="size-4" aria-hidden />
          {pending ? "Saving…" : "Save account"}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * Replaces the stored hash and signs every other session out. The passwords themselves are
 * never returned to the page, written to the audit trail, or logged.
 */
export function PasswordChangeForm() {
  const [state, formAction, pending] = useActionState(changePasswordAction, initialState);
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <Card>
        <CardHeader
          description="At least 10 characters. Other signed-in browsers will be asked to log in again."
          title="Change password"
        />
        <div className="grid gap-5 sm:grid-cols-3">
          <Field errors={errors.currentPassword} htmlFor="currentPassword" label="Current password" required>
            <Input
              autoComplete="current-password"
              id="currentPassword"
              invalid={Boolean(errors.currentPassword)}
              name="currentPassword"
              required
              type="password"
            />
          </Field>

          <Field errors={errors.newPassword} htmlFor="newPassword" label="New password" required>
            <Input
              autoComplete="new-password"
              id="newPassword"
              invalid={Boolean(errors.newPassword)}
              name="newPassword"
              required
              type="password"
            />
          </Field>

          <Field
            errors={errors.confirmPassword}
            htmlFor="confirmPassword"
            label="Confirm new password"
            required
          >
            <Input
              autoComplete="new-password"
              id="confirmPassword"
              invalid={Boolean(errors.confirmPassword)}
              name="confirmPassword"
              required
              type="password"
            />
          </Field>
        </div>
      </Card>

      <InlineError shown={!state.ok && Object.keys(errors).length > 0} />

      <FormActions>
        <Button disabled={pending} type="submit">
          <KeyRound className="size-4" aria-hidden />
          {pending ? "Updating…" : "Change password"}
        </Button>
      </FormActions>
    </form>
  );
}

/** Static facts about the account, read from the row rather than asserted. */
export function AccountSecurityNote({ sessionsSignedOut }: { sessionsSignedOut?: boolean }) {
  return (
    <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-cyan-deep" aria-hidden />
      <span>
        {sessionsSignedOut
          ? "Your password changed, so every other session was signed out. This browser stayed signed in."
          : "Passwords are stored only as a derived hash, and account changes are written to the audit trail."}
      </span>
    </p>
  );
}
