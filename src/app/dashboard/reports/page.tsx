import { Suspense } from "react";
import Link from "next/link";
import {
  AlarmClock,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  CheckCheck,
  Gauge,
  Hourglass,
  Table2,
  Timer,
  TriangleAlert,
  Users,
} from "lucide-react";
import { AttendanceFilters } from "@/components/attendance/attendance-filters";
import { RangePresets } from "@/components/attendance/range-presets";
import { dayLabel } from "@/components/attendance/session-table";
import { EmployeeIdentity } from "@/components/employee/employee-identity";
import { ActivityBars } from "@/components/reports/activity-bars";
import { BreakdownBars } from "@/components/reports/breakdown-bars";
import { DeleteRangeControl } from "@/components/reports/delete-range-control";
import { ExceptionTable } from "@/components/reports/exception-table";
import { ExportLinks } from "@/components/reports/export-links";
import { isReportsView, ReportsViewTabs, type ReportsView } from "@/components/reports/view-tabs";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, SkeletonBlock } from "@/components/ui/states";
import { MiniStat, StatCard } from "@/components/ui/stat";
import { PageContainer, PageHeader, SectionHeading } from "@/components/ui/page";
import { Table, TableShell, Td, Th, THead, Tr } from "@/components/ui/table";
import { hrefWith, Pagination } from "@/components/ui/pagination";
import { plural } from "@/lib/plural";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";
import { readEnumParam, readIntParam, readParam, toLinkParams, type RawParams } from "@/lib/search-params";
import { requireAdmin } from "@/lib/auth";
import { countAttendanceBetween } from "@/server/deletion";
import { rangePresets } from "@/lib/date-range";
import { formatDuration } from "@/lib/time";
import { loadReportData, REPORT_STATUSES } from "@/server/reports/dataset";

export const metadata = { title: "Attendance Reports — Skyward Vision" };
export const instant = false;

const BASE = "/dashboard/reports";
const ROWS_PER_PAGE = 25;

async function ReportsArea({ raw }: { raw: RawParams }) {
  // Suspense children can render before the layout's auth check resolves, so gate the queries here.
  await requireAdmin();

  // A reporting page opens on the period it is actually used for: the month in progress.
  const dataset = await loadReportData({
    from: readParam(raw, "from"),
    to: readParam(raw, "to"),
    employeeId: readParam(raw, "employee"),
    departmentId: readParam(raw, "department"),
    search: readParam(raw, "q"),
    status: readEnumParam(raw, "status", REPORT_STATUSES, "all"),
  });

  const {
    settings,
    today,
    range,
    matching,
    totals,
    days,
    byDepartment,
    byEmployee,
    exceptions,
    completed,
    missingCheckOuts,
    averageWorkedMinutes: averageWorked,
    busiestDay,
    departments,
    employees,
  } = dataset;

  const requestedView = readParam(raw, "view");
  const reportsPageCount = Math.max(1, Math.ceil(byEmployee.length / ROWS_PER_PAGE));
  const view: ReportsView = isReportsView(requestedView) ? requestedView : "summary";
  const page = Math.min(Math.max(1, readIntParam(raw, "page", 1)), reportsPageCount);

  // The delete below clears the window for the whole company, so the dialog quotes the company-wide
  // count instead of the filtered rows this screen happens to be showing.
  const rangeRecords = await countAttendanceBetween(range.from, range.to);

  const params = toLinkParams(raw);
  const isFiltered =
    Boolean(dataset.scope.search || dataset.scope.employeeId || dataset.scope.departmentId) ||
    dataset.scope.status !== "all";
  const rangeLabel = `${dayLabel(range.from)} – ${dayLabel(range.to)}`;
  const peak = busiestDay?.employees ?? 1;

  // Employee rows open that person's attendance report for this same window, never the admin profile.
  const attendanceHref = (id: string) =>
    hrefWith(`/dashboard/attendance/employees/${id}`, {}, { from: range.from, to: range.to });

  return (
    <>
      <RangePresets
        basePath={BASE}
        from={range.from}
        params={params}
        presets={rangePresets(today)}
        to={range.to}
      />

      <AttendanceFilters
        departments={departments.map((item) => ({ value: item.id, label: item.name }))}
        employees={employees.map((item) => ({
          value: item.id,
          label: `${item.name} · ${item.employeeCode}`,
        }))}
        from={range.from}
        resultLabel={`Aggregated from ${matching.length} employee day${
          matching.length === 1 ? "" : "s"
        } between ${rangeLabel}, shown in ${settings.timezone}. Figures update as the filters change.`}
        to={range.to}
      />

      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-1 text-sm font-semibold text-navy">Download this report</p>
        <ExportLinks
          basePath={`${BASE}/export`}
          overrides={{ from: range.from, to: range.to }}
          params={params}
          size="sm"
        />
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
        <DeleteRangeControl
          from={range.from}
          rangeLabel={rangeLabel}
          recordCount={rangeRecords}
          to={range.to}
        />
      </div>

      {matching.length === 0 ? (
        <EmptyState
          action={
            isFiltered ? (
              <Link
                className="inline-flex items-center gap-1 text-sm font-semibold text-cyan-deep transition-colors hover:text-cyan-press"
                href={hrefWith(BASE, params, {
                  q: undefined,
                  employee: undefined,
                  department: undefined,
                  status: undefined,
                })}
              >
                Reset filters
                <ArrowUpRight className="size-4" aria-hidden />
              </Link>
            ) : (
              <Link
                className="inline-flex items-center gap-1 text-sm font-semibold text-cyan-deep transition-colors hover:text-cyan-press"
                href="/dashboard/attendance"
              >
                Open attendance
                <ArrowUpRight className="size-4" aria-hidden />
              </Link>
            )
          }
          body="Reports are calculated from recorded check-ins and check-outs. Widen the period, or figures build up here as activity is captured."
          icon={CalendarDays}
          title={`Nothing to report for ${rangeLabel}`}
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              hint={`One record per employee per company day, across ${plural(days.length, "calendar day")}.`}
              icon={CalendarDays}
              label="Attendance records"
              tone="navy"
              value={totals.sessions}
            />
            <StatCard
              hint="Employees with at least one recorded day in this period."
              icon={Users}
              label="Employees present"
              value={byEmployee.length}
            />
            <StatCard
              hint={`Closed with a check-out, out of ${totals.sessions} record${
                totals.sessions === 1 ? "" : "s"
              }.`}
              icon={CheckCheck}
              label="Completed sessions"
              tone="cyan"
              value={completed.length}
            />
            <StatCard
              hint={`Measured against a ${settings.standardCheckIn} start plus a ${settings.lateGraceMinutes} minute grace.`}
              icon={AlarmClock}
              label="Late arrivals"
              value={totals.lateSessions}
            />
            <StatCard
              hint="Days that never got a check-out, including any still open today."
              icon={Hourglass}
              label="Missing check-outs"
              value={missingCheckOuts.length}
            />
            <StatCard
              hint="Every closed session in this period added together."
              icon={CalendarClock}
              label="Recorded working time"
              value={formatDuration(totals.workedMinutes)}
            />
            <StatCard
              hint={`Across ${plural(completed.length, "completed session")}.`}
              icon={Timer}
              label="Average duration"
              tone="cyan"
              value={formatDuration(averageWorked)}
            />
            <StatCard
              hint={
                busiestDay
                  ? `${dayLabel(busiestDay.companyDay)} had ${plural(busiestDay.employees, "employee day")}.`
                  : "No recorded activity in this period."
              }
              icon={Gauge}
              label="Busiest day"
              value={busiestDay?.employees ?? 0}
            />
          </div>

          <ReportsViewTabs
            basePath={BASE}
            counts={{
              summary: days.length,
              employees: byEmployee.length,
              departments: byDepartment.length,
              exceptions: exceptions.length,
            }}
            params={params}
            view={view}
          />

          {view === "summary" ? (
            <>
              <div className="grid gap-4 xl:grid-cols-2">
                <Card>
                  <CardHeader
                    description="Employee days recorded per calendar day. Days that include a late arrival are highlighted."
                    title="Daily attendance trend"
                  />
                  <ActivityBars days={days} />
                </Card>
                <Card>
                  <CardHeader
                    description="Closed working time per calendar day, from these same recorded sessions."
                    title="Working-hour trend"
                  />
                  <ActivityBars days={days} metric="workedMinutes" />
                </Card>
              </div>

              <div className="grid gap-4 xl:grid-cols-3">
                <Card className="xl:col-span-2">
                  <CardHeader description="Real totals for the selected window." title="At a glance" />
                  <div className="grid gap-x-8 sm:grid-cols-2">
                    <div className="divide-y divide-line-soft">
                      <MiniStat label="Days with activity" value={days.length} />
                      <MiniStat label="Employees involved" value={byEmployee.length} />
                      <MiniStat
                        label="Departments involved"
                        value={byDepartment.filter((row) => row.name !== UNTITLED_DEPARTMENT).length}
                      />
                      <MiniStat label="Events captured" value={totals.checkIns + totals.checkOuts} />
                    </div>
                    <div className="divide-y divide-line-soft">
                      <MiniStat label="Check-ins" value={totals.checkIns} />
                      <MiniStat label="Check-outs" value={totals.checkOuts} />
                      <MiniStat label="In the building now" value={totals.presentNow} />
                      <MiniStat label="Records needing attention" value={exceptions.length} />
                    </div>
                  </div>
                </Card>

                <Card>
                  <CardHeader
                    description="Every recorded day in this period, by how it closed."
                    title="Status distribution"
                  />
                  <BreakdownBars
                    rows={[
                      {
                        label: "Checked out",
                        value: completed.length,
                        caption: plural(completed.length, "record"),
                      },
                      {
                        label: "Missing check-out",
                        value: missingCheckOuts.length,
                        caption: plural(missingCheckOuts.length, "record"),
                      },
                      {
                        label: "Still open today",
                        value: totals.presentNow,
                        caption: plural(totals.presentNow, "record"),
                      },
                    ]}
                    unit={`${totals.sessions} recorded days`}
                  />
                  <p className="pt-3 text-xs leading-relaxed text-ink-faint">
                    {totals.lateSessions} of these {plural(totals.sessions, "record")} were late
                    check-ins. Lateness flags a day rather than changing its status.
                  </p>
                </Card>
              </div>

              <div className="flex flex-col gap-2">
                <SectionHeading
                  description={`Every day between ${rangeLabel} with recorded activity.`}
                  title="Daily breakdown"
                />
                <TableShell>
                  <Table>
                    <THead>
                      <Th className="w-[18%]">Date</Th>
                      <Th className="w-[16%]">Employees</Th>
                      <Th className="hidden w-[11%] sm:table-cell">Checked in</Th>
                      <Th className="hidden w-[11%] sm:table-cell">Checked out</Th>
                      <Th className="w-[11%]">Present now</Th>
                      <Th className="w-[9%]">Late</Th>
                      <Th className="hidden w-[14%] md:table-cell">Missing check-outs</Th>
                      <Th className="w-[16%] text-right">Total time</Th>
                    </THead>
                    <tbody>
                      {days.map((day) => (
                        <Tr key={day.companyDay}>
                          <Td className="numeric font-medium text-navy">
                            {dayLabel(day.companyDay)}
                          </Td>
                          <Td className="numeric">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="shrink-0">{day.employees}</span>
                              <span
                                aria-hidden
                                className="hidden h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-canvas sm:block"
                              >
                                <span
                                  className="block h-full rounded-full bg-cyan/70"
                                  style={{ width: `${(day.employees / peak) * 100}%` }}
                                />
                              </span>
                            </div>
                          </Td>
                          <Td className="numeric hidden sm:table-cell">{day.checkIns}</Td>
                          <Td className="numeric hidden sm:table-cell">{day.checkOuts}</Td>
                          <Td className="numeric">
                            {day.presentNow > 0 ? (
                              <Badge tone="cyan">{day.presentNow}</Badge>
                            ) : (
                              <span className="text-ink-faint">0</span>
                            )}
                          </Td>
                          <Td className="numeric">
                            {day.lateSessions > 0 ? (
                              <Badge tone="caution">{day.lateSessions}</Badge>
                            ) : (
                              <span className="text-ink-faint">0</span>
                            )}
                          </Td>
                          <Td className="numeric hidden md:table-cell">
                            {day.missingCheckOuts > 0 ? (
                              <Badge tone="negative">{day.missingCheckOuts}</Badge>
                            ) : (
                              <span className="text-ink-faint">0</span>
                            )}
                          </Td>
                          <Td className="numeric whitespace-nowrap text-right font-medium text-navy">
                            {formatDuration(day.workedMinutes)}
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </TableShell>
              </div>
            </>
          ) : null}

          {view === "employees" ? (
            <div className="flex flex-col gap-2">
              <SectionHeading
                description="Ranked by recorded time inside this window. A name opens that employee's attendance report for the same period."
                title="Employee-wise report"
              />
              <TableShell>
                <Table>
                  <THead>
                    <Th className="w-[30%]">Employee</Th>
                    <Th className="hidden w-[12%] sm:table-cell">Employee code</Th>
                    <Th className="hidden w-[14%] lg:table-cell">Department</Th>
                    <Th className="w-[12%]">Recorded days</Th>
                    <Th className="hidden w-[11%] md:table-cell">Present days</Th>
                    <Th className="w-[8%]">Late</Th>
                    <Th className="hidden w-[11%] sm:table-cell">Completed</Th>
                    <Th className="w-[14%] text-right">Total time</Th>
                    <Th className="hidden w-[12%] text-right lg:table-cell">Average</Th>
                  </THead>
                  <tbody>
                    {byEmployee
                      .slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE)
                      .map((row) => (
                        <Tr key={row.employeeId}>
                          <Td className="max-w-[16rem]">
                            <EmployeeIdentity
                              employee={{
                                id: row.employeeId,
                                fullName: row.employeeName,
                                employeeCode: row.employeeCode,
                                photoUrl: row.photoUrl,
                              }}
                              href={attendanceHref(row.employeeId)}
                              showCode={false}
                              size="sm"
                            />
                          </Td>
                          <Td className="numeric hidden whitespace-nowrap sm:table-cell">
                            {row.employeeCode}
                          </Td>
                          <Td className="hidden max-w-[12rem] truncate lg:table-cell">
                            {row.departmentName ?? UNTITLED_DEPARTMENT}
                          </Td>
                          <Td className="numeric">{row.employeeDays}</Td>
                          <Td className="numeric hidden md:table-cell">{row.presentDays}</Td>
                          <Td className="numeric">
                            {row.lateSessions > 0 ? (
                              <Badge tone="caution">{row.lateSessions}</Badge>
                            ) : (
                              <span className="text-ink-faint">0</span>
                            )}
                          </Td>
                          <Td className="numeric hidden sm:table-cell">{row.completedSessions}</Td>
                          <Td className="numeric whitespace-nowrap text-right font-medium text-navy">
                            {formatDuration(row.workedMinutes)}
                          </Td>
                          <Td className="numeric hidden whitespace-nowrap text-right lg:table-cell">
                            {row.completedSessions === 0
                              ? "—"
                              : formatDuration(row.averageWorkedMinutes)}
                          </Td>
                        </Tr>
                      ))}
                  </tbody>
                </Table>
              </TableShell>
              {byEmployee.length > ROWS_PER_PAGE ? (
                <Pagination
                  basePath={BASE}
                  itemLabel="employees"
                  page={page}
                  pageCount={reportsPageCount}
                  params={params}
                  pageSize={ROWS_PER_PAGE}
                  total={byEmployee.length}
                />
              ) : null}
            </div>
          ) : null}

          {view === "departments" ? (
            <>
              <div className="flex flex-col gap-2">
                <SectionHeading
                  description="Only departments with recorded activity in this window appear, ranked by employee days."
                  title="Department-wise report"
                />
                <TableShell>
                  <Table>
                    <THead>
                      <Th className="w-[26%]">Department</Th>
                      <Th className="hidden w-[12%] sm:table-cell">Employees</Th>
                      <Th className="w-[14%]">Recorded days</Th>
                      <Th className="hidden w-[12%] sm:table-cell">Checked in</Th>
                      <Th className="hidden w-[12%] md:table-cell">Checked out</Th>
                      <Th className="w-[10%]">Late</Th>
                      <Th className="w-[18%] text-right">Total time</Th>
                    </THead>
                    <tbody>
                      {byDepartment.map((row) => (
                        <Tr key={row.name}>
                          <Td className="max-w-[14rem] truncate font-medium text-navy">{row.name}</Td>
                          <Td className="numeric hidden sm:table-cell">{row.employees}</Td>
                          <Td className="numeric">{row.employeeDays}</Td>
                          <Td className="numeric hidden sm:table-cell">{row.checkIns}</Td>
                          <Td className="numeric hidden md:table-cell">{row.checkOuts}</Td>
                          <Td className="numeric">
                            {row.lateSessions > 0 ? (
                              <Badge tone="caution">{row.lateSessions}</Badge>
                            ) : (
                              <span className="text-ink-faint">0</span>
                            )}
                          </Td>
                          <Td className="numeric whitespace-nowrap text-right font-medium text-navy">
                            {formatDuration(row.workedMinutes)}
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </TableShell>
              </div>

              <Card>
                <CardHeader
                  description="Bar length compares recorded days; each caption states that department's closed working time."
                  title="Department comparison"
                />
                <BreakdownBars
                  rows={byDepartment.map((row) => ({
                    label: row.name,
                    value: row.employeeDays,
                    caption: `${plural(row.employeeDays, "record")} · ${formatDuration(row.workedMinutes)}`,
                  }))}
                  unit={`${totals.sessions} recorded days`}
                />
              </Card>
            </>
          ) : null}

          {view === "exceptions" ? (
            <div className="flex flex-col gap-2">
              <SectionHeading
                description="Late check-ins, days without a check-out, days still open, and any session entered or corrected by hand."
                title="Attendance exceptions"
              />
              {exceptions.length === 0 ? (
                <EmptyState
                  body={`Nothing flagged between ${rangeLabel}. Every recorded day closed on time with a check-out.`}
                  icon={CheckCheck}
                  title="No exceptions in this period"
                />
              ) : (
                <>
                  <ExceptionTable
                    from={range.from}
                    sessions={[...exceptions].sort((a, b) =>
                      b.companyDay.localeCompare(a.companyDay),
                    )}
                    timeZone={settings.timezone}
                    to={range.to}
                  />
                  <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-faint">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    A correction never overwrites the recorded events: the original check-in and
                    check-out stay, and the reason the administrator gave is stored on the two
                    events that replace them.
                  </p>
                </>
              )}
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

export default async function ReportsPage(props: { searchParams: Promise<RawParams> }) {
  const raw = await props.searchParams;

  return (
    <PageContainer>
      <PageHeader
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Reports" }]}
        description="Review employee attendance, working hours, punctuality, and daily activity across your organization."
        title="Attendance Reports"
        actions={
          <ButtonLink href="/dashboard/reports/employees-monthly-record" size="sm" variant="dark">
            <Table2 className="size-4" aria-hidden />
            Employees Monthly Record
          </ButtonLink>
        }
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-4">
            <SkeletonBlock className="h-10 w-full rounded-[8px]" />
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 8 }, (_, index) => (
                <SkeletonBlock className="h-28 rounded-[12px]" key={index} />
              ))}
            </div>
            <SkeletonBlock className="h-64 rounded-[12px]" />
          </div>
        }
      >
        <ReportsArea raw={raw} />
      </Suspense>
    </PageContainer>
  );
}
