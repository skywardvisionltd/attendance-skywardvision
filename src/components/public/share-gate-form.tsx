"use client";

import { useActionState } from "react";
import { Lock, TriangleAlert } from "lucide-react";
import { unlockShareAction } from "@/server/actions/share";
import type { FormState } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

const initialState: FormState = { ok: false };

/**
 * The password in front of a shared link. The form carries only which token row it answers for, so
 * a wrong guess proves nothing about whether the address itself still resolves — and the secret in
 * the URL never travels back to the server in a POST body.
 */
export function ShareGateForm({
  reference,
  heading,
  hint,
}: {
  reference: string;
  heading: string;
  hint: string;
}) {
  const [state, formAction, pending] = useActionState(unlockShareAction, initialState);
  const errors = state.errors ?? {};

  return (
    <div className="mx-auto w-full max-w-sm rounded-[12px] border border-line bg-surface p-5 shadow-card sm:p-6">
      <div className="mb-5 flex flex-col items-start gap-2">
        <span className="flex size-10 items-center justify-center rounded-full bg-cyan-tint ring-1 ring-inset ring-cyan/20">
          <Lock className="size-5 text-cyan-deep" aria-hidden />
        </span>
        <h1 className="text-base font-semibold text-navy">{heading}</h1>
        <p className="text-sm leading-relaxed text-ink-soft">{hint}</p>
      </div>

      <form action={formAction} className="flex flex-col gap-4">
        <input name="reference" type="hidden" value={reference} />

        <Field errors={errors.password} htmlFor="share-password" label="Password" required>
          <Input
            autoComplete="off"
            id="share-password"
            invalid={Boolean(errors.password)}
            name="password"
            placeholder="••••••••"
            required
            type="password"
          />
        </Field>

        {state.message ? (
          <p
            className="flex items-start gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy"
            role="alert"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-negative" aria-hidden />
            {state.message}
          </p>
        ) : null}

        <Button className="w-full justify-center" disabled={pending} type="submit">
          {pending ? "Checking…" : "Open link"}
        </Button>
      </form>
    </div>
  );
}
