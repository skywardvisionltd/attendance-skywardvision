"use client";

import { useActionState, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { deleteReportRangeAction } from "@/server/actions/reports";
import type { FormState } from "@/server/actions/auth";

const initialState: FormState = { ok: false };

/**
 * Clears the attendance behind the report on screen. The count is taken by the server with the same
 * date predicate the delete itself uses — every employee's records in the window, not only the
 * people the report is filtered to — and the password is verified before a single row goes.
 */
export function DeleteRangeControl({
  from,
  rangeLabel,
  recordCount,
  to,
}: {
  from: string;
  rangeLabel: string;
  recordCount: number;
  to: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        disabled={recordCount === 0}
        onClick={() => setOpen(true)}
        size="sm"
        variant="ghost"
      >
        <Trash2 className="size-4" aria-hidden />
        Delete this data
      </Button>

      <ConfirmDialog
        description={
          <>
            Deletes <span className="font-semibold text-navy">{recordCount}</span> attendance{" "}
            {recordCount === 1 ? "record" : "records"} between{" "}
            <span className="numeric font-semibold text-navy">{rangeLabel}</span> — every check-in
            and check-out in that window, which is what every figure on this report is built from.
            The window is cleared for{" "}
            <span className="font-semibold text-navy">every employee</span>, not only the people
            this report is filtered to. Employees, departments, credentials and settings are not
            touched. <span className="font-semibold text-navy">This cannot be undone.</span>
          </>
        }
        footer={null}
        onClose={() => setOpen(false)}
        open={open}
        title="Delete attendance in this range?"
      >
        {/* Mounted only while open, so a reopened dialog cannot still be quoting the last result. */}
        {open ? (
          <RangeDeleteForm
            from={from}
            recordCount={recordCount}
            to={to}
            onDeleted={() => setOpen(false)}
          />
        ) : null}
      </ConfirmDialog>
    </>
  );
}

function RangeDeleteForm({
  from,
  onDeleted,
  recordCount,
  to,
}: {
  from: string;
  onDeleted: () => void;
  recordCount: number;
  to: string;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    deleteReportRangeAction,
    initialState,
  );
  const errors = state.errors ?? {};

  if (state.ok) {
    return (
      <div className="flex flex-col gap-4">
        <p
          className="rounded-[8px] border border-positive/25 bg-positive-tint px-3.5 py-2.5 text-sm text-navy"
          role="status"
        >
          {state.message}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button onClick={onDeleted} size="sm" variant="secondary">
            Close
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input name="from" type="hidden" value={from} />
      <input name="to" type="hidden" value={to} />

      <Field
        errors={errors.password}
        htmlFor="report-delete-password"
        hint="Required. It is checked against your account before anything is removed."
        label="Your password"
        required
      >
        <Input
          autoComplete="current-password"
          id="report-delete-password"
          invalid={Boolean(errors.password)}
          name="password"
          type="password"
        />
      </Field>

      {state.message ? (
        <p className="text-xs font-medium text-negative" role="alert">
          {state.message}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button disabled={pending} onClick={onDeleted} size="sm" variant="secondary">
          Cancel
        </Button>
        <Button disabled={pending} size="sm" type="submit" variant="danger">
          {pending ? "Deleting…" : `Delete ${recordCount} record${recordCount === 1 ? "" : "s"}`}
        </Button>
      </div>
    </form>
  );
}
