import { Compass, LockKeyholeOpen, Users } from "lucide-react";
import { BrandLogo } from "@/components/brand/brand";
import { ButtonLink } from "@/components/ui/button";

/**
 * The site-wide 404, reached from a stale share link, a revoked profile address or a mistyped URL.
 * Two audiences arrive here and both need one click out: a visitor who is not signed in gets the
 * open employee directory, and whoever owns the portal gets the admin sign-in. Nothing on this
 * screen is invented — no counts, no sample records — because a dead end is not a place to decorate.
 *
 * The dashboard has its own `not-found.tsx` with in-tool chrome; this one is the public face.
 */
export default function NotFound() {
  return (
    <main className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-canvas">
      {/*
       * Two decorative layers only: a surface-to-canvas gradient so the page reads as lit from
       * above, and an oversized compass the navy text sits on at barely-there opacity. Both are
       * aria-hidden (nothing here to announce) and pointer-events-none (nothing here to click).
       */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-linear-to-b from-surface via-canvas to-canvas"
      />
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <Compass
          strokeWidth={0.5}
          className="absolute left-1/2 top-[46%] size-[340px] -translate-x-1/2 -translate-y-1/2 text-navy/[0.07] sm:size-[520px]"
        />
      </div>

      <header className="mx-auto flex w-full max-w-[880px] items-center px-4 py-5 sm:px-6 sm:py-6">
        <BrandLogo heightClass="h-8 sm:h-9" />
      </header>

      <section className="mx-auto flex w-full max-w-[560px] flex-1 flex-col items-center px-4 pb-12 text-center sm:px-6 sm:pb-16">
        <h1>
          <span
            aria-hidden
            className="numeric block text-[68px] font-semibold leading-none tracking-tight text-navy sm:text-[104px]"
          >
            4<span className="text-cyan-deep">0</span>4
          </span>
          {/* The numeral is split for the accent, so the screen reader gets it as one phrase. */}
          <span className="sr-only">404 — page not found</span>
          <span aria-hidden className="mx-auto mt-6 block h-px w-12 bg-cyan/50" />
          <span className="mt-5 block text-xl font-semibold tracking-tight text-navy sm:text-2xl">
            We could not find this page
          </span>
        </h1>

        <p className="mt-3 max-w-[46ch] text-sm leading-relaxed text-ink-soft">
          A shared link may have been closed, an address mistyped, or the screen renamed. Nothing
          was changed — attendance records and profiles are still where they were.
        </p>

        <div className="mt-7 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:justify-center">
          <ButtonLink href="/" className="w-full sm:w-auto">
            <Users className="size-4" aria-hidden />
            Employee directory
          </ButtonLink>
          <ButtonLink href="/login" variant="secondary" className="w-full sm:w-auto">
            <LockKeyholeOpen className="size-4" aria-hidden />
            Admin sign-in
          </ButtonLink>
        </div>
      </section>

      <footer className="mx-auto w-full max-w-[880px] border-t border-line bg-surface px-4 py-4 text-center text-xs leading-relaxed text-ink-faint sm:px-6">
        Skyward Vision attendance portal. If you arrived from a link someone shared, ask them for a
        current address.
      </footer>
    </main>
  );
}
