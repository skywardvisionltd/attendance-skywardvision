"use client";

import { useActionState } from "react";
import { KeyRound, Link2, Save, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormActions, Input, controlClass } from "@/components/ui/field";
import { FormOutcome } from "@/components/ui/form-outcome";
import {
  saveProfileDetailsAction,
  saveProfileVisibilityAction,
  setProfilePasswordAction,
} from "@/server/actions/profiles";
import type { PublicProfileField } from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

/** The schema caps a profile at six links; the form always renders that many slots. */
const LINK_SLOTS = 6;

const initialState: FormState = { ok: false };

const textareaClass = (invalid: boolean, height = "min-h-[5rem]") =>
  `${controlClass} h-auto ${height} py-2 leading-relaxed ${
    invalid ? "border-negative/60 focus:border-negative focus:ring-negative/15" : ""
  }`;

export type ProfileDetailsValue = {
  biography: string | null;
  skills: string[];
  links: { label: string; url: string }[];
};

const VISIBILITY_CHOICES: { field: PublicProfileField; label: string; hint: string }[] = [
  { field: "displayName", label: "Name", hint: "What the page is titled." },
  { field: "photograph", label: "Photograph", hint: "The photo from the employee record." },
  { field: "designation", label: "Designation", hint: "Job title as recorded." },
  { field: "department", label: "Department", hint: "Department name as recorded." },
  { field: "biography", label: "About text", hint: "The biography approved below." },
  { field: "skills", label: "Skills", hint: "The skill list approved below." },
  { field: "links", label: "Links", hint: "External links added below, opened with rel=\"nofollow\"." },
  {
    field: "attendance",
    label: "Attendance summary",
    hint: "Days present, late arrivals and hours only — no timestamps, no day-by-day log.",
  },
];

/**
 * Professional text an admin approves for publication. Identity, contact and employment stay on the
 * employee record, so nothing private can be written into a profile through this form.
 */
export function ProfileDetailsForm({
  employeeId,
  profile,
}: {
  employeeId: string;
  profile: ProfileDetailsValue;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    saveProfileDetailsAction,
    initialState,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <input name="employeeId" type="hidden" value={employeeId} />

      <Field
        errors={errors.biography}
        hint="Shown as the About section. Keep it under 2,000 characters."
        htmlFor={`biography-${employeeId}`}
        label="About text"
      >
        <textarea
          className={textareaClass(Boolean(errors.biography), "min-h-[6.5rem]")}
          defaultValue={profile.biography ?? ""}
          id={`biography-${employeeId}`}
          maxLength={2000}
          name="biography"
        />
      </Field>

      <Field
        errors={errors.skills}
        hint="One skill per line, up to 20."
        htmlFor={`skills-${employeeId}`}
        label="Skills"
      >
        <textarea
          className={textareaClass(false)}
          defaultValue={profile.skills.join("\n")}
          id={`skills-${employeeId}`}
          name="skills"
        />
      </Field>

      <fieldset className="border-t border-line-soft pt-5">
        <legend className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
          Links
        </legend>
        <p className="mt-1.5 text-xs text-ink-faint">
          Leave a row empty to skip it. Up to {LINK_SLOTS} links, and they must start with
          https://.
        </p>
        {errors.links?.length ? (
          <p className="mt-2 text-xs font-medium text-negative" role="alert">
            {errors.links[0]}
          </p>
        ) : null}
        <div className="mt-3 flex flex-col gap-2.5">
          {Array.from({ length: LINK_SLOTS }, (_, index) => {
            const link = profile.links[index];
            return (
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]" key={index}>
                <div className="flex flex-col gap-1">
                  <label className="sr-only" htmlFor={`link-label-${employeeId}-${index}`}>
                    Link {index + 1} label
                  </label>
                  <Input
                    autoComplete="off"
                    defaultValue={link?.label ?? ""}
                    id={`link-label-${employeeId}-${index}`}
                    maxLength={40}
                    name="linkLabel"
                    placeholder="Portfolio"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="sr-only" htmlFor={`link-url-${employeeId}-${index}`}>
                    Link {index + 1} address
                  </label>
                  <Input
                    autoComplete="off"
                    defaultValue={link?.url ?? ""}
                    id={`link-url-${employeeId}-${index}`}
                    inputMode="url"
                    maxLength={300}
                    name="linkUrl"
                    placeholder="https://example.com/…"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>

      <FormOutcome state={state} />

      <FormActions>
        <Button disabled={pending} type="submit">
          <Save className="size-4" aria-hidden />
          {pending ? "Saving…" : "Save profile text"}
        </Button>
        <span className="flex items-center gap-1.5 text-xs text-ink-faint">
          <Link2 className="size-3.5" aria-hidden />
          Nothing is published until the profile itself is published.
        </span>
      </FormActions>
    </form>
  );
}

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
            Visitors must enter the password before the profile renders.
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
