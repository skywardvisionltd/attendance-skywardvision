import { TriangleAlert } from "lucide-react";
import { FlashMessage } from "@/components/ui/states";
import type { FormState } from "@/server/actions/auth";

/**
 * The three answers a write can give: something was stored, a value was rejected, or the action
 * itself refused. Field-level messages still come from the field components.
 */
export function FormOutcome({ state }: { state: FormState }) {
  if (state.ok) return state.message ? <FlashMessage>{state.message}</FlashMessage> : null;

  const firstError = Object.values(state.errors ?? {})[0]?.[0];
  if (firstError) {
    return (
      <p className="flex items-center gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy">
        <TriangleAlert className="size-4 shrink-0 text-negative" aria-hidden />
        {firstError}
      </p>
    );
  }

  if (!state.message) return null;

  return (
    <p
      className="flex items-start gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy"
      role="alert"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-negative" aria-hidden />
      {state.message}
    </p>
  );
}
