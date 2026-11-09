"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navSections, isActive } from "@/components/layout/nav-items";

export function SidebarNav({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  return (
    <nav className="flex flex-col gap-6" aria-label="Dashboard">
      {navSections.map((section, sectionIndex) => (
        <div
          className={`flex flex-col gap-1 ${
            collapsed && sectionIndex > 0 ? "border-t border-navy-soft pt-5" : ""
          }`}
          key={section.label}
        >
          {collapsed ? null : (
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-surface/40">
              {section.label}
            </p>
          )}
          {section.items.map((item) => {
            const active = isActive(pathname, item);
            const Icon = item.icon;
            return (
              <Link
                className={`group relative flex min-h-10 items-center gap-3 rounded-[8px] px-3 py-2 text-sm font-medium transition-colors ${
                  collapsed ? "justify-center px-0" : item.child ? "pl-9 text-[13px]" : ""
                } ${
                  active
                    ? "bg-navy-hover text-surface"
                    : "text-surface/65 hover:bg-navy-hover/70 hover:text-surface"
                }`}
                href={item.href}
                key={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                title={collapsed ? item.label : undefined}
              >
                {active ? (
                  <span
                    className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-cyan"
                    aria-hidden
                  />
                ) : null}
                <Icon
                  className={`size-4.5 shrink-0 ${active ? "text-cyan" : "text-surface/50 group-hover:text-surface/80"}`}
                  aria-hidden
                />
                <span className={collapsed ? "sr-only" : ""}>{item.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
