"use client";

import { useEffect } from "react";
import { CircleCheck, LogIn, LogOut, ScanFace, TriangleAlert, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import type { ScanMode } from "@/components/scanner/scan-confirmation";
import type { RecognitionState } from "@/server/actions/faces";

type Match = Extract<RecognitionState, { kind: "matched" }>;

const COPY = {
  check_in: {
    title: "Confirm employee check-in?",
    approve: "Approve check-in",
    blocked:
      "This employee is already checked in for today. Choose CHECK-OUT to record a departure.",
  },
  check_out: {
    title: "Confirm employee check-out?",
    approve: "Approve check-out",
    blocked: "This employee has no open check-in for today. Choose CHECK-IN first.",
  },
} as const;

/**
 * The pause between a match and the record.
 *
 * Recognition and approval are two separate operations on purpose: the engine only ever produced an
 * opinion about a template, and this is where a human being decides that the person standing at the
 * desk is the person that opinion describes. Nothing here is written by the match — the ticket the
 * server sealed for this specific result is what the approval sends back.
 */
export function FaceConfirmation({
  match,
  mode,
  pending,
  onApprove,
  onCancel,
}: {
  match: Match;
  mode: ScanMode;
  pending: boolean;
  onApprove: () => void;
  onCancel: () => void;
}) {
  const employee = match.employee;
  const copy = COPY[mode];
  const allowed = !match.completed && (mode === "check_in" ? match.canCheckIn : match.canCheckOut);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) onCancel();
    };
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [onCancel, pending]);

  return (
    <div
      aria-labelledby="face-confirm-title"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-navy/60 backdrop-blur-[2px] sm:items-center sm:p-6"
      role="dialog"
    >
      <div className="relative w-full max-w-md rounded-t-[16px] border border-line bg-surface shadow-raised sm:rounded-[16px]">
        <div className="flex items-start justify-between gap-3 border-b border-line-soft px-5 pb-3.5 pt-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-deep">
              {mode === "check_in" ? (
                <LogIn className="size-3.5" aria-hidden />
              ) : (
                <LogOut className="size-3.5" aria-hidden />
              )}
              {mode === "check_in" ? "Check-in mode" : "Check-out mode"}
            </p>
            <h2 className="mt-1 text-lg font-semibold leading-tight text-navy" id="face-confirm-title">
              {copy.title}
            </h2>
          </div>
          <button
            aria-label="Cancel and go back to the camera"
            className="rounded-md p-1.5 text-ink-soft transition-colors hover:bg-canvas hover:text-navy"
            disabled={pending}
            onClick={onCancel}
            type="button"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div className="flex flex-col gap-4 px-5 py-4">
          <div className="flex flex-col items-center gap-2 text-center">
            <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size="xl" tone="navy" />
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold leading-tight text-navy">
                {employee.fullName}
              </p>
              <p className="numeric mt-0.5 text-sm text-ink-soft">{employee.employeeCode}</p>
            </div>
            <StatusBadge active={employee.status === "active"} />
          </div>

          <dl className="grid gap-x-4 gap-y-3 rounded-[8px] bg-canvas px-3.5 py-3 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                Designation
              </dt>
              <dd className="mt-1 truncate text-sm text-navy">
                {employee.designation ?? <span className="text-ink-faint">Not recorded</span>}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                Department
              </dt>
              <dd className="mt-1 truncate text-sm text-navy">
                {employee.departmentName ?? (
                  <span className="text-ink-faint">{UNTITLED_DEPARTMENT}</span>
                )}
              </dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                Current attendance status
              </dt>
              <dd className="numeric mt-1 text-sm text-navy">{match.currentState}</dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                Match strength
              </dt>
              <dd className="numeric mt-1 text-sm text-navy">
                {match.confidence.toFixed(3)} — the server compared this frame against every
                registered face and stopped because no other candidate was close enough to be a
                second option.
              </dd>
            </div>
          </dl>

          {match.completed ? (
            <div className="flex items-start gap-3 rounded-[8px] border border-positive/25 bg-positive-tint px-3.5 py-3">
              <CircleCheck className="mt-0.5 size-5 shrink-0 text-positive" aria-hidden />
              <p className="text-xs leading-relaxed text-ink">
                <span className="block text-sm font-semibold text-navy">Attendance completed</span>
                Both marks for this workday are already recorded. Use a correction on the attendance
                page to change them.
              </p>
            </div>
          ) : null}

          {!match.completed && !allowed ? (
            <div className="flex items-start gap-3 rounded-[8px] border border-caution/30 bg-caution-tint px-3.5 py-3">
              <TriangleAlert className="mt-0.5 size-5 shrink-0 text-caution" aria-hidden />
              <p className="text-xs leading-relaxed text-ink">{copy.blocked}</p>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <Button
              className="h-12 w-full text-[15px] uppercase tracking-[0.08em]"
              disabled={pending || !allowed}
              onClick={onApprove}
              variant="primary"
            >
              {mode === "check_in" ? (
                <LogIn className="size-5" aria-hidden />
              ) : (
                <LogOut className="size-5" aria-hidden />
              )}
              {pending ? "Recording…" : copy.approve}
            </Button>
            <p className="text-center text-xs leading-relaxed text-ink-soft">
              Nothing is written until you approve. If this is not the person in the photograph,
              cancel and use the QR scanner or a manual mark instead.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line-soft px-5 py-3">
          <Button disabled={pending} onClick={onCancel} size="sm" variant="ghost">
            Cancel and rescan
          </Button>
          <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
            <ScanFace className="size-3.5" aria-hidden />
            Template matched
          </span>
        </div>
      </div>
    </div>
  );
}
