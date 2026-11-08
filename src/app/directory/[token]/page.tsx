import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { isShareToken } from "@/lib/share-secret";
import { type RawParams } from "@/lib/search-params";
import { PublicShell, ShareUnavailable } from "@/components/public/public-shell";
import { ShareGateForm } from "@/components/public/share-gate-form";
import { DirectoryBoard } from "@/components/directory/directory-board";
import { SkeletonRows } from "@/components/ui/states";
import { shareReference } from "@/server/share-links";
import { resolvePublicDirectory } from "@/server/directory";

export const metadata: Metadata = {
  title: "Employee directory — Skyward Vision",
  robots: { index: false, follow: false },
};

export const instant = false;

export default async function PublicDirectoryPage(props: {
  params: Promise<{ token: string }>;
  searchParams: Promise<RawParams>;
}) {
  // The whole page hinges on the address and the visitor's cookie, so it is rendered per request
  // rather than baked into a shell a stranger could be handed.
  await connection();

  const [{ token }, raw] = await Promise.all([props.params, props.searchParams]);

  // A closed directory says so in the page body; see the profile page for why not `notFound()`.
  const closed = (
    <PublicShell wide>
      <ShareUnavailable />
    </PublicShell>
  );

  if (!isShareToken(token)) return closed;

  const access = await resolvePublicDirectory(token);

  if (access.kind === "unavailable") return closed;

  if (access.kind === "locked") {
    return (
      <PublicShell wide>
        <ShareGateForm
          heading="This directory is password protected"
          hint="Enter the password the person who shared this link gave you."
          reference={shareReference("directory", access.tokenId)}
        />
      </PublicShell>
    );
  }

  return (
    <PublicShell wide>
      <div className="flex flex-col gap-5">
        <header className="flex flex-col gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
            Employee directory
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-ink-soft">
            {access.description ??
              "People the team has chosen to list publicly. Each card opens that person's profile page."}
          </p>
        </header>

        <Suspense fallback={<SkeletonRows rows={6} />}>
          <DirectoryBoard raw={raw} />
        </Suspense>
      </div>
    </PublicShell>
  );
}
