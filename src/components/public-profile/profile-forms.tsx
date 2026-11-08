"use client";

import { useActionState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormActions, Input } from "@/components/ui/field";
import { FormOutcome } from "@/components/ui/form-outcome";
import {
  saveProfileVisibilityAction,
  setProfilePasswordAction,
} from "@/server/actions/profiles";
import type { PublicProfileField } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

const initialState: FormState = { ok: false };

const VISIBILITY_CHOICES: { field: PublicProfileField; label: string; hint: string }[] = [
  { field: "displayName", label: "Name", hint: "What the page is titled." },
  { field: "photograph", label: "Photograph", hint: "The photo from the employee record." },
  { field: "employeeCode", label: "Employee code", hint: "The identifier printed on the employee card." },
  { field: "designation", label: "Designation", hint: "Job title as recorded." },
  { field: "department", label: "Department", hint: "Department name as recorded." },
  {
    field: "email",
    label: "Email",
    hint: "Work email from the employee record. Off by default.",
  },
  {
    field: "phone",
    label: "Phone",
    hint: "Phone number from the employee record. Off by default.",
  },
  {
    field: "attendance",
    label: "Attendance summary",
    hint: "Days present, late arrivals and hours only — no timestamps, no day-by-day log.",
  },
];

/**
 * Unchecked boxes are absent from the submission, so a field is public only when the admin ticked
 * it — the default can never widen by omission.
 */
export function ProfileVisibilityForm({
  employeeId,
  visibility,
}: {
  employeeId: string;
  visibility: Record<PublicProfileField, boolean>;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    saveProfileVisibilityAction,
    initialState,
  );

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <input name="employeeId" type="hidden" value={employeeId} />

      <div className="flex flex-col gap-2">
        {VISIBILITY_CHOICES.map((choice) => (
          <label
            className={`flex cursor-pointer items-start gap-3 rounded-[8px] border px-3 py-2.5 transition-colors ${
              visibility[choice.field]
                ? "border-cyan/30 bg-cyan-tint"
                : "border-line bg-surface hover:border-navy/20"
            }`}
            htmlFor={`visibility-${employeeId}-${choice.field}`}
            key={choice.field}
          >
            <input
              className="mt-0.5 size-4 shrink-0 accent-cyan"
              defaultChecked={visibility[choice.field]}
              id={`visibility-${employeeId}-${choice.field}`}
              name={choice.field}
              type="checkbox"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-navy">{choice.label}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-ink-soft">{choice.hint}</span>
            </span>
          </label>
        ))}
      </div>

      <FormOutcome state={state} />

      <FormActions>
        <Button disabled={pending} type="submit">
          <ShieldCheck className="size-4" aria-hidden />
          {pending ? "Saving…" : "Save visibility"}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * The gate on the share link, not on the employee record. Leaving the box empty and choosing Remove
 * is the only way to turn protection off, and the password itself is never read back out.
 */
export function ProfilePasswordForm({
  employeeId,
  passwordProtected,
}: {
  employeeId: string;
  passwordProtected: boolean;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    setProfilePasswordAction,
    initialState,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input name="employeeId" type="hidden" value={employeeId} />

      <p className="text-sm leading-relaxed text-ink-soft">
        {passwordProtected ? (
          <span>
            This link is <span className="font-semibold text-navy">password protected</span>.
            Visitors must enter the password before the profile renders. A protected profile is
            also kept off the open directory and its readable address is closed.
          </span>
        ) : (
          "Anyone holding the link can open the profile right now — no password is set."
        )}
      </p>

      <Field
        errors={errors.password}
        hint="At least 8 characters. It gates casual readers; it is not an account."
        htmlFor={`sharePassword-${employeeId}`}
        label="Link password"
      >
        <Input
          autoComplete="off"
          id={`sharePassword-${employeeId}`}
          invalid={Boolean(errors.password)}
          name="password"
          type="password"
        />
      </Field>

      <FormOutcome state={state} />

      <FormActions>
        <Button disabled={pending} name="intent" type="submit" value="set">
          <KeyRound className="size-4" aria-hidden />
          {pending ? "Saving…" : passwordProtected ? "Change password" : "Set password"}
        </Button>
        {passwordProtected ? (
          <Button disabled={pending} name="intent" type="submit" variant="danger" value="remove">
            Remove protection
          </Button>
        ) : null}
      </FormActions>
    </form>
  );
}
