import { Clock3, UserCircle } from "lucide-react";
import {
  AccountProfileForm,
  AccountSecurityNote,
  PasswordChangeForm,
} from "@/components/account-forms";
import { Card, CardHeader } from "@/components/ui/card";
import { MiniStat } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { FlashMessage } from "@/components/ui/states";
import { requireAdmin } from "@/lib/auth";
import { formatCalendarDate, formatClock, requestTime } from "@/lib/time";
import { readParam, type RawParams } from "@/lib/search-params";
import { readAccountProfile } from "@/server/account";
import { getSettings } from "@/server/queries";

export const metadata = { title: "Admin account — Skyward Vision" };
export const instant = false;

function moment(value: Date | null, timeZone: string): string {
  if (!value) return "Not recorded";
  return `${formatCalendarDate(value)} · ${formatClock(value, timeZone)}`;
}

export default async function AdminAccountPage(props: { searchParams: Promise<RawParams> }) {
  // Segments render alongside the layout, not after it, so the check cannot live only there.
  const admin = await requireAdmin();
  const raw = await props.searchParams;
  const [account, settings, now] = await Promise.all([
    readAccountProfile(admin.id),
    getSettings(),
    requestTime(),
  ]);

  if (!account) return null;

  const saved = readParam(raw, "saved");
  const zone = settings.timezone;

  return (
    <PageContainer>
      <PageHeader
        breadcrumbs={[
          { href: "/dashboard", label: "Dashboard" },
          { href: "/dashboard/settings", label: "Settings" },
          { label: "Admin account" },
        ]}
        description="Sign-in details for the administrator account behind this portal. Company preferences live in Settings and are kept separate from these."
        title="Admin account"
      />

      {saved === "profile" ? (
        <FlashMessage>Account details saved. Older sessions were signed out.</FlashMessage>
      ) : null}
      {saved === "password" ? (
        <FlashMessage>Password updated. Other sessions now need it to sign in again.</FlashMessage>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
        <div className="flex flex-col gap-5">
          <AccountProfileForm
            account={{ email: account.email, fullName: account.fullName, username: account.username }}
          />
          <PasswordChangeForm />
        </div>

        <div className="flex flex-col gap-4 xl:sticky xl:top-6">
          <Card>
            <CardHeader className="mb-3" title="Current account" />
            <div className="divide-y divide-line-soft">
              <MiniStat label="Username" value={account.username} />
              <MiniStat label="Display name" value={account.fullName} />
              <MiniStat label="Login email" value={account.email} />
            </div>
          </Card>

          <Card>
            <CardHeader
              description="Read from the account row, in company time."
              title="Account information"
            />
            <div className="divide-y divide-line-soft">
              <MiniStat label="Last signed in" value={moment(account.lastLoginAt, zone)} />
              <MiniStat label="Details updated" value={moment(account.updatedAt, zone)} />
              <MiniStat label="Account created" value={moment(account.createdAt, zone)} />
              <MiniStat label="Now" value={`${formatClock(now, zone)} · ${zone}`} />
            </div>
            <p className="mt-4 flex items-start gap-2 border-t border-line-soft pt-3 text-xs leading-relaxed text-ink-soft">
              <UserCircle className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-hidden />
              <span>One administrator signs in to this portal. Changing these details updates that account — it never creates another.</span>
            </p>
          </Card>

          <Card>
            <CardHeader className="mb-3" title="Account security" />
            <div className="flex flex-col gap-2.5">
              <AccountSecurityNote sessionsSignedOut={saved === "password"} />
              <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
                <Clock3 className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-hidden />
                <span>Failed sign-ins are throttled per address and email, and the reason is never told to whoever is typing.</span>
              </p>
            </div>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}
