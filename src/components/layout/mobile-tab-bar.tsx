"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid, X } from "lucide-react";
import { AdminFooter } from "@/components/layout/admin-footer";
import {
  isActive,
  isMoreActive,
  mobileTabs,
  navSections,
  type NavItem,
} from "@/components/layout/nav-items";
import type { AdminUser } from "@/lib/auth";

/**
 * Phone navigation. The four everyday destinations sit in a bottom bar with the QR scanner
 * raised in the middle, exactly like a consumer app tab bar; everything else — and the
 * admin identity with its sign-out — lives in the "More" sheet. Desktop keeps the rail and
 * this whole component is hidden at the `lg` breakpoint.
 */
export function MobileTabBar({ admin }: { admin: AdminUser }) {
  const pathname = usePathname();

  // Same rule the old drawer used: the sheet is open only while the path it was opened
  // from is still current, so any navigation closes it without an effect writing state.
  const [sheet, setSheet] = useState<{ open: boolean; path: string }>({ open: false, path: "" });
  const sheetOpen = sheet.open && sheet.path === pathname;
  const closeSheet = () => setSheet((current) => ({ ...current, open: false }));

  useEffect(() => {
    if (!sheetOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSheet((current) => ({ ...current, open: false }));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sheetOpen]);

  const moreActive = isMoreActive(pathname);

  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 lg:hidden"
        data-app-chrome
      >
        <div className="grid grid-cols-5 items-start border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgb(16_23_39/0.08)] backdrop-blur-md">
          <TabLink item={mobileTabs.employees} label="Employees" pathname={pathname} />
          <TabLink item={mobileTabs.reports} label="Reports" pathname={pathname} />

          {/* The scanner is the everyday action, so it rides above the bar as a round button. */}
          <CenterLink item={mobileTabs.scanner} label="Scan" pathname={pathname} />

          <TabLink item={mobileTabs.face} label="Face" pathname={pathname} />

          <button
            type="button"
            onClick={() => setSheet({ open: true, path: pathname })}
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            className={`relative flex min-h-14 flex-col items-center justify-center gap-1 pb-2 pt-1.5 transition-colors ${
              moreActive ? "text-cyan-deep" : "text-ink-soft"
            }`}
          >
            {moreActive ? <ActiveBar /> : null}
            <LayoutGrid
              className={`size-5 ${moreActive ? "text-cyan" : "text-ink-faint"}`}
              aria-hidden
            />
            <span className="text-[10.5px] font-semibold">More</span>
          </button>
        </div>
      </nav>

      {/* More sheet */}
      <div
        className={`fixed inset-0 z-50 lg:hidden ${sheetOpen ? "" : "pointer-events-none invisible"}`}
        aria-hidden={!sheetOpen}
        data-app-chrome
      >
        <button
          type="button"
          aria-label="Close all options"
          tabIndex={sheetOpen ? 0 : -1}
          onClick={closeSheet}
          className={`absolute inset-0 bg-navy/55 transition-opacity duration-200 ${
            sheetOpen ? "opacity-100" : "opacity-0"
          }`}
        />
        <div
          role="dialog"
          aria-modal={sheetOpen}
          aria-label="All options"
          className={`absolute inset-x-0 bottom-0 flex max-h-[82dvh] flex-col rounded-t-[16px] bg-surface pb-[env(safe-area-inset-bottom)] shadow-overlay transition-transform duration-300 ease-out ${
            sheetOpen ? "translate-y-0" : "translate-y-full"
          }`}
        >
          <div className="relative flex items-center justify-between px-4 pb-2 pt-4">
            <span
              className="absolute left-1/2 top-2 h-1 w-10 -translate-x-1/2 rounded-full bg-line"
              aria-hidden
            />
            <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-ink-soft">
              All options
            </p>
            <button
              type="button"
              onClick={closeSheet}
              aria-label="Close all options"
              tabIndex={sheetOpen ? 0 : -1}
              className="flex size-9 items-center justify-center rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
            >
              <X className="size-4.5" aria-hidden />
            </button>
          </div>

          <div className="no-scrollbar flex-1 overflow-y-auto px-4 pb-3">
            {navSections.map((section) => (
              <div key={section.label} className="mb-4 last:mb-0">
                <p className="pb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-faint">
                  {section.label}
                </p>
                <ul className="grid grid-cols-2 gap-2">
                  {section.items.map((item) => {
                    const active = isActive(pathname, item);
                    const Icon = item.icon;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={closeSheet}
                          tabIndex={sheetOpen ? undefined : -1}
                          aria-current={active ? "page" : undefined}
                          className={`flex min-h-12 items-center gap-2.5 rounded-[12px] border px-3 py-2.5 text-[13px] font-semibold transition-colors ${
                            active
                              ? "border-cyan bg-cyan-tint text-navy"
                              : "border-line bg-canvas text-ink hover:border-navy/20 hover:bg-surface"
                          }`}
                        >
                          <Icon
                            className={`size-4.5 shrink-0 ${active ? "text-cyan" : "text-ink-soft"}`}
                            aria-hidden
                          />
                          <span className="min-w-0 truncate">{item.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>

          <AdminFooter admin={admin} />
        </div>
      </div>
    </>
  );
}

function ActiveBar() {
  return (
    <span
      className="absolute left-1/2 top-0 h-[3px] w-8 -translate-x-1/2 rounded-b-full bg-cyan"
      aria-hidden
    />
  );
}

function TabLink({
  item,
  label,
  pathname,
}: {
  item: NavItem;
  label: string;
  pathname: string;
}) {
  const active = isActive(pathname, item);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={`relative flex min-h-14 flex-col items-center justify-center gap-1 pb-2 pt-1.5 transition-colors ${
        active ? "text-cyan-deep" : "text-ink-soft"
      }`}
    >
      {active ? <ActiveBar /> : null}
      <Icon className={`size-5 ${active ? "text-cyan" : "text-ink-faint"}`} aria-hidden />
      <span className="text-[10.5px] font-semibold">{label}</span>
    </Link>
  );
}

function CenterLink({
  item,
  label,
  pathname,
}: {
  item: NavItem;
  label: string;
  pathname: string;
}) {
  const active = isActive(pathname, item);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className="relative flex min-h-14 flex-col items-center justify-end gap-1 pb-2"
    >
      {active ? <ActiveBar /> : null}
      <span
        className={`-mt-6 flex size-14 items-center justify-center rounded-full border shadow-raised transition-colors ${
          active
            ? "border-navy bg-navy text-surface"
            : "border-line bg-surface text-cyan"
        }`}
      >
        <Icon className="size-6" aria-hidden />
      </span>
      <span
        className={`text-[10.5px] font-semibold ${active ? "text-cyan-deep" : "text-ink-soft"}`}
      >
        {label}
      </span>
    </Link>
  );
}
