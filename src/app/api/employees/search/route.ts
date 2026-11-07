import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { queryEmployees } from "@/server/queries";

const MAX_RESULTS = 8;

/** Roster answers are per-request: a shared browser must not keep an earlier admin's results. */
const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * The scanner's manual fallback. It returns the same fields the confirmation panel needs, and it
 * is only a lookup: marking attendance still goes through the server action, which recomputes the
 * work date, the clock and the duplicate rules from the database.
 */
export async function GET(request: Request) {
  await requireAdmin();

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();

  if (q.length < 2) {
    return NextResponse.json({ results: [], hint: "Type at least two characters." }, { headers: NO_STORE });
  }

  const { rows } = await queryEmployees({ search: q, status: "all", page: 1, pageSize: MAX_RESULTS });

  return NextResponse.json(
    {
      results: rows.map((employee) => ({
        id: employee.id,
        fullName: employee.fullName,
        employeeCode: employee.employeeCode,
        designation: employee.designation,
        departmentName: employee.departmentName,
        photoUrl: employee.photoUrl,
        status: employee.status,
      })),
    },
    { headers: NO_STORE },
  );
}
