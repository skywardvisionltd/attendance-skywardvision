"use client";

import { useActionState } from "react";
import { setProfileAddressAction } from "@/server/actions/profiles";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import type { FormState } from "@/server/actions/auth";

const initialState: FormState = { ok: false };

/**
 * The address an employee is handed out as, edited instead of regenerated. Only the part after
 * `/employee/` is typed: the origin and the prefix are fixed so the field cannot become a redirect
 * to somewhere else, and the server folds whatever is typed into a safe slug.
 *
 * Nothing secret crosses into this component — a slug is a name, and the full URL is already public
 * on the profile itself.
 */
export function ProfileAddressForm({
  currentSlug,
  employeeId,
  origin,
}: {
  currentSlug: string | null;
  employeeId: string;
  origin: string;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    setProfileAddressAction,
    initialState,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input name="employeeId" type="hidden" value={employeeId} />

      <Field
        errors={errors.slug}
        htmlFor={`address-${employeeId}`}
        hint="Lower-case letters, numbers and dashes. The old address keeps working — it forwards here."
        label="Customise the address"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="numeric shrink-0 text-xs font-medium text-ink-soft" aria-hidden>
            {origin}
            <span className="text-navy">/employee/</span>
          </span>
          <Input
            autoComplete="off"
            className="min-w-0 flex-1 basis-44"
            defaultValue={currentSlug ?? ""}
            id={`address-${employeeId}`}
            invalid={Boolean(errors.slug)}
            name="slug"
            placeholder={currentSlug ?? "employee-name"}
            spellCheck={false}
          />
        </div>
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending} size="sm" type="submit" variant="primary">
          {pending ? "Saving…" : "Save address"}
        </Button>
        {state.ok ? (
          <span className="text-xs font-medium text-positive" role="status">
            {state.message}
          </span>
        ) : null}
      </div>
    </form>
  );
}
