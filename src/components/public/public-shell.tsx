import type { ReactNode } from "react";
import Link from "next/link";
import { LockKeyholeOpen } from "lucide-react";
import { BrandLogo } from "@/components/brand/brand";
import { buttonClass } from "@/components/ui/button";

/**
 * The frame every public share page lives in. Deliberately thinner than the dashboard shell: a
 * visitor has one job — read the person in front of them — and the only navigation offered is the
 * way back into the admin portal for whoever owns the link.
 */
export function PublicShell({
  children,
  wide = false,
}: {
  children: ReactNode;
  /** Directory grids want the extra columns; a single profile does not. */
  wide?: boolean;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header
        className="border-b border-line bg-surface"
        data-app-chrome
      >
        <div
          className={`mx-auto flex w-full items-center justify-between gap-4 px-4 py-3.5 sm:px-6 ${
            wide ? "max-w-[1120px]" : "max-w-[880px]"
          }`}
        >
          <BrandLogo heightClass="h-8 sm:h-9" />
          <Link
            className={buttonClass("secondary", "sm")}
            href="/login"
          >
            <LockKeyholeOpen className="size-4" aria-hidden />
            Admin dashboard
          </Link>
        </div>
      </header>

      <main
        className={`mx-auto w-full flex-1 px-4 py-6 sm:px-6 sm:py-8 ${
          wide ? "max-w-[1120px]" : "max-w-[880px]"
        }`}
        data-print-area
      >
        {children}
      </main>

      <footer className="border-t border-line bg-surface" data-app-chrome>
        <div
          className={`mx-auto w-full px-4 py-4 text-xs leading-relaxed text-ink-faint sm:px-6 ${
            wide ? "max-w-[1120px]" : "max-w-[880px]"
          }`}
        >
          Shared by Skyward Vision. Details on this page are approved by the portal administrator
          and can change without notice.
        </div>
      </footer>
    </div>
  );
}

/**
 * What a visitor sees when the address they were given no longer resolves: unpublished, revoked,
 * or simply mistyped. One panel for every reason, because telling them apart would confirm which
 * links once existed.
 */
export function ShareUnavailable({ detail }: { detail?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-start gap-3 rounded-[12px] border border-line bg-surface px-5 py-6 shadow-card">
      <h1 className="text-base font-semibold text-navy">This link no longer opens</h1>
      <p className="text-sm leading-relaxed text-ink-soft">
        {detail ??
          "The page it pointed to has been closed or the address is incomplete. Ask the person who shared it for a current link."}
      </p>
      <Link
        className="text-sm font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
        href="/login"
      >
        Go to the admin sign-in
      </Link>
    </div>
  );
}
