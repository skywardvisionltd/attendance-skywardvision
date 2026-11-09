import { Download, ExternalLink, Printer } from "lucide-react";
import { QrCredentialActions } from "@/components/employee/qr-actions";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DefinitionGrid } from "@/components/ui/card";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { formatInstant } from "@/lib/time";
import type { QrCredentialView } from "@/server/qr";

export type QrPanelEmployee = {
  id: string;
  fullName: string;
  employeeCode: string;
  designation: string | null;
  departmentName: string | null;
  status: "active" | "inactive";
};

/**
 * The code itself is drawn by `/api/employees/[id]/qr`, which is only reachable by a signed-in
 * admin: the page shows the rendered image, never the token behind it.
 */
export function QrPanel({
  employee,
  credential,
  timeZone,
}: {
  employee: QrPanelEmployee;
  credential: QrCredentialView;
  timeZone: string;
}) {
  const imageHref = `/api/employees/${employee.id}/qr`;

  return (
    <Card>
      <CardHeader
        description="The credential the scanner reads. It carries a random token only — no name, code or contact detail."
        title="Employee QR Code"
      />

      {credential.state === "live" ? (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div className="flex flex-col items-center gap-3">
            <div className="rounded-[12px] border border-line bg-surface p-3 shadow-card">
              {/* eslint-disable-next-line @next/next/no-img-element -- the code is generated per
                  request and must never be cached or re-encoded by the image optimizer. */}
              <img
                alt={`QR code for ${employee.fullName} (${employee.employeeCode})`}
                className="size-[168px] sm:size-[200px]"
                height={200}
                src={imageHref}
                width={200}
              />
            </div>
            <p className="numeric text-xs text-ink-soft">{employee.employeeCode}</p>
          </div>

          <div className="min-w-0 flex-1">
            <DefinitionGrid
              columns="md"
              items={[
                { label: "Employee", value: employee.fullName },
                {
                  label: "Employee code",
                  value: <span className="numeric">{employee.employeeCode}</span>,
                },
                {
                  label: "Status",
                  value: (
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge active={employee.status === "active"} />
                      <Badge tone="positive">Credential active</Badge>
                    </div>
                  ),
                },
                {
                  label: "Generated",
                  value: credential.issuedAt ? (
                    <span className="numeric">
                      {formatInstant(credential.issuedAt, timeZone)} {timeZone}
                    </span>
                  ) : (
                    <span className="text-ink-faint">Unknown</span>
                  ),
                },
                {
                  label: "Last regeneration",
                  value: credential.lastRetiredAt ? (
                    <span className="numeric">
                      {formatInstant(credential.lastRetiredAt, timeZone)} {timeZone}
                    </span>
                  ) : (
                    <span className="text-ink-faint">Never regenerated</span>
                  ),
                },
                {
                  label: "Credentials issued",
                  value: <span className="numeric">{credential.totalIssued}</span>,
                },
              ]}
            />

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <ButtonLink
                className="min-h-9"
                href={imageHref}
                rel="noopener"
                size="sm"
                target="_blank"
                variant="secondary"
              >
                <ExternalLink className="size-4" aria-hidden />
                View full size
              </ButtonLink>
              <ButtonLink
                className="min-h-9"
                download={`skyward-${employee.employeeCode}-qr.png`}
                href={`${imageHref}?format=png`}
                size="sm"
                variant="secondary"
              >
                <Download className="size-4" aria-hidden />
                PNG
              </ButtonLink>
              <ButtonLink
                className="min-h-9"
                download={`skyward-${employee.employeeCode}-qr.svg`}
                href={`${imageHref}?format=svg`}
                size="sm"
                variant="secondary"
              >
                <Download className="size-4" aria-hidden />
                SVG
              </ButtonLink>
              <ButtonLink
                className="min-h-9"
                href={`/dashboard/employees/${employee.id}/card`}
                size="sm"
                variant="secondary"
              >
                <Printer className="size-4" aria-hidden />
                Print card
              </ButtonLink>
              <ButtonLink
                className="min-h-9"
                href={`/dashboard/employees/${employee.id}/card-export`}
                prefetch={false}
                size="sm"
                variant="secondary"
              >
                <Download className="size-4" aria-hidden />
                Card PDF
              </ButtonLink>
            </div>
          </div>
        </div>
      ) : credential.state === "unreadable" ? (
        <ErrorState
          body="A credential is on file but the sealing key no longer decrypts it, so the code cannot be redrawn. Issuing a new credential is the only fix — the old card stops being accepted either way."
          title="The stored credential cannot be displayed"
        />
      ) : (
        <EmptyState
          body="No credential is on file for this employee, so no card will be accepted by the scanner yet."
          title="No active QR credential"
        />
      )}

      <div className="mt-5 border-t border-line-soft pt-4">
        <QrCredentialActions
          employeeId={employee.id}
          employeeName={employee.fullName}
          hasCredential={credential.state === "live"}
        />
      </div>
    </Card>
  );
}
