"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { PanelLeft, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { BrandHeader, BrandIcon, BrandLogo } from "@/components/brand/brand";
import { SidebarNav } from "@/components/layout/sidebar-nav";
import { navLabelFor } from "@/components/layout/nav-items";
import { CompanyClock } from "@/components/layout/company-clock";
import { AdminFooter } from "@/components/layout/admin-footer";
import type { AdminUser } from "@/lib/auth";

const RAIL_STORAGE_KEY = "skyward.sidebar.collapsed";
const railListeners = new Set<() => void>();
let railCache: boolean | null = null;

/**
 * The rail width is a browser preference, so it lives in localStorage and is read through
 * `useSyncExternalStore`: the server and the first hydration pass both see the expanded rail,
 * and the stored choice lands before anything paints.
 */
function readRail(): boolean {
  if (railCache === null) {
    try {
      railCache = window.localStorage.getItem(RAIL_STORAGE_KEY) === "1";
    } catch {
      railCache = false;
    }
  }
  return railCache;
}

function writeRail(collapsed: boolean) {
  railCache = collapsed;
  try {
    window.localStorage.setItem(RAIL_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    /* Storage blocked: the preference will not outlive the session. */
  }
  document.documentElement.dataset.rail = collapsed ? "collapsed" : "expanded";
  for (const listener of railListeners) listener();
}

function subscribeToRail(listener: () => void) {
  railListeners.add(listener);
  return () => railListeners.delete(listener);
}

export function DashboardShell({
  admin,
  timezone,
  nowIso,
  children,
}: {
  admin: AdminUser;
  timezone: string;
  nowIso: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  // A drawer is open only while the path it was opened from is still current, so
  // navigating away closes it without an effect writing state.
  const [drawer, setDrawer] = useState<{ open: boolean; path: string }>({
    open: false,
    path: "",
  });
  const drawerOpen = drawer.open && drawer.path === pathname;
  const openDrawer = () => setDrawer({ open: true, path: pathname });
  const closeDrawer = () => setDrawer((current) => ({ ...current, open: false }));

  const collapsed = useSyncExternalStore(subscribeToRail, readRail, () => false);
  const toggleRail = () => writeRail(!collapsed);

  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawer((current) => ({ ...current, open: false }));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen]);

  return (
    <div className="min-h-dvh bg-canvas">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-[8px] focus:bg-navy focus:px-3 focus:py-2 focus:text-sm focus:text-surface"
      >
        Skip to content
      </a>

      {/* Desktop rail */}
      <aside
        className="fixed inset-y-0 left-0 z-40 hidden flex-col bg-navy transition-[width] duration-200 ease-out lg:flex"
        data-app-chrome
        data-sidebar-rail
      >
        <div className={`overflow-hidden border-b border-navy-soft py-5 ${collapsed ? "px-2" : "px-5"}`}>
          {collapsed ? (
            /* The icon asset is dark grey, so it keeps a light tile behind it. */
            <span className="mx-auto flex size-10 items-center justify-center rounded-[10px] bg-surface">
              <BrandIcon heightClass="h-6" />
            </span>
          ) : (
            <BrandLogo heightClass="h-11" tone="dark" />
          )}
        </div>

        <button
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="absolute -right-3 top-[5.5rem] z-50 flex size-6 items-center justify-center rounded-full border border-line bg-surface text-ink-soft shadow-raised transition-colors hover:text-navy"
          onClick={toggleRail}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          type="button"
        >
          {collapsed ? (
            <PanelLeftOpen className="size-3.5" aria-hidden />
          ) : (
            <PanelLeftClose className="size-3.5" aria-hidden />
          )}
        </button>

        <div className="no-scrollbar flex-1 overflow-y-auto overflow-x-hidden px-3 py-5">
          <SidebarNav collapsed={collapsed} />
        </div>

        <AdminFooter admin={admin} collapsed={collapsed} tone="dark" />
      </aside>

      {/* Mobile drawer */}
      <div
        className={`fixed inset-0 z-50 lg:hidden ${drawerOpen ? "" : "pointer-events-none invisible"}`}
        aria-hidden={!drawerOpen}
        data-app-chrome
      >
        <button
          type="button"
          aria-label="Close navigation"
          tabIndex={drawerOpen ? 0 : -1}
          onClick={closeDrawer}
          className={`absolute inset-0 bg-navy/55 transition-opacity duration-200 ${
            drawerOpen ? "opacity-100" : "opacity-0"
          }`}
        />
        <div
          className={`absolute inset-y-0 left-0 flex w-[min(19rem,88vw)] flex-col bg-navy shadow-overlay transition-transform duration-200 ease-out ${
            drawerOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="flex items-center justify-between gap-3 border-b border-navy-soft px-4 py-4">
            <BrandLogo heightClass="h-9" tone="dark" />
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="Close navigation"
              tabIndex={drawerOpen ? 0 : -1}
              className="size-9 rounded-[8px] text-surface/70 transition-colors hover:bg-navy-hover hover:text-surface"
            >
              <X className="mx-auto size-4.5" aria-hidden />
            </button>
          </div>

          <div className="no-scrollbar flex-1 overflow-y-auto px-3 py-5">
            <SidebarNav onNavigate={closeDrawer} />
          </div>

          <AdminFooter admin={admin} tone="dark" />
        </div>
      </div>

      <div
        className="flex min-h-dvh flex-col transition-[padding] duration-200 ease-out"
        data-print-body
        data-sidebar-content
      >
        <header
          className="sticky top-0 z-30 border-b border-line bg-surface/92 backdrop-blur-md"
          data-app-chrome
        >
          <div className="mx-auto flex h-14 w-full max-w-[1360px] items-center gap-3 px-4 sm:h-16 sm:px-6 lg:px-8">
            <button
              type="button"
              onClick={openDrawer}
              aria-label="Open navigation"
              className="-ml-1 flex size-10 items-center justify-center rounded-[8px] text-navy transition-colors hover:bg-navy/5 lg:hidden"
            >
              <PanelLeft className="size-5" aria-hidden />
            </button>

            <div className="flex min-w-0 flex-1 items-center gap-3 lg:hidden">
              <BrandHeader compact variant="light" />
              <span className="truncate text-sm font-semibold text-navy">
                {navLabelFor(pathname)}
              </span>
            </div>

            <div className="hidden min-w-0 flex-1 lg:block">
              <p className="truncate text-sm font-medium text-ink-soft">
                {navLabelFor(pathname)}
              </p>
            </div>

            <CompanyClock timeZone={timezone} initialInstant={nowIso} />
          </div>
        </header>

        <main id="main" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}
