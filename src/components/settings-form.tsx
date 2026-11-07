"use client";

import { useActionState } from "react";
import { Save, TriangleAlert } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormActions, Input, Select } from "@/components/ui/field";
import { WEEK_DAYS } from "@/lib/week-days";
import type { Settings } from "@/server/queries/settings";
import { updateSettingsAction } from "@/server/actions/settings";
import type { FormState } from "@/server/actions/auth";

const initialState: FormState = { ok: false };

/**
 * One form, one submit: every preference writes the same `company_settings` row, so the
 * admin never has to guess which half of the page saved.
 */
export function SettingsForm({
  settings,
  timezoneChoices,
}: {
  settings: Settings;
  timezoneChoices: string[];
}) {
  const [state, formAction, pending] = useActionState(updateSettingsAction, initialState);
  const errors = state.errors ?? {};
  const options = timezoneChoices.includes(settings.timezone)
    ? timezoneChoices
    : [settings.timezone, ...timezoneChoices];
  const selectedDays = new Set(settings.workingDays);

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <Card>
        <CardHeader
          description="The name that appears across the portal, and the zone every clock is read in."
          title="Company information"
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            errors={errors.companyName}
            htmlFor="companyName"
            label="Company name"
            required
          >
            <Input
              defaultValue={settings.companyName}
              id="companyName"
              invalid={Boolean(errors.companyName)}
              name="companyName"
              required
            />
          </Field>

          <Field
            errors={errors.timezone}
            hint="Stored timestamps stay in UTC. This only changes how dates and clocks are shown."
            htmlFor="timezone"
            label="Company timezone"
            required
          >
            <Select defaultValue={settings.timezone} id="timezone" name="timezone">
              {options.map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replaceAll("_", " ")}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          description="Used to decide whether a check-in counts as late and how long a working day is."
          title="Attendance preferences"
        />
        <div className="grid gap-5 sm:grid-cols-3">
          <Field errors={errors.standardCheckIn} htmlFor="standardCheckIn" label="Standard check-in">
            <Input
              defaultValue={settings.standardCheckIn}
              id="standardCheckIn"
              invalid={Boolean(errors.standardCheckIn)}
              name="standardCheckIn"
              type="time"
            />
          </Field>

          <Field errors={errors.standardCheckOut} htmlFor="standardCheckOut" label="Standard check-out">
            <Input
              defaultValue={settings.standardCheckOut}
              id="standardCheckOut"
              invalid={Boolean(errors.standardCheckOut)}
              name="standardCheckOut"
              type="time"
            />
          </Field>

          <Field
            errors={errors.lateGraceMinutes}
            hint="Grace before a check-in is marked late."
            htmlFor="lateGraceMinutes"
            label="Late grace (minutes)"
          >
            <Input
              defaultValue={settings.lateGraceMinutes}
              id="lateGraceMinutes"
              invalid={Boolean(errors.lateGraceMinutes)}
              max={240}
              min={0}
              name="lateGraceMinutes"
              step={5}
              type="number"
            />
          </Field>
        </div>

        <fieldset className="mt-6 border-t border-line-soft pt-5">
          <legend className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
            Working days
          </legend>
          <p className="mt-1.5 text-xs text-ink-faint">
            Days without a tick are still recorded, but they no longer count as a standard working
            day when attendance is reviewed.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {WEEK_DAYS.map((day) => (
              <label
                className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-[8px] border px-3 text-sm font-medium transition-colors ${
                  selectedDays.has(day.key)
                    ? "border-cyan/40 bg-cyan-tint text-navy"
                    : "border-line bg-surface text-ink-soft hover:border-navy/25 hover:text-navy"
                }`}
                htmlFor={`workingDays-${day.key}`}
                key={day.key}
              >
                <input
                  defaultChecked={selectedDays.has(day.key)}
                  id={`workingDays-${day.key}`}
                  name="workingDays"
                  type="checkbox"
                  value={day.key}
                  className="size-4 accent-cyan"
                />
                {day.short}
              </label>
            ))}
          </div>
          {errors.workingDays ? (
            <p className="mt-2 text-xs font-medium text-negative" role="alert">
              {errors.workingDays[0]}
            </p>
          ) : null}
        </fieldset>
      </Card>

      {!state.ok && Object.keys(errors).length > 0 ? (
        <p className="flex items-center gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy">
          <TriangleAlert className="size-4 shrink-0 text-negative" aria-hidden />
          Some values need attention. Nothing was saved.
        </p>
      ) : null}

      <FormActions>
        <Button disabled={pending} type="submit">
          <Save className="size-4" aria-hidden />
          {pending ? "Saving…" : "Save settings"}
        </Button>
      </FormActions>
    </form>
  );
}
