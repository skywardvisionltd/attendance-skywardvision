"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

type Status = "idle" | "copied" | "selected";

/**
 * Takes the value out of the readonly field next to it instead of receiving it as a prop: a share
 * link carries its secret in the URL, and props travel into the client payload. The wrapper needs
 * `data-share-link` and a readonly input, which `ShareLinkPanel` renders.
 */
export function CopyLinkButton({ size = "sm" }: { size?: "sm" | "md" }) {
  const ref = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<Status>("idle");

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const flash = (next: Status) => {
    setStatus(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus("idle"), 2_500);
  };

  const field = () =>
    ref.current
      ?.closest("[data-share-link]")
      ?.querySelector<HTMLInputElement>("input[readonly]") ?? null;

  const copy = async () => {
    const input = field();
    if (!input) return;

    // A clipboard that is unavailable (plain http, denied permission) still leaves the link
    // selected, so the button never fails silently.
    try {
      await navigator.clipboard.writeText(input.value);
      flash("copied");
      return;
    } catch {
      input.focus();
      input.select();
      flash("selected");
    }
  };

  return (
    <Button
      onClick={copy}
      ref={ref}
      size={size}
      variant="secondary"
    >
      {status === "copied" ? (
        <Check className="size-4 text-positive" aria-hidden />
      ) : (
        <Copy className="size-4" aria-hidden />
      )}
      <span aria-live="polite">
        {status === "copied" ? "Copied" : status === "selected" ? "Selected — Ctrl+C" : "Copy"}
      </span>
    </Button>
  );
}
