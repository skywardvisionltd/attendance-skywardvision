"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye, Power, PowerOff, RefreshCw, Trash2, UserRound } from "lucide-react";
import { ActionMenu, type MenuItem } from "@/components/ui/menu";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { faceStatusLabel } from "@/components/face/face-status";
import {
  deleteFaceRegistrationAction,
  setFaceRegistrationActiveAction,
  type FaceFormState,
} from "@/server/actions/faces";
import type { FaceRegistrationStatus } from "@/server/queries";

/**
 * Only what this menu and the details dialog display crosses into the browser. Deliberately absent:
 * the sealed template columns, which no client payload is ever given, and the employee's contact
 * details, which belong to the roster page.
 */
export type FaceRegistrationRow = {
  employeeId: string;
  profileId: string | null;
  fullName: string;
  employeeCode: string;
  status: FaceRegistrationStatus;
  sampleCount: number | null;
  modelLabel: string | null;
  embeddingDim: number | null;
  registeredOn: string;
  updatedOn: string;
  consentOn: string;
  enrolledBy: string;
};

export const FACE_ENROLLMENT_PATH = "/dashboard/face-scanner/faces/new";

export function FaceRegistrationActions({ row }: { row: FaceRegistrationRow }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<null | "view" | "disable" | "enable" | "delete">(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const open = (next: typeof dialog) => {
    setNotice(null);
    setDialog(next);
  };

  const toggle = (active: boolean) => {
    const profileId = row.profileId;
    if (!profileId) return;

    startTransition(async () => {
      const data = new FormData();
      data.set("profileId", profileId);
      data.set("active", String(active));

      const result = await setFaceRegistrationActiveAction({ ok: false }, data);
      if (result?.ok) {
        setDialog(null);
        router.refresh();
        return;
      }
      setNotice(result.message ?? "The registration was not updated.");
    });
  };

  const items: MenuItem[] = [
    { kind: "action", label: "View details", icon: Eye, onSelect: () => open("view") },
    {
      kind: "link",
      label: "Employee record",
      href: `/dashboard/employees/${row.employeeId}`,
      icon: UserRound,
    },
  ];

  if (row.profileId) {
    items.push({
      kind: "action",
      label: row.status === "disabled" ? "Enable recognition" : "Disable recognition",
      icon: row.status === "disabled" ? Power : PowerOff,
      onSelect: () => open(row.status === "disabled" ? "enable" : "disable"),
    });
  } else {
    // A person with no live template is the reason this page exists: the row has to offer the way
    // to fix it, not only a description of what is missing.
    items.push({
      kind: "link",
      label: "Register face",
      href: `${FACE_ENROLLMENT_PATH}?employee=${row.employeeId}`,
      icon: RefreshCw,
    });
  }

  if (row.profileId) {
    items.push({
      kind: "action",
      label: "Delete registration",
      icon: Trash2,
      tone: "danger",
      onSelect: () => open("delete"),
    });
  }

  return (
    <>
      <ActionMenu items={items} label={`Actions for ${row.fullName}`} />

      <ConfirmDialog
        description={
          <>
            <span className="font-semibold text-navy">{row.fullName}</span> stays on the roster and
            keeps their attendance history; only the face registration is switched off. Their
            template remains sealed in the database, ready to be turned back on or deleted.
          </>
        }
        footer={
          <>
            <Button onClick={() => setDialog(null)} size="sm" variant="secondary">
              Cancel
            </Button>
            <Button disabled={pending} onClick={() => toggle(false)} size="sm" variant="danger">
              {pending ? "Saving…" : "Disable recognition"}
            </Button>
          </>
        }
        onClose={() => setDialog(null)}
        open={dialog === "disable"}
        title="Stop matching this face?"
      >
        {notice ? <Refusal message={notice} /> : null}
      </ConfirmDialog>

      <ConfirmDialog
        description={
          <>
            <span className="font-semibold text-navy">{row.fullName}</span> will be matched again by
            the face scanner, using the template already on file.
          </>
        }
        footer={
          <>
            <Button onClick={() => setDialog(null)} size="sm" variant="secondary">
              Cancel
            </Button>
            <Button disabled={pending} onClick={() => toggle(true)} size="sm" variant="primary">
              {pending ? "Saving…" : "Enable recognition"}
            </Button>
          </>
        }
        onClose={() => setDialog(null)}
        open={dialog === "enable"}
        title="Match this face again?"
      >
        {notice ? <Refusal message={notice} /> : null}
      </ConfirmDialog>

      <DetailsDialog onClose={() => setDialog(null)} open={dialog === "view"} row={row} />

      <DeleteDialog
        onClose={() => setDialog(null)}
        onDeleted={() => {
          setDialog(null);
          router.refresh();
        }}
        open={dialog === "delete"}
        row={row}
      />
    </>
  );
}

function Refusal({ message }: { message: string }) {
  return (
    <p className="rounded-[8px] border border-negative/25 bg-negative-tint px-3 py-2 text-sm text-navy">
      {message}
    </p>
  );
}

function DetailsDialog({
  row,
  open,
  onClose,
}: {
  row: FaceRegistrationRow;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      description={
        row.status === "not_registered" ? (
          <>
            No face template is stored for{" "}
            <span className="font-semibold text-navy">{row.fullName}</span>, so the scanner cannot
            match them. Register a face from the enrollment flow — it captures several samples and
            writes only after you confirm them.
          </>
        ) : (
          <>
            What is on file for <span className="font-semibold text-navy">{row.fullName}</span>. The
            template itself is stored encrypted, is never shown here, and never reaches this page.
          </>
        )
      }
      footer={null}
      onClose={onClose}
      open={open}
      title="Face registration details"
    >
      <dl className="grid gap-x-4 gap-y-3 rounded-[8px] bg-canvas px-3.5 py-3 sm:grid-cols-2">
        <Detail label="Employee code" value={row.employeeCode} numeric />
        <Detail label="Registration" value={faceStatusLabel(row.status)} />
        <Detail
          label="Samples stored"
          value={row.sampleCount === null ? "—" : String(row.sampleCount)}
          numeric
        />
        <Detail label="Model" value={row.modelLabel ?? "—"} />
        <Detail
          label="Embedding length"
          value={row.embeddingDim === null ? "—" : `${row.embeddingDim} floats`}
          numeric
        />
        <Detail label="Registered on" value={row.registeredOn} numeric />
        <Detail label="Last updated" value={row.updatedOn} numeric />
        <Detail label="Consent recorded" value={row.consentOn} numeric />
        <Detail label="Enrolled by" value={row.enrolledBy} />
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <ButtonLink href={`${FACE_ENROLLMENT_PATH}?employee=${row.employeeId}`} size="sm" variant="secondary">
          <RefreshCw className="size-4" aria-hidden />
          {row.status === "not_registered" ? "Register face" : "Re-register"}
        </ButtonLink>
        <Button disabled={false} onClick={onClose} size="sm" variant="ghost">
          Close
        </Button>
      </div>
    </ConfirmDialog>
  );
}

function Detail({
  label,
  value,
  numeric = false,
}: {
  label: string;
  value: string;
  numeric?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
        {label}
      </dt>
      <dd className={`mt-1 truncate text-sm text-navy ${numeric ? "numeric" : ""}`}>{value}</dd>
    </div>
  );
}

/**
 * The fifth irreversible delete in the portal. It destroys one biometric template and nothing else,
 * and the password is checked server-side before a row is touched — the same rule the other four
 * follow, because there is no archive of what was removed.
 */
function DeleteDialog({
  row,
  open,
  onClose,
  onDeleted,
}: {
  row: FaceRegistrationRow;
  open: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    const profileId = row.profileId;
    if (!profileId) return;

    startTransition(async () => {
      const data = new FormData();
      data.set("profileId", profileId);
      data.set("password", password);

      const result: FaceFormState = await deleteFaceRegistrationAction({ ok: false }, data);
      if (result?.ok) {
        setPassword("");
        setMessage(null);
        onDeleted();
        return;
      }

      setPassword("");
      setMessage(result.errors?.password?.[0] ?? result.message ?? "The registration was not deleted.");
    });
  };

  return (
    <ConfirmDialog
      description={
        <>
          Deleting the face registration of{" "}
          <span className="font-semibold text-navy">{row.fullName}</span> (
          <span className="numeric">{row.employeeCode}</span>) destroys their stored template and
          its samples. The employee record, the QR credential and every attendance day they already
          have are untouched. There is no undo and no archive — they would have to sit in front of
          the camera again.
        </>
      }
      footer={null}
      onClose={() => {
        setPassword("");
        setMessage(null);
        onClose();
      }}
      open={open}
      title="Delete this face registration permanently?"
    >
      <div className="flex flex-col gap-4">
        {message ? <Refusal message={message} /> : null}

        <Field
          htmlFor={`face-delete-password-${row.employeeId}`}
          label="Your password"
          hint="Checked before anything is removed."
          required
        >
          <Input
            autoComplete="current-password"
            disabled={pending}
            id={`face-delete-password-${row.employeeId}`}
            onChange={(event) => setPassword(event.currentTarget.value)}
            type="password"
            value={password}
          />
        </Field>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button disabled={pending} onClick={onClose} size="sm" variant="secondary">
            Cancel
          </Button>
          <Button disabled={pending || password.length === 0} onClick={submit} size="sm" variant="danger">
            {pending ? "Deleting…" : "Delete registration"}
          </Button>
        </div>
      </div>
    </ConfirmDialog>
  );
}
