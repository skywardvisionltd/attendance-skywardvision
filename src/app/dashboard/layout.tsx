import type { ReactNode } from "react";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/server/queries";
import { requestTime } from "@/lib/time";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { SkeletonBlock } from "@/components/ui/states";

// Every dashboard segment reads the session, so navigations here block on the server by design.
export const instant = false;

async function AuthenticatedShell({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  const [{ timezone }, now] = await Promise.all([getSettings(), requestTime()]);

  return (
    <DashboardShell admin={admin} timezone={timezone} nowIso={now.toISOString()}>
      {children}
    </DashboardShell>
  );
}

function ShellFallback() {
  return (
    <div className="flex min-h-dvh bg-canvas">
      <div className="hidden w-[17rem] shrink-0 flex-col gap-6 bg-navy px-5 py-6 lg:flex">
        <SkeletonBlock tone="dark" className="h-12 w-full" />
        <div className="space-y-3">
          {Array.from({ length: 7 }, (_, index) => (
            <SkeletonBlock key={index} tone="dark" className="h-9 w-full" />
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 items-center border-b border-line bg-surface px-4 sm:h-16 sm:px-6">
          <SkeletonBlock className="h-6 w-28" />
        </div>
        <div className="mx-auto w-full max-w-[1360px] flex-1 space-y-5 px-4 py-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pb-6">
          <SkeletonBlock className="h-9 w-56" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }, (_, index) => (
              <SkeletonBlock key={index} className="h-24 w-full" />
            ))}
          </div>
        </div>
      </div>
      {/* Matches the phone tab bar so the page never shifts when the shell resolves. */}
      <div className="fixed inset-x-0 bottom-0 z-40 flex h-14 items-center justify-around border-t border-line bg-surface px-2 lg:hidden">
        {Array.from({ length: 5 }, (_, index) => (
          <SkeletonBlock key={index} className="h-8 w-10" />
        ))}
      </div>
    </div>
  );
}

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <Suspense fallback={<ShellFallback />}>
      <AuthenticatedShell>{children}</AuthenticatedShell>
    </Suspense>
  );
}
