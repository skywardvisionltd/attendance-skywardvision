"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Native `<dialog>` is used so Escape, backdrop click and focus containment work on
 * touch devices without a portal library.
 */
export function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  children?: ReactNode;
  /** Pass `null` when the dialog body carries its own actions, e.g. a form. */
  footer?: ReactNode | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-[12px] border border-line bg-surface p-0 text-navy shadow-overlay open:backdrop:bg-navy/45"
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-[15px] font-semibold text-navy">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="-m-1.5 size-8 shrink-0 rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
          >
            <X className="mx-auto size-4" aria-hidden />
          </button>
        </div>
        <div className="text-sm leading-relaxed text-ink-soft">{description}</div>
        {children}
        {footer === null ? null : (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {footer ?? (
              <Button variant="secondary" size="sm" onClick={onClose}>
                Cancel
              </Button>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
