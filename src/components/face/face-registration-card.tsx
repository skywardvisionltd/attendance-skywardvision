import Link from "next/link";
import { FaceStatusBadge } from "@/components/face/face-status";
import { FaceRegistrationActions, type FaceRegistrationRow } from "@/components/face/face-registration-actions";
import { Avatar } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/ui/badge";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import type { FaceRegistrationRecord } from "@/server/queries";

/** The subset of a table row a phone shows; the rest stays in the server component. */
export function faceActionRow(
  row: FaceRegistrationRecord,
  dates: {
    registeredOn: string;
    updatedOn: string;
    consentOn: string;
  },
): FaceRegistrationRow {
  return {
    employeeId: row.employeeId,
    profileId: row.profileId,
    fullName: row.fullName,
    employeeCode: row.employeeCode,
    status: row.status,
    sampleCount: row.sampleCount,
    modelLabel: row.modelId ? `${row.modelId}${row.modelVersion ? ` · ${row.modelVersion}` : ""}` : null,
    embeddingDim: row.embeddingDim,
    registeredOn: dates.registeredOn,
    updatedOn: dates.updatedOn,
    consentOn: dates.consentOn,
    enrolledBy: row.enrolledByAdminName ?? "—",
  };
}

export function FaceRegistrationCard({
  row,
  actionRow,
}: {
  row: FaceRegistrationRecord;
  actionRow: FaceRegistrationRow;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar name={row.fullName} photoUrl={row.photoUrl} size="md" />
          <Link
            className="min-w-0 flex-1 rounded transition-colors hover:text-cyan-deep"
            href={`/dashboard/employees/${row.employeeId}`}
          >
            <span className="block truncate text-sm font-semibold text-navy">{row.fullName}</span>
            <span className="numeric mt-0.5 block truncate text-xs text-ink-soft">
              {row.employeeCode}
            </span>
          </Link>
        </div>
        <FaceRegistrationActions row={actionRow} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FaceStatusBadge status={row.status} />
        <StatusBadge active={row.employeeStatus === "active"} />
        {row.departmentName ? (
          <span className="truncate text-xs font-medium text-ink-soft">{row.departmentName}</span>
        ) : (
          <span className="text-xs text-ink-faint">{UNTITLED_DEPARTMENT}</span>
        )}
      </div>

      <dl className="grid gap-2 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-ink-faint">Designation</dt>
          <dd className="min-w-0 truncate text-right text-ink">
            {row.designation ?? <span className="text-ink-faint">Not set</span>}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-ink-faint">Samples on file</dt>
          <dd className="numeric text-right text-ink">
            {row.sampleCount === null ? "—" : row.sampleCount}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-ink-faint">Registered</dt>
          <dd className="numeric text-right text-ink">{actionRow.registeredOn}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-ink-faint">Last updated</dt>
          <dd className="numeric text-right text-ink">{actionRow.updatedOn}</dd>
        </div>
      </dl>
    </article>
  );
}
