import Link from "next/link";
import { CalendarDays, QrCode, ScanFace, Users } from "lucide-react";
import { FaceScanner } from "@/components/face/face-scanner";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { TableShell } from "@/components/ui/table";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { formatInstant } from "@/lib/time";
import { requireAdmin } from "@/lib/auth";
import { faceRegistrationStats, getSettings, recentFaceAttendance } from "@/server/queries";

export const metadata = { title: "Face scanner — Skyward Vision" };
export const instant = false;

export default async function FaceScannerPage() {
  await requireAdmin();

  const [settings, stats, activity] = await Promise.all([
    getSettings(),
    faceRegistrationStats(),
    recentFaceAttendance(6),
  ]);

  return (
    <PageContainer>
      <PageHeader
        actions={
          <>
            <ButtonLink
              className="w-full sm:w-auto"
              href="/dashboard/face-scanner/faces/new"
            >
              <ScanFace className="size-4" aria-hidden />
              Register a face
            </ButtonLink>
            <ButtonLink
              className="w-full sm:w-auto"
              href="/dashboard/scanner"
              variant="secondary"
            >
              <QrCode className="size-4" aria-hidden />
              QR scanner
            </ButtonLink>
          </>
        }
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Face scanner" }]}
        description={`Operated by the administrator. Choose CHECK-IN or CHECK-OUT first: the selected tab decides the action, a match never switches it, and nothing is recorded until you approve the employee on screen. Times and work dates use ${settings.companyName}'s timezone (${settings.timezone}).`}
        title="Face scanner"
      />

      <FaceScanner
        enabled={settings.faceRecognitionEnabled}
        frameIntervalMs={settings.faceFrameIntervalMs}
        gallerySize={stats.registeredFaces}
        maxImageSize={settings.faceMaxImageSize}
        timezone={settings.timezone}
      />

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1.5">
          <h2 className="text-[15px] font-semibold text-navy">Recent face attendance</h2>
          <ButtonLink href="/dashboard/attendance" size="sm" variant="ghost">
            <CalendarDays className="size-4" aria-hidden />
            Attendance sheet
          </ButtonLink>
        </div>

        {activity.length === 0 ? (
          <EmptyState
            action={
              <ButtonLink href="/dashboard/face-scanner/faces" variant="secondary">
                <Users className="size-4" aria-hidden />
                Manage face registrations
              </ButtonLink>
            }
            body="No employee has been marked in or out by face recognition yet. These entries come from the same attendance table a QR scan writes to, so a person appears here once and only once."
            icon={ScanFace}
            title="Nothing recorded by face yet"
          />
        ) : (
          <TableShell>
            <ul className="divide-y divide-line-soft">
              {activity.map((entry) => (
                <li className="flex flex-wrap items-center gap-3 px-3 py-3 sm:px-4" key={entry.sessionId}>
                  <Avatar name={entry.employeeName} photoUrl={entry.photoUrl} size="sm" />
                  <div className="min-w-0 flex-1">
                    <Link
                      className="block truncate text-sm font-semibold text-navy transition-colors hover:text-cyan-deep"
                      href={`/dashboard/attendance/employees/${entry.employeeId}`}
                    >
                      {entry.employeeName}
                    </Link>
                    <p className="numeric truncate text-xs text-ink-soft">
                      {entry.employeeCode} · in{" "}
                      {formatInstant(entry.checkInAt, settings.timezone)}
                    </p>
                  </div>
                  {entry.status === "open" ? (
                    <Badge tone="cyan">Present</Badge>
                  ) : (
                    <Badge tone="neutral">
                      <span className="numeric">
                        out {entry.checkOutAt ? formatInstant(entry.checkOutAt, settings.timezone) : "—"}
                      </span>
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </TableShell>
        )}
      </section>
    </PageContainer>
  );
}
