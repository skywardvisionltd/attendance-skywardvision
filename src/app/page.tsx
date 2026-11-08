import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Users } from "lucide-react";
import { PublicShell } from "@/components/public/public-shell";
import { DirectoryBoard } from "@/components/directory/directory-board";
import { SkeletonRows } from "@/components/ui/states";
import { type RawParams } from "@/lib/search-params";
import { getPublicDirectoryOverview } from "@/server/directory";

export const metadata: Metadata = {
  title: "Employee directory — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

/**
 * The open front door: everyone the company has chosen to list, with each card opening that
 * person's readable profile. The directory-wide switch still governs it — closing the directory
 * (or putting a password on it) takes this page down while the private token address keeps its
 * own behaviour.
 */
export default async function EmployeeDirectoryPage(props: {
  searchParams: Promise<RawParams>;
}) {
  await connection();

  const [raw, overview] = await Promise.all([props.searchParams, getPublicDirectoryOverview()]);

  if (!overview.enabled || overview.passwordProtected) {
    return (
      <PublicShell wide>
        <div className="mx-auto flex max-w-md flex-col items-start gap-3 rounded-[12px] border border-line bg-surface px-5 py-6 shadow-card">
          <span className="flex size-10 items-center justify-center rounded-full bg-cyan-tint ring-1 ring-inset ring-cyan/20">
            <Users className="size-5 text-cyan-deep" aria-hidden />
          </span>
          <h1 className="text-base font-semibold text-navy">The directory is not open</h1>
          <p className="text-sm leading-relaxed text-ink-soft">
            {overview.passwordProtected
              ? "This directory is password protected. Use the private directory link the portal administrator gave you."
              : "The portal administrator has not published the employee directory. Ask them for a profile link if you need someone's details."}
          </p>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell wide>
      <div className="flex flex-col gap-5">
        <header className="flex flex-col gap-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-deep">
            Skyward Vision
          </p>
          <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
            Employee directory
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-ink-soft">
            {overview.description ??
              "People the company has chosen to list publicly. Each card opens that person's profile page."}
          </p>
        </header>

        <Suspense fallback={<SkeletonRows rows={6} />}>
          <DirectoryBoard raw={raw} />
        </Suspense>
      </div>
    </PublicShell>
  );
}
