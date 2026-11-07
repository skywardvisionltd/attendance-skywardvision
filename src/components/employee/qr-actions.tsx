"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { regenerateQrAction, revokeQrAction } from "@/server/actions/qr";
import type { FormState } from "@/server/actions/auth";

type Mode = "regenerate" | "revoke";

/**
 * Both actions write straight to Neon and are audited, so the panel re-reads afterwards instead
 * of guessing what the new state looks like. Neither one is reversible from the UI on purpose:
 * once a card stops working, only a fresh credential replaces it.
 */
export function QrCredentialActions({
  employeeId,
  employeeName,
  hasCredential,
}: {
  employeeId: string;
  employeeName: string;
  hasCredential: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<Mode | null>(null);
  const [notice, setNotice] = useState<FormState | null>(null);

  const run = () => {
    const mode = confirming;
    if (!mode) return;

    startTransition(async () => {
      const data = new FormData();
      data.set("employeeId", employeeId);
      const result = mode === "regenerate"
        ? await regenerateQrAction({ ok: false }, data)
        : await revokeQrAction({ ok: false }, data);

      setConfirming(null);
      setNotice(result);
      if (result.ok) router.refresh();
    });
  };

  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={pending}
          onClick={() => {
            setNotice(null);
            setConfirming("regenerate");
          }}
          size="sm"
          variant="secondary"
        >
          <RefreshCw className="size-4" aria-hidden />
          {hasCredential ? "Regenerate QR code" : "Generate QR code"}
        </Button>

        {hasCredential ? (
          <Button
            disabled={pending}
            onClick={() => {
              setNotice(null);
              setConfirming("revoke");
            }}
            size="sm"
            variant="danger"
          >
            <ShieldOff className="size-4" aria-hidden />
            Revoke
          </Button>
        ) : null}
      </div>

      {notice?.message ? (
        <p
          className={`rounded-[8px] border px-3 py-2 text-xs ${
            notice.ok
              ? "border-cyan/25 bg-cyan-tint text-navy"
              : "border-negative/25 bg-negative-tint text-navy"
          }`}
          role="status"
        >
          {notice.message}
        </p>
      ) : null}

      <ConfirmDialog
        description={
          confirming === "revoke" ? (
            <>
              The credential printed for <span className="font-semibold text-navy">{employeeName}</span>{" "}
              stops being accepted by the scanner immediately. Nothing is deleted: the issue and
              revoke history stays in the database.
            </>
          ) : (
            <>
              A new credential is issued for{" "}
              <span className="font-semibold text-navy">{employeeName}</span> and the previous code
              stops working in the same step. Any card already printed becomes useless and has to be
              reprinted.
            </>
          )
        }
        footer={
          <>
            <Button onClick={() => setConfirming(null)} size="sm" variant="secondary">
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={run}
              size="sm"
              variant={confirming === "revoke" ? "danger" : "primary"}
            >
              {pending
                ? "Working…"
                : confirming === "revoke"
                  ? "Revoke credential"
                  : "Issue new credential"}
            </Button>
          </>
        }
        onClose={() => setConfirming(null)}
        open={confirming !== null}
        title={
          confirming === "revoke" ? "Revoke this QR credential?" : "Regenerate this QR code?"
        }
      />
    </div>
  );
}
