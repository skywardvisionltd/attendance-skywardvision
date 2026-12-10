"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { MoreHorizontal } from "lucide-react";

export type MenuItem =
  | { kind: "link"; label: string; href: string; icon: LucideIcon }
  | {
      kind: "action";
      label: string;
      icon: LucideIcon;
      onSelect: () => void;
      tone?: "default" | "danger";
    };

/**
 * The menu is positioned fixed against the trigger because table shells scroll
 * horizontally; an absolutely positioned popover would be clipped by that container.
 */
export function ActionMenu({
  label,
  items,
  className = "",
}: {
  label: string;
  items: MenuItem[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [panelHeight, setPanelHeight] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (open && triggerRef.current) setRect(triggerRef.current.getBoundingClientRect());
  }, [open]);

  // The panel is taller than the trigger's remaining margin near the viewport bottom, so the
  // clamp uses its measured height; the layout-effect re-render lands before paint, so the
  // first (unclamped) position is never shown.
  useLayoutEffect(() => {
    if (open && panelRef.current) {
      const height = panelRef.current.offsetHeight;
      setPanelHeight((prev) => (prev === height ? prev : height));
    }
  }, [open, items]);

  useEffect(() => {
    if (!open) return;

    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !panelRef.current?.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  const panelWidth = 220;
  const top = rect
    ? Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - panelHeight - 12))
    : 0;
  const left = rect ? Math.max(8, Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 8)) : 0;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        className={`inline-flex size-9 items-center justify-center rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy ${className}`}
      >
        <MoreHorizontal className="size-4.5" aria-hidden />
      </button>

      {open && rect ? (
        <div
          ref={panelRef}
          role="menu"
          className="fixed z-50 overflow-hidden rounded-[10px] border border-line bg-surface py-1 shadow-overlay"
          style={{ top, left, width: panelWidth }}
        >
          {items.map((item) => {
            const Icon = item.icon;
            const shared =
              "flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium transition-colors";

            if (item.kind === "link") {
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className={`${shared} text-navy hover:bg-canvas`}
                >
                  <Icon className="size-4 shrink-0 text-ink-soft" aria-hidden />
                  {item.label}
                </Link>
              );
            }

            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={`${shared} ${
                  item.tone === "danger"
                    ? "text-negative hover:bg-negative-tint"
                    : "text-navy hover:bg-canvas"
                }`}
              >
                <Icon
                  className={`size-4 shrink-0 ${item.tone === "danger" ? "text-negative" : "text-ink-soft"}`}
                  aria-hidden
                />
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
