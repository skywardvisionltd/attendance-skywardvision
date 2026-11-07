"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { controlClass, Field, Input } from "@/components/ui/field";
import { correctAttendanceAction, type MarkState } from "@/server/actions/attendance";

const initialState: MarkState = { ok: false };

/**
 * Manual correction for one stored session. The original events are never deleted: the server
 * appends two superseding events that point back at what they replace, and the reason is written
 * to the audit trail, so the panel asks for it before it will save anything.
 */
export function CorrectSessionForm({
  sessionId,
  employeeName,
  dayLabel,
  checkIn,
  checkOut,
}: {
  sessionId: string;
  employeeName: string;
  /** The company day the record belongs to — the row keeps that date even when the times move. */
  dayLabel: string;
  /** Prefilled `datetime-local` text, already expressed in the company timezone. */
  checkIn: string;
  checkOut: string;
}) {
  const [state, formAction, pending] = useActionState(correctAttendanceAction, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-[10px] bg-canvas/70 p-3.5 sm:p-4">
      <input name="sessionId" type="hidden" value={sessionId} />

      <div>
        <p className="text-sm font-semibold text-navy">
          {employeeName} — {dayLabel}
        </p>
        <p className="mt-1 text-xs text-ink-soft">
          Entered in the company timezone. The record stays on this day; only the times move.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field errors={state.errors?.checkIn} htmlFor={`check-in-${sessionId}`} label="Check-in" required>
          <Input
            defaultValue={checkIn}
            id={`check-in-${sessionId}`}
            invalid={Boolean(state.errors?.checkIn)}
            name="checkIn"
            type="datetime-local"
          />
        </Field>
        <Field
          errors={state.errors?.checkOut}
          hint="Leave blank to keep the day open."
          htmlFor={`check-out-${sessionId}`}
          label="Check-out"
        >
          <Input
            defaultValue={checkOut}
            id={`check-out-${sessionId}`}
            invalid={Boolean(state.errors?.checkOut)}
            name="checkOut"
            type="datetime-local"
          />
        </Field>
      </div>

      <Field
        errors={state.errors?.reason}
        htmlFor={`reason-${sessionId}`}
        label="Reason"
        required
      >
        <textarea
          className={`${controlClass} h-auto min-h-[4.5rem] py-2`}
          defaultValue=""
          id={`reason-${sessionId}`}
          name="reason"
          placeholder="Employee forgot to scan at the end of the shift."
          rows={2}
        />
      </Field>

      {state.message ? (
        <p
          aria-live="polite"
          className={`rounded-[8px] px-3 py-2 text-xs font-medium ${
            state.ok ? "bg-positive-tint text-positive" : "bg-negative-tint text-negative"
          }`}
        >
          {state.message}
          {state.detail ? ` ${state.detail}` : ""}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={pending} type="submit">
          {pending ? "Saving…" : "Save correction"}
        </Button>
        <span className="text-xs text-ink-faint">Needs a reason of at least eight characters.</span>
      </div>
    </form>
  );
}
