"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, RefreshCw, Save, ShieldOff, ToggleLeft, ToggleRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { FormOutcome } from "@/components/ui/form-outcome";
import { Field, Input, controlClass } from "@/components/ui/field";
import {
  disableDirectoryAction,
  enableDirectoryAction,
  regenerateDirectoryLinkAction,
  revokeDirectoryLinkAction,
  saveDirectoryDescriptionAction,
  setDirectoryPasswordAction,
} from "@/server/actions/directory";
import type { FormState } from "@/server/actions/auth";

const initialState: FormState = { ok: false };

type CloseMode = "disable" | "regenerate" | "revoke";

const closeCopy: Record<CloseMode, { title: string; body: string; confirm: string }> = {
  disable: {
    title: "Close the directory?",
    body: "Everyone at the address immediately sees a closed notice. The link, the description and every listing decision stay as they are, so opening it again restores the page.",
    confirm: "Close directory",
  },
  regenerate: {
    title: "Generate a new directory link?",
    body: "A new address is created and the previous one stops working in the same step. Anything already shared has to be replaced.",
    confirm: "Generate new link",
  },
  revoke: {
    title: "Revoke the directory link?",
    body: "The current address stops resolving for everyone holding it. The switch stays on, so generating a new link opens the page again.",
    confirm: "Revoke link",
  },
};

/**
 * Enable, close, regenerate and revoke all write the same singleton row, so they share one
 * transition and one notice. None of them returns the address — the re-rendered page shows it.
 */
export function DirectorySwitches({ enabled, hasLink }: { enabled: boolean; hasLink: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<FormState | null>(null);
  const [confirming, setConfirming] = useState<CloseMode | null>(null);

  const actions: Record<CloseMode | "enable", () => Promise<FormState>> = {
    enable: enableDirectoryAction,
    disable: disableDirectoryAction,
    regenerate: regenerateDirectoryLinkAction,
    revoke: revokeDirectoryLinkAction,
  };

  const run = (mode: CloseMode | "enable") => {
    startTransition(async () => {
      const result = await actions[mode]();
      setConfirming(null);
      setNotice(result);
      if (result.ok) router.refresh();
    });
  };

  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {enabled ? (
          <Button
            disabled={pending}
            onClick={() => setConfirming("disable")}
            size="sm"
            variant="secondary"
          >
            <ToggleLeft className="size-4" aria-hidden />
            Close directory
          </Button>
        ) : (
          <Button disabled={pending} onClick={() => run("enable")} size="sm" variant="primary">
            <ToggleRight className="size-4" aria-hidden />
            Open directory
          </Button>
        )}

        <Button
          disabled={pending}
          onClick={() => setConfirming("regenerate")}
          size="sm"
          variant="secondary"
        >
          <RefreshCw className="size-4" aria-hidden />
          {hasLink ? "Generate new link" : "Generate link"}
        </Button>

        {hasLink ? (
          <Button disabled={pending} onClick={() => setConfirming("revoke")} size="sm" variant="danger">
            <ShieldOff className="size-4" aria-hidden />
            Revoke link
          </Button>
        ) : null}
      </div>

      {notice ? <FormOutcome state={notice} /> : null}

      <ConfirmDialog
        description={confirming ? closeCopy[confirming].body : ""}
        footer={
          confirming ? (
            <>
              <Button onClick={() => setConfirming(null)} size="sm" variant="secondary">
                Cancel
              </Button>
              <Button
                disabled={pending}
                onClick={() => run(confirming)}
                size="sm"
                variant={confirming === "regenerate" ? "primary" : "danger"}
              >
                {pending ? "Working…" : closeCopy[confirming].confirm}
              </Button>
            </>
          ) : null
        }
        onClose={() => setConfirming(null)}
        open={confirming !== null}
        title={confirming ? closeCopy[confirming].title : ""}
      />
    </div>
  );
}

export function DirectoryDescriptionForm({ description }: { description: string | null }) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    saveDirectoryDescriptionAction,
    initialState,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <Field
        errors={errors.description}
        hint="Appears under the directory title for visitors. Up to 400 characters."
        htmlFor="directoryDescription"
        label="Introduction"
      >
        <textarea
          className={`${controlClass} h-auto min-h-[6rem] py-2 leading-relaxed`}
          defaultValue={description ?? ""}
          id="directoryDescription"
          maxLength={400}
          name="description"
        />
      </Field>

      <FormOutcome state={state} />

      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending} type="submit" size="sm">
          <Save className="size-4" aria-hidden />
          {pending ? "Saving…" : "Save introduction"}
        </Button>
      </div>
    </form>
  );
}

export function DirectoryPasswordForm({ passwordProtected }: { passwordProtected: boolean }) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    setDirectoryPasswordAction,
    initialState,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <p className="text-sm leading-relaxed text-ink-soft">
        {passwordProtected ? (
          <span>
            The directory link is <span className="font-semibold text-navy">password protected</span>.
          </span>
        ) : (
          "Anyone holding the directory link can open it right now — no password is set."
        )}
      </p>

      <Field
        errors={errors.password}
        hint="At least 8 characters. It gates casual readers; it is not an account."
        htmlFor="directoryPassword"
        label="Link password"
      >
        <Input
          autoComplete="off"
          id="directoryPassword"
          invalid={Boolean(errors.password)}
          name="password"
          type="password"
        />
      </Field>

      <FormOutcome state={state} />

      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending} name="intent" size="sm" type="submit" value="set">
          <KeyRound className="size-4" aria-hidden />
          {pending ? "Saving…" : passwordProtected ? "Change password" : "Set password"}
        </Button>
        {passwordProtected ? (
          <Button
            disabled={pending}
            name="intent"
            size="sm"
            type="submit"
            variant="danger"
            value="remove"
          >
            Remove protection
          </Button>
        ) : null}
      </div>
    </form>
  );
}
