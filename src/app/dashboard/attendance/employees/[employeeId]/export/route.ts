import { isSessionFilter } from "@/server/queries";
import { requireAdmin } from "@/lib/auth";
import { isUuid, readParam, toRawParams } from "@/lib/search-params";
import { isExportFormat, recordExport, sendReport } from "@/server/exports/download";
import { buildEmployeeReport } from "@/server/exports/report-tables";
import { getEmployee } from "@/server/queries/employees";
import { loadReportData } from "@/server/reports/dataset";

/**
 * Downloads run through a handler rather than the page so the file always carries the same rows
 * the server counted, and the admin session is re-checked before anything leaves.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ employeeId: string }> },
): Promise<Response> {
  const { employeeId } = await context.params;
  const admin = await requireAdmin();

  if (!isUuid(employeeId)) return new Response(null, { status: 404 });

  const employee = await getEmployee(employeeId);
  if (!employee) return new Response(null, { status: 404 });

  const raw = toRawParams(new URL(request.url).searchParams);
  const format = readParam(raw, "format");
  if (!isExportFormat(format)) return new Response(null, { status: 400 });

  const statusParam = readParam(raw, "status");

  const dataset = await loadReportData({
    from: readParam(raw, "from"),
    to: readParam(raw, "to"),
    employeeId: employee.id,
    status: isSessionFilter(statusParam) ? statusParam : "all",
    subject: {
      employeeCode: employee.employeeCode,
      fullName: employee.fullName,
      designation: employee.designation,
      departmentName: employee.departmentName,
    },
  });

  await recordExport({
    adminId: admin.id,
    adminName: admin.fullName,
    kind: "employee_attendance",
    format,
    entityId: employee.id,
    summary: `the attendance report of ${employee.fullName}`,
    details: { rows: dataset.matching.length, from: readParam(raw, "from"), to: readParam(raw, "to") },
  });

  return sendReport(buildEmployeeReport(dataset), format);
}
