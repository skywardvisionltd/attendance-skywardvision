import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { BrandLogo } from "@/components/brand/brand";
import { PrintButton } from "@/components/employee/print-button";
import { Avatar } from "@/components/ui/avatar";
import { ButtonLink } from "@/components/ui/button";
import { PageContainer } from "@/components/ui/page";
import { requireAdmin } from "@/lib/auth";
import { formatInstant } from "@/lib/time";
import { getEmployee, getSettings } from "@/server/queries";
import { peekProfileAdminView } from "@/server/profiles";
import { getQrCredentialView } from "@/server/qr";

export const metadata = { title: "Employee QR card — Skyward Vision" };
export const instant = false;

/**
 * Sized for a portrait card and laid out to survive paper: the shell disappears through the
 * print rules in `globals.css`, brand fills are forced with `data-print-card`, and nothing on
 * the card is decorative — every line is a field the scanner operator has to compare against.
 */
export default async function EmployeeQrCardPage(props: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();

  const { id } = await props.params;
  const employee = await getEmployee(id);
  if (!employee) notFound();

  const [settings, credential, profile] = await Promise.all([
    getSettings(),
    getQrCredentialView(employee.id),
    peekProfileAdminView(employee.id),
  ]);

  // The second code only earns its place when the admin switched it on and the address still opens.
  const profileQr = Boolean(
    profile?.cardProfileQr && profile.status === "published" && profile.link.state === "live",
  );

  const details = [
    { label: "Designation", value: employee.designation },
    { label: "Department", value: employee.departmentName },
  ].filter((item) => item.value);

  return (
    <PageContainer>
      <div className="mx-auto flex w-full max-w-[22rem] flex-col gap-4">
        <nav className="no-print flex items-center justify-between gap-3">
          <ButtonLink
            href={`/dashboard/employees/${employee.id}`}
            size="sm"
            variant="ghost"
            className="-ml-2"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Back to profile
          </ButtonLink>
          <div className="flex items-center gap-2">
            <PrintButton label="Print card" />
            <ButtonLink
              href={`/dashboard/employees/${employee.id}/card-export`}
              size="sm"
              variant="secondary"
            >
              <Download className="size-4" aria-hidden />
              PDF
            </ButtonLink>
          </div>
        </nav>

        <article
          className="flex flex-col overflow-hidden rounded-[16px] border border-line bg-surface shadow-raised"
          data-print-card
        >
          <header className="flex items-center justify-between gap-3 bg-navy px-4 py-3.5">
            <BrandLogo heightClass="h-8" tone="dark" />
            <p className="text-right text-[10px] font-semibold uppercase tracking-[0.16em] text-surface/75">
              Attendance
              <br />
              card
            </p>
          </header>

          <div className="flex flex-col items-center gap-3 px-4 py-5 text-center">
            <Avatar
              name={employee.fullName}
              photoUrl={employee.photoUrl}
              size="xl"
              tone="navy"
            />
            <div className="min-w-0">
              <h1 className="text-balance text-lg font-semibold leading-tight text-navy">
                {employee.fullName}
              </h1>
              <p className="numeric mt-1 text-sm text-cyan-deep">{employee.employeeCode}</p>
            </div>

            {details.length ? (
              <dl className="mt-1 w-full space-y-1 border-y border-line-soft py-3 text-left">
                {details.map((item) => (
                  <div key={item.label} className="flex items-baseline gap-2">
                    <dt className="w-[6.5rem] shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                      {item.label}
                    </dt>
                    <dd className="min-w-0 flex-1 truncate text-[13px] text-navy">{item.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}

            {credential.payload || profileQr ? (
              <div
                className={`mt-1 flex gap-3 ${
                  profileQr && credential.payload ? "items-start justify-between" : "flex-col items-center"
                }`}
              >
                {credential.payload ? (
                  <QrPlate
                    alt={`Attendance QR code for ${employee.fullName}`}
                    label="Attendance"
                    pixel={profileQr && credential.payload ? 126 : 190}
                    src={`/api/employees/${employee.id}/qr?format=svg`}
                  />
                ) : null}

                {profileQr ? (
                  <QrPlate
                    alt={`Public profile QR code for ${employee.fullName}`}
                    label="My profile"
                    pixel={profileQr && credential.payload ? 126 : 190}
                    src={`/api/employees/${employee.id}/qr?format=svg&kind=profile`}
                  />
                ) : null}
              </div>
            ) : (
              <p className="no-print mt-2 rounded-[8px] border border-caution/25 bg-caution-tint px-3 py-2 text-xs text-navy">
                {credential.state === "unreadable"
                  ? "The stored credential cannot be redrawn. Regenerate it from the profile before printing."
                  : "This employee has no active QR credential. Generate one from the profile before printing."}
              </p>
            )}

            <p className="text-[11px] leading-relaxed text-ink-soft">
              Present this card at the entrance and have the administrator scan the attendance code
              on their device. Confirm the check-in or check-out on the scanner screen — the scan
              alone does not record attendance.
              {profileQr
                ? " The other code opens the public profile in any camera app, and stops working the moment that link is revoked or regenerated."
                : null}
            </p>
          </div>

          <footer className="flex items-center justify-between gap-3 border-t border-line bg-canvas px-4 py-2.5">
            <span className="truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
              {settings.companyName}
            </span>
            <span className="numeric shrink-0 text-[10px] text-ink-faint">
              {credential.issuedAt
                ? `Issued ${formatInstant(credential.issuedAt, settings.timezone)}`
                : "Not issued"}
            </span>
          </footer>
        </article>

        <p className="no-print text-center text-xs text-ink-faint">
          Prints on one page. In the print dialog choose background graphics if the header band
          looks pale. The PDF download is sized for a CR80 card printer.
        </p>
      </div>
    </PageContainer>
  );
}

/**
 * A QR plate drawn by `/api/employees/[id]/qr`, which returns image bytes only — the credential or
 * share secret behind the code never reaches this document.
 */
function QrPlate({
  alt,
  label,
  pixel,
  src,
}: {
  alt: string;
  label: string;
  pixel: number;
  src: string;
}) {
  return (
    <figure className="flex min-w-0 flex-col items-center gap-1.5">
      {/* eslint-disable-next-line @next/next/no-img-element -- the code is drawn per request and
          must not be cached or re-encoded. */}
      <img
        alt={alt}
        className="max-w-full rounded-[8px] border border-line bg-surface p-1.5"
        height={pixel}
        src={src}
        width={pixel}
      />
      <figcaption className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
        {label}
      </figcaption>
    </figure>
  );
}
