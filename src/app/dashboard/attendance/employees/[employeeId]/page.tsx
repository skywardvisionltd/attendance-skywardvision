import { Suspense } from "react";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  CalendarRange,
  CheckCheck,
  Clock,
  LogIn,
  ScanLine,
  Timer,
  TriangleAlert,
  UserRoundX,
} from "lucide-react";
import { AttendanceRangeNav } from "@/components/attendance/attendance-range-bar";
import { EmployeeHistory } from "@/components/attendance/employee-history";
import { RangePresets } from "@/components/attendance/range-presets";
import { Avatar } from "@/components/ui/avatar";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { Card, CardHeader } from "@/components/ui/card";
import { FilterChoice } from "@/components/ui/filter-controls";
import { type Params } from "@/components/ui/pagination";
import { ExportLinks } from "@/components/reports/export-links";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { EmptyState, SkeletonBlock } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat";
import { requireAdmin } from "@/lib/auth";
import {
  firstOfMonth,
  monthWindow,
  readCalendarDate,
  resolveRange,
  shiftCalendarDate,
} from "@/lib/date-range";
import { plural } from "@/lib/plural";
import { isUuid, readParam, toLinkParams, type RawParams } from "@/lib/search-params";
import { companyDayOf, formatCalendarDate, formatDuration, rangeBounds, requestTime } from "@/lib/time";
import { getEmployee } from "@/server/queries/employees";
import {
  isSessionFilter,
  listEmployeeSessions,
  type AttendanceSession,
  type SessionFilter,
} from "@/server/queries/attendance";
import { getSettings } from "@/server/queries/settings";

export const metadata = { title: "Employee attendance" };
export const instant = false;

const SORT_OPTIONS = [
  { value: "oldest", label: "Oldest day first" },
  { value: "longest", label: "Longest days first" },
  { value: "shortest", label: "Shortest days first" },
  { value: "check-in", label: "Latest check-in first" },
];

const STATUS_OPTIONS = [
  { value: "complete", label: "Checked out" },
  { value: "open", label: "Checked in" },
  { value: "missing_check_out", label: "Missing check-out" },
  { value: "late", label: "Late arrivals" },
];

/** A day still open has no stored duration, so the live elapsed time stands in. */
function minutesOf(session: AttendanceSession): number {
  return session.workedMinutes ?? session.openElapsedMinutes ?? 0;
}

function sortSessions(sessions: AttendanceSession[], sort: string): AttendanceSession[] {
  const rows = [...sessions];
  const newestDay = (a: AttendanceSession, b: AttendanceSession) =>
    b.companyDay.localeCompare(a.companyDay);

  if (sort === "oldest") rows.sort((a, b) => a.companyDay.localeCompare(b.companyDay));
  else if (sort === "longest") rows.sort((a, b) => minutesOf(b) - minutesOf(a) || newestDay(a, b));
  else if (sort === "shortest") rows.sort((a, b) => minutesOf(a) - minutesOf(b) || newestDay(a, b));
  else if (sort === "check-in") rows.sort((a, b) => b.checkInAt.getTime() - a.checkInAt.getTime());
  else rows.sort(newestDay);

  return rows;
}

function matchesFilter(session: AttendanceSession, filter: SessionFilter): boolean {
  if (filter === "late") return session.late;
  return session.status === filter;
}

function periodLabel(from: string, to: string): string {
  const day = (value: string) => formatCalendarDate(`${value}T12:00:00Z`);
  return from === to ? day(from) : `${day(from)} → ${day(to)}`;
}

async function History({ employeeId, raw }: { employeeId: string; raw: RawParams }) {
  // Suspense children can render before the page's auth check resolves, so gate the queries here.
  await requireAdmin();
  const [settings, now] = await Promise.all([getSettings(), requestTime()]);
  const today = companyDayOf(settings.timezone, now);

  const employee = await getEmployee(employeeId);
  if (!employee) notFound();

  // No params means the whole current month — a day-only window would hide most of the history.
  const month = monthWindow(today);
  const { from, to, days } = resolveRange({
    today,
    from: readCalendarDate(readParam(raw, "from")) ?? month.from,
    to: readCalendarDate(readParam(raw, "to")),
  });

  const highlightDate = readCalendarDate(readParam(raw, "date"));
  const sort = readParam(raw, "sort");
  const statusParam = readParam(raw, "status");
  const filter: SessionFilter | "" =
    isSessionFilter(statusParam) && statusParam !== "all" ? statusParam : "";

  const window = rangeBounds(settings.timezone, from, to);
  const sessions = await listEmployeeSessions(
    settings,
    employee.id,
    window.start,
    window.end,
    today,
    now,
  );

  const params: Params = toLinkParams(raw);
  const basePath = `/dashboard/attendance/employees/${employee.id}`;
  const lastMonth = monthWindow(shiftCalendarDate(firstOfMonth(today), -1));
  const presets = [
    { label: "Today", from: today, to: today },
    { label: "Last 7 days", from: shiftCalendarDate(today, -6), to: today },
    { label: "Last 30 days", from: shiftCalendarDate(today, -29), to: today },
    { label: "This month", from: month.from, to: month.to },
    { label: "Last month", from: lastMonth.from, to: lastMonth.to },
  ];

  const visible = sortSessions(
    filter ? sessions.filter((session) => matchesFilter(session, filter)) : sessions,
    sort,
  );

  const recorded = sessions.length;
  const presentDays = sessions.filter((s) => s.workingDay && s.companyDay <= today).length;
  const completed = sessions.filter((s) => s.status === "complete").length;
  const lateArrivals = sessions.filter((s) => s.late).length;
  const missingCheckOuts = sessions.filter((s) => s.status === "missing_check_out").length;
  const workedMinutes = sessions.reduce((total, s) => total + (s.workedMinutes ?? 0), 0);
  const openToday = sessions.some((s) => s.status === "open" && s.companyDay === today);

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size="xl" />
          <div className="min-w-0">
            <h2 className="truncate text-xl font-semibold tracking-tight text-navy sm:text-2xl">
              {employee.fullName}
            </h2>
            <p className="numeric mt-1 text-sm text-ink-soft">
              {employee.employeeCode}
              {employee.designation ? ` · ${employee.designation}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusBadge active={employee.status === "active"} />
              <Badge tone="navy">{employee.departmentName ?? UNTITLED_DEPARTMENT}</Badge>
              <Badge tone="cyan">{periodLabel(from, to)}</Badge>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-ink-faint">
              {openToday
                ? "Checked in and still in the building — the day closes once a check-out is recorded."
                : `Attendance for this employee across ${plural(days, "day")} of the selected period.`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ExportLinks
            basePath={`${basePath}/export`}
            overrides={{ from, to }}
            params={params}
            size="sm"
          />
          <ButtonLink href={`/dashboard/employees/${employee.id}`} size="sm" variant="ghost">
            Employee record
          </ButtonLink>
        </div>
      </Card>

      <Card className="flex flex-col gap-4">
        <AttendanceRangeNav from={from} to={to} today={today} />
        <RangePresets basePath={basePath} from={from} params={params} presets={presets} to={to} />
        <div className="flex flex-wrap items-center gap-2.5">
          <FilterChoice
            allLabel="Any status"
            label="Filter by status"
            options={STATUS_OPTIONS}
            paramKey="status"
          />
          <FilterChoice
            allLabel="Newest day first"
            label="Sort recorded days"
            options={SORT_OPTIONS}
            paramKey="sort"
          />
          <ButtonLink href="/dashboard/attendance" size="sm" variant="ghost">
            <ArrowLeft className="size-4" aria-hidden />
            All employees
          </ButtonLink>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          hint={`Days with a stored session in ${plural(days, "day")}`}
          icon={CalendarRange}
          label="Total recorded days"
          tone="cyan"
          value={recorded}
        />
        <StatCard
          hint="Recorded days that fall on a working day"
          icon={CheckCheck}
          label="Present days"
          value={presentDays}
        />
        <StatCard
          hint="Closed with a check-out"
          icon={LogIn}
          label="Completed sessions"
          value={completed}
        />
        <StatCard
          hint={`Check-in after the ${settings.standardCheckIn} start`}
          icon={TriangleAlert}
          label="Late arrivals"
          value={lateArrivals}
        />
        <StatCard
          hint="Past days never given a check-out"
          icon={UserRoundX}
          label="Missing check-outs"
          value={missingCheckOuts}
        />
        <StatCard
          hint="Sum of every completed session"
          icon={Timer}
          label="Total working hours"
          tone="navy"
          value={formatDuration(workedMinutes)}
        />
      </div>

      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-line-soft p-4 sm:p-5">
          <CardHeader
            className="mb-0"
            description={`${periodLabel(from, to)} — every row is a day with a stored attendance event.`}
            title="Attendance history"
          />
          {filter ? (
            <p className="text-xs text-ink-soft">
              The table shows {plural(visible.length, "row")} matching the status filter; the cards
              above count the whole period.
            </p>
          ) : null}
        </div>

        {visible.length === 0 ? (
          <EmptyState
            className="m-4 sm:m-5"
            title={recorded === 0 ? "No attendance in this period" : "Nothing matches this filter"}
            body={
              recorded === 0
                ? `${employee.fullName} has no stored session between ${periodLabel(from, to)}. Pick another period, or mark a day from the QR scanner.`
                : "Every recorded day in this period falls outside the selected status. Clear the filter to see them all."
            }
            action={
              recorded === 0 ? (
                <ButtonLink href="/dashboard/scanner" size="sm">
                  <ScanLine className="size-4" aria-hidden />
                  Open QR scanner
                </ButtonLink>
              ) : undefined
            }
          />
        ) : (
          <div className="p-4 sm:p-5">
            <EmployeeHistory
              from={from}
              highlightDate={highlightDate}
              sessions={visible}
              timeZone={settings.timezone}
              to={to}
            />
          </div>
        )}
      </Card>

      <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
        <Clock className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-hidden />
        Unrecorded days are never counted as worked. A correction keeps the original events and
        stores the reason on the two events it writes.
      </p>
    </div>
  );
}

export default async function EmployeeAttendancePage(props: {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<RawParams>;
}) {
  const [{ employeeId }, raw] = await Promise.all([props.params, props.searchParams]);
  await requireAdmin();

  if (!isUuid(employeeId)) notFound();

  const employee = await getEmployee(employeeId);
  if (!employee) notFound();

  return (
    <PageContainer>
      <PageHeader
        actions={
          <ButtonLink href="/dashboard/attendance" variant="secondary">
            <ArrowLeft className="size-4" aria-hidden />
            Attendance sheet
          </ButtonLink>
        }
        breadcrumbs={[
          { href: "/dashboard", label: "Dashboard" },
          { href: "/dashboard/attendance", label: "Attendance" },
          { label: employee.fullName },
        ]}
        description="One employee's recorded days, read from the sessions stored in Neon."
        title="Employee attendance"
      />

      <Suspense fallback={<HistoryFallback />}>
        <History employeeId={employeeId} raw={raw} />
      </Suspense>
    </PageContainer>
  );
}

/** Matches the real layout so changing the period does not jump the page. */
function HistoryFallback() {
  return (
    <div aria-busy="true" className="flex flex-col gap-5" role="status">
      <SkeletonBlock className="h-[11rem] rounded-[12px]" />
      <SkeletonBlock className="h-[10rem] rounded-[12px]" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <SkeletonBlock className="h-[7.5rem] rounded-[12px]" key={index} />
        ))}
      </div>
      <SkeletonBlock className="h-[24rem] rounded-[12px]" />
    </div>
  );
}
