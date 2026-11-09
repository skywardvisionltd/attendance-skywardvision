"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, ShieldCheck, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { MiniStat } from "@/components/ui/stat";
import { resetSiteAction } from "@/server/actions/settings";
import type { ResetTally } from "@/server/deletion";

/** Every count the wipe destroys, in the order the tally reports them. */
const REMOVAL_ROWS: { key: keyof ResetTally; label: string }[] = [
  { key: "employees", label: "Employees" },
  { key: "departments", label: "Departments" },
  { key: "attendanceSessions", label: "Attendance days" },
  { key: "attendanceEvents", label: "Check-in/out events" },
  { key: "credentials", label: "QR credentials" },
  { key: "faceProfiles", label: "Face registrations" },
  { key: "recognitionLogs", label: "Recognition attempts" },
  { key: "profiles", label: "Public profiles" },
  { key: "addresses", label: "Public addresses" },
  { key: "links", label: "Active share links" },
];

/** Which half of the dialog refused, so the message lands under the right control. */
type Refusal = { field: "confirmWord" | "password" | "form"; text: string };

/**
 * The one control in the portal that destroys data wholesale, so it sits apart from the saved
 * settings above it and asks for the typed word *and* the password. Both are checked server-side
 * before a single row is removed, and the counts here are read from the database by the page: the
 * admin sees how much is about to go before clicking anything, and the numbers are never invented.
 */
export function SettingsReset({ tally }: { tally: ResetTally }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [pending, startTransition] = useTransition();

  const rows = REMOVAL_ROWS.map((row) => ({ label: row.label, value: tally[row.key] }));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const nothingToRemove = total === 0;

  const close = () => {
    setOpen(false);
    setRefusal(null);
  };

  const submit = () => {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);

    startTransition(async () => {
      const result = await resetSiteAction(
        String(data.get("password") ?? ""),
        String(data.get("confirmWord") ?? ""),
      );

      if (result.ok === false) {
        setRefusal({
          field: result.errors?.password
            ? "password"
            : result.errors?.confirmWord
              ? "confirmWord"
              : "form",
          text:
            result.errors?.password?.[0] ??
            result.errors?.confirmWord?.[0] ??
            result.message ??
            "Nothing was removed.",
        });
        return;
      }

      form.reset();
      close();
      router.push("/dashboard/settings?reset=1");
      router.refresh();
    });
  };

  const wordError = refusal?.field === "confirmWord" ? [refusal.text] : undefined;
  const passwordError = refusal?.field === "password" ? [refusal.text] : undefined;
  const formError = refusal?.field === "form" && !pending ? refusal.text : null;

  return (
    <>
      <Card className="overflow-hidden" padded={false}>
        <div className="flex items-start gap-3 border-b border-negative/20 bg-negative-tint px-4 py-4 sm:px-5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface ring-1 ring-negative/25">
            <TriangleAlert className="size-4 text-negative" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-navy">Reset the site</h2>
            <p className="mt-1 text-sm text-ink-soft">
              Empties the company data listed below in one irreversible step. Nothing in the portal
              can undo it — the only way back is a database snapshot taken beforehand with
              <code className="ml-1 rounded bg-surface px-1.5 py-0.5 font-mono text-[11px]">
                npm run db:backup
              </code>
              .
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-5 px-4 py-4 sm:px-5 sm:py-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
              Counted in the database right now
            </p>
            <div className="mt-2 divide-y divide-line-soft rounded-[8px] border border-line px-3 py-1">
              {rows.map((row) => (
                <MiniStat key={row.label} label={row.label} value={row.value} />
              ))}
            </div>
          </div>

          <p className="flex items-start gap-2.5 text-sm text-ink">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-cyan-deep" aria-hidden />
            <span>
              Kept: your admin account and password, the company settings on this page, and the
              public directory configuration.
            </span>
          </p>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line-soft pt-4">
            <Button
              disabled={nothingToRemove || pending}
              onClick={() => setOpen(true)}
              variant="danger"
            >
              <RotateCcw className="size-4" aria-hidden />
              Reset the site
            </Button>
            <p className="text-xs text-ink-faint">
              {nothingToRemove
                ? "Nothing to reset — no employees, departments or attendance are stored."
                : "Asks for the word RESET and your password before anything is removed."}
            </p>
          </div>
        </div>
      </Card>

      <ConfirmDialog
        description={
          <>
            This removes <span className="font-semibold text-navy">{tally.employees}</span>{" "}
            employee{tally.employees === 1 ? "" : "s"},{" "}
            <span className="font-semibold text-navy">{tally.departments}</span> department
            {tally.departments === 1 ? "" : "s"} and{" "}
            <span className="font-semibold text-navy">{tally.attendanceSessions}</span> attendance{" "}
            {tally.attendanceSessions === 1 ? "day" : "days"}, along with every QR credential, public
            profile, public address and share link. Your account, these company settings and the
            directory configuration stay.{" "}
            <span className="font-semibold text-negative">This cannot be undone.</span>
          </>
        }
        footer={null}
        onClose={close}
        open={open}
        title="Reset the entire site?"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          ref={formRef}
        >
          <Field
            errors={wordError}
            htmlFor="reset-confirm-word"
            label="Type RESET to confirm"
            required
          >
            <Input
              autoComplete="off"
              className="tracking-[0.14em]"
              id="reset-confirm-word"
              invalid={Boolean(wordError)}
              name="confirmWord"
              placeholder="RESET"
              required
            />
          </Field>

          <Field
            errors={passwordError}
            htmlFor="reset-password"
            label="Your password"
            hint="Checked against your account before anything is destroyed."
            required
          >
            <Input
              autoComplete="current-password"
              id="reset-password"
              invalid={Boolean(passwordError)}
              name="password"
              required
              type="password"
            />
          </Field>

          {formError ? (
            <p className="flex items-center gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy" role="alert">
              <TriangleAlert className="size-4 shrink-0 text-negative" aria-hidden />
              {formError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button disabled={pending} onClick={close} size="sm" variant="secondary">
              Cancel
            </Button>
            <Button disabled={pending} size="sm" type="submit" variant="danger">
              {pending ? "Resetting…" : "Reset the site"}
            </Button>
          </div>
        </form>
      </ConfirmDialog>
    </>
  );
}
