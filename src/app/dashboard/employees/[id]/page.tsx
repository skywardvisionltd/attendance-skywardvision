import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Pencil } from "lucide-react";
import { EmployeeActions } from "@/components/employee/employee-actions";
import { EmployeeAttendance } from "@/components/attendance/employee-attendance";
import { PublicProfileSection } from "@/components/public-profile/public-profile-section";
import { QrPanel } from "@/components/employee/qr-panel";
import { Avatar } from "@/components/ui/avatar";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { Card, CardHeader, DefinitionGrid } from "@/components/ui/card";
import { FlashMessage } from "@/components/ui/states";
import { PageContainer, SectionHeading } from "@/components/ui/page";
import { requireAdmin } from "@/lib/auth";
import {
  companyDayOf,
  dayBounds,
  formatCalendarDate,
  formatInstant,
  requestTime,
} from "@/lib/time";
import { getEmployee, getSettings, listEmployeeSessions } from "@/server/queries";
import { getQrCredentialView } from "@/server/qr";
import { peekProfileAdminView } from "@/server/profiles";
import { activeEmployeeSlug } from "@/server/slugs";
import { employeeUrl, publicBaseUrl } from "@/lib/public-url";
import { isUuid, readParam, type RawParams } from "@/lib/search-params";

export const metadata = { title: "Employee profile — Skyward Vision" };
export const instant = false;

const HISTORY_DAYS = 90;

export default async function EmployeeDetailPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<RawParams>;
}) {
  const [{ id }, raw] = await Promise.all([props.params, props.searchParams]);
  await requireAdmin();

  // A malformed uuid would make Postgres throw; answer 404 like the export routes do.
  if (!isUuid(id)) notFound();

  const employee = await getEmployee(id);
  if (!employee) notFound();

  const now = await requestTime();
  const settings = await getSettings();
  const window = dayBounds(settings.timezone, now);
  const historyStart = new Date(window.start.getTime() - HISTORY_DAYS * 24 * 60 * 60 * 1000);

  const companyDay = companyDayOf(settings.timezone, now);
  const sessions = await listEmployeeSessions(
    settings,
    employee.id,
    historyStart,
    window.end,
    companyDay,
    now,
  );

  const saved = readParam(raw, "saved") === "1";
  const created = readParam(raw, "created") === "1";
  const credential = await getQrCredentialView(employee.id);
  const profile = await peekProfileAdminView(employee.id);
  const slug = await activeEmployeeSlug(employee.id);
  const origin = await publicBaseUrl();
  const publicAddress = slug ? employeeUrl(origin, slug) : null;
  const historyFrom = companyDayOf(settings.timezone, historyStart);

  return (
    <PageContainer>
      <nav className="flex items-center justify-between gap-3">
        <Link
          className="inline-flex items-center gap-1.5 rounded px-1 py-1 text-sm font-medium text-ink-soft transition-colors hover:text-navy"
          href="/dashboard/employees"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Employees
        </Link>
        <ol className="flex items-center gap-1 text-xs text-ink-soft">
          <li>
            <Link className="rounded px-1 py-0.5 transition-colors hover:text-cyan-deep" href="/dashboard">
              Dashboard
            </Link>
          </li>
          <li aria-current="page" className="px-1 font-medium text-navy">
            {employee.fullName}
          </li>
        </ol>
      </nav>

      {created ? (
        <FlashMessage>
          Employee record created and a QR credential issued — the code is ready below.
        </FlashMessage>
      ) : null}
      {saved ? <FlashMessage>Changes saved to the database.</FlashMessage> : null}

      <Card className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size="xl" />
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight text-navy sm:text-2xl">
              {employee.fullName}
            </h1>
            <p className="numeric mt-1 text-sm text-ink-soft">
              {employee.employeeCode}
              {employee.designation ? ` · ${employee.designation}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusBadge active={employee.status === "active"} />
              {employee.departmentName ? (
                <Link href={`/dashboard/departments?q=${encodeURIComponent(employee.departmentName)}`}>
                  <Badge tone="navy">{employee.departmentName}</Badge>
                </Link>
              ) : (
                <Badge tone="neutral">{UNTITLED_DEPARTMENT}</Badge>
              )}
              {employee.hireDate ? (
                <Badge tone="neutral">Joined {formatCalendarDate(employee.hireDate)}</Badge>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ButtonLink href={`/dashboard/employees/${employee.id}/edit`} variant="primary">
            <Pencil className="size-4" aria-hidden />
            Edit
          </ButtonLink>
          {/* Only the four fields the menu uses cross into the browser payload. */}
          <EmployeeActions
            employee={{
              id: employee.id,
              fullName: employee.fullName,
              employeeCode: employee.employeeCode,
              status: employee.status,
            }}
          />
        </div>
      </Card>

      <nav aria-label="Sections on this record" className="flex flex-wrap gap-2">
        {[
          { href: "#information", label: "Employee information" },
          { href: "#qr-code", label: "QR code" },
          { href: "#public-profile", label: "Public profile" },
          { href: "#attendance", label: "Today and history" },
          { href: "#record-information", label: "Record information" },
        ].map((section) => (
          <a
            className="inline-flex h-8 items-center rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-cyan hover:text-cyan-deep"
            href={section.href}
            key={section.href}
          >
            {section.label}
          </a>
        ))}
      </nav>

      <SectionHeading
        description="What the admin keeps on this person — contact, employment and the department it belongs to."
        title="Employee information"
      />

      <div className="grid scroll-mt-24 gap-4 lg:grid-cols-2" id="information">
        <Card>
          <CardHeader title="Personal and contact" />
          <DefinitionGrid
            items={[
              { label: "Full name", value: employee.fullName },
              {
                label: "Email",
                value: employee.email ? (
                  <Link
                    className="break-all text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                    href={`mailto:${employee.email}`}
                  >
                    {employee.email}
                  </Link>
                ) : (
                  <span className="text-ink-faint">Not recorded</span>
                ),
              },
              {
                label: "Phone",
                value: employee.phone ? (
                  <span className="numeric">{employee.phone}</span>
                ) : (
                  <span className="text-ink-faint">Not recorded</span>
                ),
              },
            ]}
          />
          <p className="mt-4 text-xs leading-relaxed text-ink-faint">
            Contact details stay inside the admin portal and are never published to a public
            profile.
          </p>
        </Card>

        <Card>
          <CardHeader title="Employment" />
          <DefinitionGrid
            items={[
              { label: "Employee code", value: <span className="numeric">{employee.employeeCode}</span> },
              {
                label: "Department",
                value: employee.departmentName ?? <span className="text-ink-faint">{UNTITLED_DEPARTMENT}</span>,
              },
              {
                label: "Designation",
                value: employee.designation ?? <span className="text-ink-faint">Not recorded</span>,
              },
              {
                label: "Hire date",
                value: employee.hireDate ? (
                  <span className="numeric">{formatCalendarDate(employee.hireDate)}</span>
                ) : (
                  <span className="text-ink-faint">Not recorded</span>
                ),
              },
              { label: "Status", value: <StatusBadge active={employee.status === "active"} /> },
            ]}
          />
        </Card>
      </div>

      <div className="scroll-mt-24" id="qr-code">
        <QrPanel
          credential={credential}
          employee={{
            id: employee.id,
            fullName: employee.fullName,
            employeeCode: employee.employeeCode,
            designation: employee.designation,
            departmentName: employee.departmentName,
            status: employee.status,
          }}
          timeZone={settings.timezone}
        />
      </div>

      <div className="scroll-mt-24" id="public-profile">
        <PublicProfileSection
          employee={{
            fullName: employee.fullName,
            id: employee.id,
            status: employee.status,
          }}
          profile={profile}
          publicAddress={publicAddress}
          slug={slug}
          timeZone={settings.timezone}
        />
      </div>

      <div className="scroll-mt-24 flex flex-col gap-4" id="attendance">
        <SectionHeading
          description="Today, then the most recent recorded days. The full period, its filters and downloads live on the attendance page."
          title="Attendance"
        />
        <EmployeeAttendance
          companyDay={companyDay}
          employeeId={employee.id}
          from={historyFrom}
          sessions={sessions}
          timeZone={settings.timezone}
          to={companyDay}
        />
      </div>

      <div className="scroll-mt-24" id="record-information">
        <Card>
          <CardHeader
            description="When this record was created and last changed."
            title="Record information"
          />
          <DefinitionGrid
            columns="md"
            items={[
              {
                label: "Created",
                value: (
                  <span className="numeric">
                    {formatInstant(employee.createdAt, settings.timezone)} {settings.timezone}
                  </span>
                ),
              },
              {
                label: "Last updated",
                value: (
                  <span className="numeric">
                    {formatInstant(employee.updatedAt, settings.timezone)} {settings.timezone}
                  </span>
                ),
              },
              {
                label: "Record id",
                value: <span className="numeric break-all text-xs text-ink-soft">{employee.id}</span>,
              },
            ]}
          />
        </Card>
      </div>
    </PageContainer>
  );
}
