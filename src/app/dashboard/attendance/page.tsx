import Link from "next/link";
import { Suspense } from "react";
import {
  ArrowUpRight,
  CalendarX2,
  Clock,
  LogIn,
  LogOut,
  ScanLine,
  TriangleAlert,
  UserRoundX,
  UsersRound,
} from "lucide-react";
import { DailyAttendanceTable } from "@/components/attendance/daily-table";
import { DateNavigation } from "@/components/attendance/date-navigation";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FilterChoice, SearchBox } from "@/components/ui/filter-controls";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { Pagination, hrefWith, type Params } from "@/components/ui/pagination";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { EmptyState, SkeletonBlock } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth";
import { readCalendarDate, shiftCalendarDate } from "@/lib/date-range";
import { isUuid } from "@/lib/search-params";
import { companyDayOf, formatDay, rangeBounds, requestTime } from "@/lib/time";
import {
  getDailySummary,
  listAttendanceSessions,
  listDailyRoster,
  rollupByDay,
  type AttendanceSessionFilters,
  type DailyRosterRow,
  type DailySummary,
} from "@/server/queries/attendance";
import { listDepartments } from "@/server/queries/departments";
import { getSettings } from "@/server/queries/settings";

export const metadata = { title: "Attendance" };

// Every figure on this screen is a live query behind a session cookie; there is nothing to serve
// instantly, and attempting it wastes a prerender pass on each build.
export const instant = false;

type SearchParamsState = Record<string, string | string[] | undefined>;

const STATUS_OPTIONS = [
  { value: "open", label: "Checked in" },
  { value: "complete", label: "Checked out" },
  { value: "missing_check_out", label: "Missing check-out" },
  { value: "late", label: "Late arrivals" },
  { value: "none", label: "Not checked in" },
];

function readParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

/** A `YYYY-MM-DD` bucket read as noon UTC so day labels never shift with the runtime zone. */
function dayInstant(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

/**
 * The day the sheet shows. A missing, unreadable or future-dated `?date=` all resolve to today:
 * no attendance can exist for a company day that has not happened yet.
 */
function resolveDay(raw: string, today: string): { date: string; futureRequested: boolean } {
  const parsed = readCalendarDate(raw);
  if (!parsed || parsed === today) return { date: today, futureRequested: false };
  if (parsed > today) return { date: today, futureRequested: true };
  return { date: parsed, futureRequested: false };
}

function daySummary(summary: DailySummary, date: string, today: string): string {
  if (date === today) {
    return `${summary.checkedIn} of ${summary.totalEmployees} on the roster have checked in, and ${summary.currentlyPresent} are still in the building.`;
  }
  if (summary.checkedIn === 0) {
    return "No attendance was recorded on this day — nobody on the roster has a stored session.";
  }
  return `${summary.checkedIn} of ${summary.totalEmployees} were recorded, ${summary.checkedOut} with a completed session.`;
}

/**
 * Status is partly derived — an open session on a day the company has moved past reads as a missing
 * check-out — and "not checked in" exists only as the absence of a row, so this narrows the joined
 * roster in JavaScript instead of SQL.
 */
function matchesStatus(row: DailyRosterRow, status: string): boolean {
  if (!status || status === "all") return true;
  if (status === "none") return row.session === null;
  if (status === "late") return row.session?.late === true;
  return row.session?.status === status;
}

async function Roster({ raw }: { raw: SearchParamsState }) {
  // A Suspense child can be rendered without its parent's result, so the gate is repeated here
  // rather than trusted to the page or the layout.
  await requireAdmin();

  const settings = await getSettings();
  const now = await requestTime();
  const today = companyDayOf(settings.timezone, now);
  const { date, futureRequested } = resolveDay(readParam(raw.date), today);

  const search = readParam(raw.q).trim();
  const department = readParam(raw.department);
  const status = readParam(raw.status);

  const filters: AttendanceSessionFilters = {
    search,
    ...(isUuid(department) || department === "none" ? { departmentId: department } : {}),
  };

  // One window for the sheet and the fortnight strip, so both agree on the same clock.
  const window = rangeBounds(settings.timezone, shiftCalendarDate(date, -13), date);

  const pageSize = Math.min(200, Math.max(10, Number(readParam(raw.pageSize)) || 50));
  const requestedPage = Number(readParam(raw.page));

  const [departments, roster, summary, sessions] = await Promise.all([
    listDepartments(),
    listDailyRoster(settings, date, today, now, filters),
    getDailySummary(date, today, filters),
    listAttendanceSessions(settings, window.start, window.end, filters, today, now),
  ]);

  const rows = roster.filter((row) => matchesStatus(row, status));
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(
    Math.max(1, Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1),
    pageCount,
  );
  const slice = rows.slice((page - 1) * pageSize, page * pageSize);

  const params: Params = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && value) params[key] = value;
  }

  // Days with nothing recorded are left out: an empty row would look like a zero-attendance day.
  const days = rollupByDay(sessions)
    .filter((day) => day.companyDay <= date)
    .slice(-14)
    .reverse();

  return (
    <div className="flex flex-col gap-5">
      <DateNavigation
        futureRequested={futureRequested}
        label={formatDay(dayInstant(date), settings.timezone)}
        selected={date}
        today={today}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <StatCard
          hint={date === today ? "Everyone on the roster" : "Roster as it stands today"}
          icon={UsersRound}
          label="Total employees"
          tone="cyan"
          value={summary.totalEmployees}
        />
        <StatCard
          hint={date === today ? "A session opened today" : "A session opened on this day"}
          icon={LogIn}
          label="Checked in"
          value={summary.checkedIn}
        />
        <StatCard
          hint="Sessions closed with a check-out"
          icon={LogOut}
          label="Checked out"
          value={summary.checkedOut}
        />
        <StatCard
          hint={date === today ? "In the building right now" : "Past days never hold anyone open"}
          icon={Clock}
          label="Currently present"
          tone="navy"
          value={summary.currentlyPresent}
        />
        <StatCard
          hint="No attendance recorded at all"
          icon={UserRoundX}
          label="Not checked in"
          value={summary.notCheckedIn}
        />
        <StatCard
          hint={`After the ${settings.standardCheckIn} start`}
          icon={TriangleAlert}
          label="Late arrivals"
          value={summary.lateArrivals}
        />
        <StatCard
          hint={date === today ? "Counted once the day closes" : "Never given a check-out"}
          icon={CalendarX2}
          label="Missing check-outs"
          value={summary.missingCheckOuts}
        />
        <StatCard
          hint="Across every recorded session"
          icon={Clock}
          label="Total worked"
          value={`${Math.round(summary.workedMinutes / 60)} h`}
        />
      </div>

      <Card padded={false}>
        <div className="flex flex-col gap-4 border-b border-line-soft p-4 sm:p-5">
          <CardHeader
            className="mb-0"
            description={daySummary(summary, date, today)}
            title={`Attendance sheet — ${formatDay(dayInstant(date), settings.timezone)}`}
          />

          <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
            <SearchBox
              className="col-span-2"
              label="Search employees"
              paramKey="q"
              placeholder="Name, code or designation"
            />
            <FilterChoice
              allLabel="All departments"
              className="col-span-2 sm:col-span-1"
              label="Department"
              options={[
                ...departments.map((department) => ({
                  value: department.id,
                  label: department.name,
                })),
                { value: "none", label: UNTITLED_DEPARTMENT },
              ]}
              paramKey="department"
            />
            <FilterChoice
              allLabel="Any status"
              className="col-span-2 sm:col-span-1"
              label="Day status"
              options={STATUS_OPTIONS}
              paramKey="status"
            />
            <div className="col-span-2 flex flex-wrap gap-2 sm:col-span-1 sm:ml-auto">
              <ButtonLink
                href={hrefWith("/dashboard/reports", { from: date, to: date }, {})}
                size="sm"
                variant="secondary"
              >
                Reports for this day
              </ButtonLink>
              <ButtonLink href="/dashboard/scanner" size="sm">
                Scan a code
              </ButtonLink>
            </div>
          </div>
        </div>

        {slice.length === 0 ? (
          <EmptyState
            className="m-4 sm:m-5"
            title="No employees in this view"
            body={
              rows.length === 0
                ? "The roster has nobody left once the filters are applied. Clear a filter, or pick another date."
                : "This page sits past the last row. Use the page links to come back."
            }
          />
        ) : (
          <DailyAttendanceTable
            date={date}
            footer={
              <div className="flex flex-col gap-1">
                <Pagination
                  basePath="/dashboard/attendance"
                  itemLabel="employees"
                  page={page}
                  pageCount={pageCount}
                  pageSize={pageSize}
                  params={params}
                  total={rows.length}
                />
                <p className="border-t border-line-soft px-4 py-2.5 text-xs text-ink-soft">
                  Everyone on the roster appears whether or not they scanned. Someone with no session
                  reads as <span className="font-medium text-navy">Not checked in</span> instead of
                  vanishing from the sheet.
                </p>
              </div>
            }
            rows={slice}
            timeZone={settings.timezone}
          />
        )}
      </Card>

      <Card padded={false}>
        <CardHeader
          className="px-4 pb-0 pt-4 sm:px-5 sm:pt-5"
          description="The fortnight ending on the selected day, counted from the stored sessions."
          title="Nearby days"
        />
        {days.length === 0 ? (
          <p className="px-4 py-5 text-sm text-ink-soft sm:px-5">
            Nothing was recorded across these two weeks. The figures fill in as attendance gets marked.
          </p>
        ) : (
          <div className="px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
            <TableShell>
              <Table>
                <THead>
                  <Th className="w-[30%]">Day</Th>
                  <Th className="w-[18%]">Checked in</Th>
                  <Th className="w-[16%]">Late</Th>
                  <Th className="hidden w-[18%] sm:table-cell">Worked</Th>
                  <Th className="w-[18%] text-right">
                    <span className="sr-only">Open</span>
                  </Th>
                </THead>
                <tbody>
                  {days.map((day) => (
                    <Tr key={day.companyDay}>
                      <Td className="numeric font-medium text-navy">
                        {formatDay(dayInstant(day.companyDay), settings.timezone)}
                        {day.companyDay === date ? (
                          <span className="ml-2 text-xs font-normal text-cyan-deep">selected</span>
                        ) : null}
                      </Td>
                      <Td className="numeric">{day.employees}</Td>
                      <Td className="numeric">{day.lateSessions}</Td>
                      <Td className="numeric hidden sm:table-cell">
                        {Math.round(day.workedMinutes / 60)}h
                      </Td>
                      <Td className="text-right">
                        <Link
                          aria-label={`Open attendance for ${day.companyDay}`}
                          className="inline-flex size-9 items-center justify-center rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
                          href={hrefWith("/dashboard/attendance", params, { date: day.companyDay })}
                        >
                          <ArrowUpRight className="size-4" aria-hidden />
                        </Link>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableShell>
          </div>
        )}
      </Card>
    </div>
  );
}

export default async function AttendancePage(props: {
  searchParams: Promise<SearchParamsState>;
}) {
  await requireAdmin();
  const raw = await props.searchParams;

  return (
    <PageContainer>
      <PageHeader
        actions={
          <>
            <ButtonLink href="/dashboard/scanner" variant="secondary">
              <ScanLine className="size-4" aria-hidden />
              QR scanner
            </ButtonLink>
            <ButtonLink href={hrefWith("/dashboard/reports", { days: "7" }, {})}>
              Attendance reports
            </ButtonLink>
          </>
        }
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Attendance" }]}
        description="One company day at a time, read from the sessions stored in Neon."
        title="Daily attendance"
      />

      <Suspense fallback={<RosterFallback />}>
        <Roster raw={raw} />
      </Suspense>
    </PageContainer>
  );
}

/** Matches the real layout so switching days does not jump the page. */
function RosterFallback() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-busy="true">
      <SkeletonBlock className="h-[6.5rem] rounded-[12px]" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, index) => (
          <SkeletonBlock className="h-[7.5rem] rounded-[12px]" key={index} />
        ))}
      </div>
      <SkeletonBlock className="h-[26rem] rounded-[12px]" />
    </div>
  );
}
