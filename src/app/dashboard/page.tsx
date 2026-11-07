import { Suspense } from "react";
import Link from "next/link";
import {
  CalendarClock,
  ClipboardList,
  FileBarChart2,
  LogIn,
  LogOut,
  Plus,
  QrCode,
  UserRoundX,
  Users,
  UsersRound,
} from "lucide-react";
import { dayLabel } from "@/components/attendance/session-table";
import { ActivityFeed } from "@/components/dashboard/activity-feed";
import { PresentList } from "@/components/dashboard/present-list";
import { ActivityBars } from "@/components/reports/activity-bars";
import { BreakdownBars } from "@/components/reports/breakdown-bars";
import { Avatar } from "@/components/ui/avatar";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { MiniStat, StatCard } from "@/components/ui/stat";
import { SkeletonRows } from "@/components/ui/states";
import { requireAdmin, type AdminUser } from "@/lib/auth";
import { plural } from "@/lib/plural";
import { formatCalendarDate, formatClock, requestTime } from "@/lib/time";
import { getDashboardData, greetingFor, type DashboardData } from "@/server/queries";

export const metadata = { title: "Overview — Skyward Vision" };
export const instant = false;

const QUICK_ACTIONS = [
  { href: "/dashboard/employees/new", icon: Plus, label: "Add employee" },
  { href: "/dashboard/employees", icon: Users, label: "View employees" },
  { href: "/dashboard/scanner", icon: QrCode, label: "Open QR scanner" },
  { href: "/dashboard/attendance", icon: ClipboardList, label: "View attendance" },
  { href: "/dashboard/reports", icon: FileBarChart2, label: "Generate reports" },
];

type SessionState = DashboardData["todaySessions"][number]["status"];

async function Overview({ admin }: { admin: AdminUser }) {
  const now = await requestTime();
  const data = await getDashboardData(now);
  const { headcount, settings, summary, totals } = data;
  const firstName = admin.fullName.trim().split(/\s+/)[0] ?? admin.fullName;
  const hasActivity = totals.checkIns + totals.checkOuts > 0;

  const dateLabel = formatCalendarDate(`${data.companyDay}T12:00:00Z`, {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

  const headline =
    headcount.total === 0
      ? "No employee records exist yet. Add the first one to start building the roster."
      : !hasActivity
        ? `${plural(headcount.total, "employee")} on the roster. No attendance has been recorded today yet.`
        : `${summary.currentlyPresent} on the premises so far · ${plural(totals.checkIns, "check-in")} and ${plural(totals.checkOuts, "check-out")} today.`;

  return (
    <>
      <PageHeader
        description={`${settings.companyName} · ${dateLabel} · ${formatClock(now, settings.timezone)} company time (${settings.timezone}). ${headline}`}
        title={`${greetingFor(settings.timezone, now)}, ${firstName}`}
      />

      <nav
        aria-label="Quick actions"
        className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2"
      >
        {QUICK_ACTIONS.map((action) => (
          <ButtonLink className="w-full sm:w-auto" href={action.href} key={action.href} size="sm">
            <action.icon className="size-4 shrink-0" aria-hidden />
            {action.label}
          </ButtonLink>
        ))}
      </nav>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <StatCard
          hint={`${headcount.active} active · ${headcount.inactive} inactive`}
          icon={UsersRound}
          label="Total employees"
          tone="cyan"
          value={headcount.total}
        />
        <StatCard
          hint="Available for attendance"
          icon={Users}
          label="Active employees"
          value={headcount.active}
        />
        <StatCard
          hint={hasActivity ? "Checked in and not out yet" : "Fills as attendance is recorded"}
          icon={CalendarClock}
          label="Present now"
          tone="navy"
          value={summary.currentlyPresent}
        />
        <StatCard
          hint="In the current company day"
          icon={LogIn}
          label="Check-ins today"
          value={totals.checkIns}
        />
        <StatCard
          hint="In the current company day"
          icon={LogOut}
          label="Check-outs today"
          value={totals.checkOuts}
        />
        <StatCard
          hint={`Of ${summary.totalEmployees} on the roster`}
          icon={UserRoundX}
          label="Not checked in"
          value={summary.notCheckedIn}
        />
        <StatCard
          hint={`After ${settings.standardCheckIn} plus ${settings.lateGraceMinutes}m grace`}
          icon={CalendarClock}
          label="Late arrivals"
          value={summary.lateArrivals}
        />
      </div>

      <AttendanceSection data={data} />
      <TrendSection data={data} />
      <RosterSection data={data} />
    </>
  );
}

function AttendanceSection({ data }: { data: DashboardData }) {
  const { settings, summary } = data;

  const statusByEmployee: Record<string, SessionState> = {};
  for (const session of data.todaySessions) {
    statusByEmployee[session.employeeId] = session.status;
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-navy">Attendance today</h2>
          <p className="numeric mt-1 text-sm text-ink-soft">
            {data.companyDay} · company time ({settings.timezone})
          </p>
        </div>
        <Link
          className="text-sm font-semibold text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
          href="/dashboard/attendance"
        >
          Open attendance
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            action={
              <span className="numeric rounded-full bg-cyan-tint px-2.5 py-1 text-xs font-semibold text-cyan-deep">
                {summary.currentlyPresent} on site
              </span>
            }
            title="Present now"
          />
          <PresentList
            emptyBody="Nobody has an open check-in at the moment. This list fills as attendance is recorded."
            emptyTitle="Nobody is checked in right now"
            sessions={data.presentNow}
            timeZone={settings.timezone}
          />
        </Card>

        <Card>
          <CardHeader title="Today's attendance activity" />
          <ActivityFeed
            emptyBody="No check-ins or check-outs have been recorded today yet. Activity will appear here as it happens."
            emptyTitle="No activity yet today"
            events={data.recentEvents}
            statusByEmployee={statusByEmployee}
            timeZone={settings.timezone}
          />
        </Card>
      </div>
    </section>
  );
}

/**
 * Today's shape and the fortnight behind it. A day enters the strip only because its sessions
 * exist, so a company that started this week sees one bar and says so — never an invented history.
 */
function TrendSection({ data }: { data: DashboardData }) {
  const { summary, trend } = data;
  const latest = trend[trend.length - 1];
  const previous = trend[trend.length - 2];

  const comparison = latest
    ? previous
      ? `${dayLabel(previous.companyDay)}: ${plural(previous.employees, "employee day")} · ${dayLabel(latest.companyDay)}: ${plural(latest.employees, "employee day")}`
      : `${dayLabel(latest.companyDay)}: ${plural(latest.employees, "employee day")} — the only company day with attendance so far.`
    : "No attendance has been recorded in the last 14 company days.";

  return (
    <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <Card>
        <CardHeader
          description={`Against ${plural(summary.totalEmployees, "employee")} on the roster today.`}
          title="How today is progressing"
        />
        <BreakdownBars
          rows={[
            {
              caption: `${summary.checkedOut} finished`,
              label: "Checked out",
              value: summary.checkedOut,
            },
            {
              caption: `${summary.currentlyPresent} open`,
              label: "Still on site",
              value: summary.currentlyPresent,
            },
            {
              caption: `${summary.notCheckedIn} of roster`,
              label: "Not checked in",
              value: summary.notCheckedIn,
            },
          ]}
          unit="employees on the roster"
        />
        <p className="mt-4 border-t border-line-soft pt-3 text-xs leading-relaxed text-ink-soft">
          {summary.lateArrivals === 0
            ? "No late arrivals recorded today. "
            : `${plural(summary.lateArrivals, "late arrival")} recorded today. `}
          {summary.workedMinutes === 0
            ? "No completed working time yet."
            : `${Math.round(summary.workedMinutes / 60)} hours worked between those who checked out.`}
        </p>
      </Card>

      <Card>
        <CardHeader
          description="Only company days with recorded attendance appear."
          title="Attendance over the last 14 company days"
        />
        {trend.length === 0 ? (
          <div className="rounded-[8px] bg-canvas px-4 py-8 text-center">
            <p className="text-sm font-medium text-navy">Nothing to compare yet</p>
            <p className="mt-1 text-xs text-ink-soft">
              The strip fills in as real attendance days accumulate.
            </p>
          </div>
        ) : (
          <>
            <ActivityBars days={trend} metric="employees" />
            <p className="numeric mt-3 border-t border-line-soft pt-3 text-xs text-ink-soft">
              {comparison}
            </p>
          </>
        )}
      </Card>
    </section>
  );
}

function RosterSection({ data }: { data: DashboardData }) {
  const { departments, headcount } = data;
  const assigned = departments.reduce((total, row) => total + row.employeeCount, 0);
  const unassigned = Math.max(0, headcount.total - assigned);

  return (
    <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader
            action={
              <Link
                className="text-sm font-semibold text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                href="/dashboard/employees"
              >
                All employees
              </Link>
            }
            title="Employee summary"
          />
          <div className="divide-y divide-line-soft">
            <MiniStat label="Registered employees" value={headcount.total} />
            <MiniStat label="Active" value={headcount.active} />
            <MiniStat label="Inactive" value={headcount.inactive} />
          </div>
          {headcount.total === 0 ? (
            <div className="mt-4 rounded-[8px] bg-canvas px-4 py-5 text-center">
              <p className="text-sm font-medium text-navy">The roster is empty</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                Add the first employee record to begin tracking attendance.
              </p>
              <ButtonLink className="mt-3" href="/dashboard/employees/new" size="sm">
                <Plus className="size-4" aria-hidden />
                Add employee
              </ButtonLink>
            </div>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            action={
              <Link
                className="text-sm font-semibold text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
                href="/dashboard/departments"
              >
                Departments
              </Link>
            }
            title="Department overview"
          />
          {departments.length === 0 ? (
            <div className="rounded-[8px] bg-canvas px-4 py-6 text-center">
              <p className="text-sm font-medium text-navy">No departments yet</p>
              <p className="mt-1 text-xs text-ink-soft">
                Create one to group employees and report on teams.
              </p>
            </div>
          ) : (
            <BreakdownBars
              rows={departments.map((department) => ({
                caption: plural(department.employeeCount, "employee"),
                label: department.name,
                value: department.employeeCount,
              }))}
              unit="employees"
            />
          )}
          {unassigned > 0 ? (
            <p className="mt-3 text-xs text-ink-soft">
              {plural(unassigned, "employee")} without a department.
            </p>
          ) : null}
        </Card>
      </div>

      <Card>
        <CardHeader description="Newest additions to the roster." title="Recently added" />
        {data.recentEmployees.length === 0 ? (
          <div className="rounded-[8px] bg-canvas px-4 py-8 text-center">
            <p className="text-sm font-medium text-navy">No employees yet</p>
            <p className="mt-1 text-xs text-ink-soft">
              Employee records you create will be listed here.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-line-soft">
            {data.recentEmployees.map((employee) => (
              <li key={employee.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size="sm" />
                <div className="min-w-0 flex-1">
                  <Link
                    className="block truncate text-sm font-medium text-navy transition-colors hover:text-cyan-deep"
                    href={`/dashboard/employees/${employee.id}`}
                  >
                    {employee.fullName}
                  </Link>
                  <p className="numeric truncate text-xs text-ink-soft">
                    {employee.employeeCode}
                    {employee.departmentName ? ` · ${employee.departmentName}` : ""}
                  </p>
                </div>
                <span className="numeric shrink-0 text-xs text-ink-faint">
                  {employee.hireDate
                    ? `Hired ${formatCalendarDate(employee.hireDate, { day: "2-digit", month: "short" })}`
                    : "Hire date not set"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <div className="h-7 w-56 animate-pulse rounded bg-line-soft" />
        <div className="h-4 w-96 animate-pulse rounded bg-line-soft" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 7 }, (_, index) => (
          <div key={index} className="h-[112px] animate-pulse rounded-[12px] bg-line-soft" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="rounded-[12px] border border-line bg-surface p-5">
            <SkeletonRows rows={4} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default async function DashboardOverviewPage() {
  const admin = await requireAdmin();

  return (
    <PageContainer>
      <Suspense fallback={<OverviewSkeleton />}>
        <Overview admin={admin} />
      </Suspense>
    </PageContainer>
  );
}
