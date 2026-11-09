import { Clock, Globe2, ShieldCheck } from "lucide-react";
import { FaceSettingsForm } from "@/components/face/face-settings-form";
import { SettingsForm } from "@/components/settings-form";
import { SettingsReset } from "@/components/settings-reset";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FlashMessage } from "@/components/ui/states";
import { MiniStat } from "@/components/ui/stat";
import { PageContainer, PageHeader } from "@/components/ui/page";
import { DEFAULT_TIMEZONE, TIMEZONE_CHOICES, formatClock, formatDay, requestTime, weekdayKey } from "@/lib/time";
import { WEEK_DAYS } from "@/lib/week-days";
import { readParam, type RawParams } from "@/lib/search-params";
import { requireAdmin } from "@/lib/auth";
import { readResetTally } from "@/server/deletion";
import { getSettings } from "@/server/queries";

export const metadata = { title: "Company settings — Skyward Vision" };
export const instant = false;

export default async function SettingsPage(props: { searchParams: Promise<RawParams> }) {
  // Segments render alongside the layout, not after it, so the check cannot live only there.
  await requireAdmin();

  const raw = await props.searchParams;
  const settings = await getSettings();
  const now = await requestTime();
  // Counted live so the reset card reports what is actually in the database, not a rough claim.
  const tally = await readResetTally();

  const saved = readParam(raw, "saved") === "1";
  const reset = readParam(raw, "reset") === "1";
  const zone = settings.timezone || DEFAULT_TIMEZONE;
  const today = WEEK_DAYS.find((day) => day.key === weekdayKey(now, zone));

  return (
    <PageContainer>
      <PageHeader
        breadcrumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Company settings" }]}
        description="Company-level preferences saved to the linked database. Sign-in details live under Admin account, and neither page touches the other. Attendance events themselves are never rewritten when these change."
        title="Company settings"
      />

      {saved ? <FlashMessage>Settings saved to the database.</FlashMessage> : null}
      {reset ? (
        <FlashMessage>
          Site reset complete. Employees, departments, attendance history, QR credentials and every
          share link were removed; your account and these settings were kept.
        </FlashMessage>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          <SettingsForm settings={settings} timezoneChoices={[...TIMEZONE_CHOICES]} />

          <FaceSettingsForm settings={settings} />

          {tally ? <SettingsReset tally={tally} /> : null}
        </div>

        <div className="flex flex-col gap-4 xl:sticky xl:top-6">
          <Card>
            <CardHeader
              description="How the stored UTC instants are being presented right now."
              title="Company clock"
            />
            <div className="divide-y divide-line-soft">
              <MiniStat label="Local time" value={formatClock(now, zone)} />
              <MiniStat label="Local date" value={formatDay(now, zone)} />
              <MiniStat label="Weekday" value={today ? today.label : "—"} />
              <MiniStat label="Timezone" value={zone} />
            </div>
          </Card>

          <Card>
            <CardHeader className="mb-3" title="Working pattern" />
            <ul className="flex flex-col gap-2.5">
              <li className="flex items-start gap-2.5 text-sm text-ink">
                <Clock className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-hidden />
                <span>
                  Standard day runs {settings.standardCheckIn} to {settings.standardCheckOut}, with
                  late arrivals flagged after a {settings.lateGraceMinutes} minute grace.
                </span>
              </li>
              <li className="flex items-start gap-2.5 text-sm text-ink">
                <Globe2 className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-hidden />
                <span>
                  Working days: {settings.workingDays.length} of 7 selected. Unchecked days still
                  record attendance and are shown separately.
                </span>
              </li>
            </ul>
          </Card>

          <Card>
            <CardHeader
              description="Kept apart from these company preferences on purpose."
              title="Admin account"
            />
            <p className="text-sm text-ink-soft">
              Your username, login email and password are signed-in details, not company settings.
            </p>
            <ButtonLink
              className="mt-4 w-full justify-center sm:w-auto"
              href="/dashboard/settings/account"
              variant="secondary"
            >
              <ShieldCheck className="size-4" aria-hidden />
              Open admin account
            </ButtonLink>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}
