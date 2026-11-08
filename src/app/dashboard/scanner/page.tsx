import { CalendarDays } from "lucide-react";
import { QrScanner } from "@/components/scanner/qr-scanner";
import { ButtonLink } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/server/queries";

export const metadata = { title: "QR scanner — Skyward Vision" };
export const instant = false;

export default async function ScannerPage() {
  await requireAdmin();
  const settings = await getSettings();

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink className="w-full sm:w-auto" href="/dashboard/attendance" variant="secondary">
            <CalendarDays className="size-4" aria-hidden />
            Attendance sheet
          </ButtonLink>
        }
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "QR scanner" }]}
        description={`Operated by the administrator. Choose CHECK-IN or CHECK-OUT before scanning: the selected tab decides the action. A scanned credential then opens a confirmation with the employee's details, and nothing is recorded until you approve it. Times and work dates use ${settings.companyName}'s timezone (${settings.timezone}).`}
        title="QR scanner"
      />

      <QrScanner />
    </PageContainer>
  );
}
