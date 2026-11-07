"use client";

import { useTransition } from "react";
import { CircleCheck, LogIn, LogOut } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { recordScanAction, type MarkState, type ScanState } from "@/server/actions/attendance";

type Identified = Extract<ScanState, { kind: "valid" }>;

/**
 * The pause between the scan and the record. Everything on this panel was decided by the server
 * from the credential alone, and nothing is written until the administrator presses one button.
 */
export function ScanConfirmation({
  scan,
  payload,
  onRecorded,
  onCancel,
}: {
  scan: Identified;
  payload: string;
  onRecorded: (result: MarkState) => void;
  onCancel: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const employee = scan.employee;

  const mark = (action: "check_in" | "check_out") => {
    startTransition(async () => {
      const data = new FormData();
      data.set("payload", payload);
      data.set("action", action);
      onRecorded(await recordScanAction({ ok: false }, data));
    });
  };

  return (
    <div className="flex flex-col gap-4 rounded-[12px] border border-cyan/30 bg-surface p-4 shadow-raised">
      <div className="flex items-start gap-3">
        <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size="lg" tone="navy" />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-deep">
            Credential verified
          </p>
          <h2 className="mt-1 truncate text-lg font-semibold leading-tight text-navy">
            {employee.fullName}
          </h2>
          <p className="numeric mt-0.5 text-sm text-ink-soft">
            {employee.employeeCode}
            {employee.designation ? ` · ${employee.designation}` : ""}
          </p>
        </div>
      </div>

      <dl className="grid gap-x-4 gap-y-3 rounded-[8px] bg-canvas px-3.5 py-3 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
            Department
          </dt>
          <dd className="mt-1 truncate text-sm text-navy">
            {employee.departmentName ?? <span className="text-ink-faint">Not assigned</span>}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
            Employment status
          </dt>
          <dd className="mt-1">
            <StatusBadge active={employee.status === "active"} />
          </dd>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
            Today so far
          </dt>
          <dd className="numeric mt-1 text-sm text-navy">{scan.currentState}</dd>
        </div>
      </dl>

      {scan.completed ? (
        <div className="flex items-start gap-3 rounded-[8px] border border-positive/25 bg-positive-tint px-3.5 py-3">
          <CircleCheck className="mt-0.5 size-5 shrink-0 text-positive" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-navy">ATTENDANCE COMPLETED</p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink">
              Both marks for this workday are already recorded. Use a correction on the attendance
              page to change them.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button
            className="h-12 w-full text-[15px] uppercase tracking-[0.08em]"
            disabled={pending}
            onClick={() => mark(scan.canCheckOut ? "check_out" : "check_in")}
            variant="primary"
          >
            {scan.canCheckOut ? (
              <>
                <LogOut className="size-5" aria-hidden />
                Mark check out
              </>
            ) : (
              <>
                <LogIn className="size-5" aria-hidden />
                Mark check in
              </>
            )}
          </Button>
          <p className="text-center text-xs text-ink-soft">
            {pending
              ? "Recording…"
              : `Nothing is written until you press this. The server stamps the time as ${
                  scan.canCheckOut ? "a check-out" : "a check-in"
                }.`}
          </p>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <Button disabled={pending} onClick={onCancel} size="sm" variant="ghost">
          Cancel and rescan
        </Button>
        <Badge tone="cyan">QR credential</Badge>
      </div>
    </div>
  );
}
