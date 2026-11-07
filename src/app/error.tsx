"use client";

import { RotateCcw } from "lucide-react";
import { BrandLogo } from "@/components/brand/brand";
import { Button, ButtonLink } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md rounded-[12px] border border-line bg-surface p-6 shadow-card">
        <BrandLogo heightClass="h-8" />
        <h1 className="mt-5 text-lg font-semibold tracking-tight text-navy">
          This screen could not load
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          The request stopped before the page could be built. Nothing was changed — try again, and
          if it keeps happening share the reference below.
        </p>
        {error.digest ? (
          <p className="numeric mt-3 text-xs text-ink-faint">Reference: {error.digest}</p>
        ) : null}
        <div className="mt-6 flex flex-wrap gap-2">
          <Button onClick={reset}>
            <RotateCcw className="size-4" aria-hidden />
            Try again
          </Button>
          <ButtonLink href="/dashboard" variant="secondary">
            Back to overview
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
