import { Users } from "lucide-react";
import { FaceEnrollment } from "@/components/face/face-enrollment";
import { ButtonLink } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { requireAdmin } from "@/lib/auth";
import { isUuid, readParam, type RawParams } from "@/lib/search-params";
import { getEmployee } from "@/server/queries";

export const metadata = { title: "Register a face — Skyward Vision" };
export const instant = false;

export default async function FaceEnrollmentPage(props: {
  searchParams: Promise<RawParams>;
}) {
  await requireAdmin();
  const raw = await props.searchParams;

  const requested = readParam(raw, "employee");
  const employee = isUuid(requested) ? await getEmployee(requested) : undefined;

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink href="/dashboard/face-scanner/faces" variant="secondary">
            <Users className="size-4" aria-hidden />
            All registrations
          </ButtonLink>
        }
        breadcrumbs={[
          { href: "/dashboard", label: "Dashboard" },
          { href: "/dashboard/face-scanner", label: "Face scanner" },
          { href: "/dashboard/face-scanner/faces", label: "Faces" },
          { label: "Register" },
        ]}
        description="Five steps, and nothing is written until the last one. The camera frames used for a registration are measured on this portal&rsquo;s own server, never by an outside service; what is stored afterwards is an encrypted numeric template, never a picture."
        title="Register a face"
      />

      <FaceEnrollment
        preselected={
          employee
            ? {
                id: employee.id,
                fullName: employee.fullName,
                employeeCode: employee.employeeCode,
                designation: employee.designation,
                departmentName: employee.departmentName,
                photoUrl: employee.photoUrl,
                status: employee.status,
              }
            : null
        }
      />
    </PageContainer>
  );
}
