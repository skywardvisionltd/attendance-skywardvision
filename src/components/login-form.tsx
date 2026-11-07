"use client";

import { useActionState } from "react";
import { LogIn, TriangleAlert } from "lucide-react";
import { loginAction, type FormState } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

const initialState: FormState = { ok: false };

export function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <Field errors={errors.email} htmlFor="email" label="Email" required>
        <Input
          autoComplete="username"
          id="email"
          invalid={Boolean(errors.email)}
          name="email"
          placeholder="you@company.com"
          required
          type="email"
        />
      </Field>

      <Field errors={errors.password} htmlFor="password" label="Password" required>
        <Input
          autoComplete="current-password"
          id="password"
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
        <LogIn className="size-4" aria-hidden />
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
