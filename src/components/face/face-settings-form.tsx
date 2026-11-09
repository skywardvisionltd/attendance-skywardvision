"use client";

import { useActionState } from "react";
import { Check, CircleSlash, Save, TriangleAlert } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormActions, Input } from "@/components/ui/field";
import { useFaceStatus } from "@/components/face/face-engine";
import { FACE_MODEL_ASSETS } from "@/lib/face-models";
import { saveFaceSettingsAction } from "@/server/actions/faces";
import type { Settings } from "@/server/queries/settings";
import type { FormState } from "@/server/actions/auth";

const initialState: FormState = { ok: false };

/**
 * Recognition preferences, kept in a form of their own so the company form above never has to
 * carry biometric fields. The switch defaults to off and the limits are stated next to the
 * numbers they belong to: an admin who raises the threshold without reading the second paragraph
 * has made a decision about their whole gallery, not about a slider.
 */
export function FaceSettingsForm({ settings }: { settings: Settings }) {
  const [state, formAction, pending] = useActionState(saveFaceSettingsAction, initialState);
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex scroll-mt-24 flex-col gap-5" id="face-recognition">
      <Card>
        <CardHeader
          description="How the face scanner compares a camera frame against the registered templates, and whether it is allowed to try at all."
          title="Face recognition"
        />

        <label
          className={`flex cursor-pointer items-start gap-3 rounded-[8px] border px-3.5 py-3 transition-colors ${
            settings.faceRecognitionEnabled
              ? "border-cyan/40 bg-cyan-tint"
              : "border-line bg-surface hover:border-navy/25"
          }`}
          htmlFor="faceRecognitionEnabled"
        >
          <input
            className="mt-1 size-4 shrink-0 accent-cyan"
            defaultChecked={settings.faceRecognitionEnabled}
            id="faceRecognitionEnabled"
            name="faceRecognitionEnabled"
            type="checkbox"
            value="on"
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-navy">
              Allow face recognition attendance
            </span>
            <span className="mt-0.5 block text-xs leading-relaxed text-ink-soft">
              Off means the scanner cannot compare a frame against any template, even with the
              hardware present and a camera open. Registrations stay manageable either way.
            </span>
          </span>
        </label>

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Field
            errors={errors.faceMatchThreshold}
            hint="Cosine similarity a candidate must reach to be offered for approval. Below 0.10 admits almost anyone; above 0.90 admits nobody twice."
            htmlFor="faceMatchThreshold"
            label="Match threshold"
          >
            <Input
              defaultValue={settings.faceMatchThreshold}
              id="faceMatchThreshold"
              invalid={Boolean(errors.faceMatchThreshold)}
              max={0.95}
              min={0.1}
              name="faceMatchThreshold"
              step={0.01}
              type="number"
            />
          </Field>

          <Field
            errors={errors.faceAmbiguityMargin}
            hint="How much further ahead the leader must be. A second candidate inside this margin stops the match instead of guessing."
            htmlFor="faceAmbiguityMargin"
            label="Ambiguity margin"
          >
            <Input
              defaultValue={settings.faceAmbiguityMargin}
              id="faceAmbiguityMargin"
              invalid={Boolean(errors.faceAmbiguityMargin)}
              max={0.5}
              min={0}
              name="faceAmbiguityMargin"
              step={0.01}
              type="number"
            />
          </Field>

          <Field
            errors={errors.faceMaxImageSize}
            hint="Longest edge, in pixels, of the frame handed to the model. Larger frames cost time, not accuracy."
            htmlFor="faceMaxImageSize"
            label="Maximum frame size (px)"
          >
            <Input
              defaultValue={settings.faceMaxImageSize}
              id="faceMaxImageSize"
              invalid={Boolean(errors.faceMaxImageSize)}
              max={1920}
              min={160}
              name="faceMaxImageSize"
              step={40}
              type="number"
            />
          </Field>

          <Field
            errors={errors.faceFrameIntervalMs}
            hint="How often the open camera is examined while the scanner waits for someone. The floor below is the server's own ceiling: it answers at most 120 frames a minute per session, so asking faster would only produce frames it refuses."
            htmlFor="faceFrameIntervalMs"
            label="Check interval (ms)"
          >
            <Input
              defaultValue={settings.faceFrameIntervalMs}
              id="faceFrameIntervalMs"
              invalid={Boolean(errors.faceFrameIntervalMs)}
              max={10000}
              min={500}
              name="faceFrameIntervalMs"
              step={50}
              type="number"
            />
          </Field>
        </div>

        <ModelFiles />

        <h3 className="mt-6 border-t border-line-soft pt-5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
          What this feature does not do
        </h3>
        <ul className="mt-3 flex flex-col gap-2.5 text-sm text-ink">
          <li className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-caution" aria-hidden />
            <span>
              <span className="font-medium text-navy">There is no liveness detection.</span> Nothing
              here distinguishes a person standing at the scanner from a photograph or a phone
              screen held up to it. The explicit approval step exists because of that, and it is the
              only thing standing between a printed face and a recorded check-in.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-caution" aria-hidden />
            <span>
              <span className="font-medium text-navy">These numbers are not calibrated.</span> The
              defaults are ordinary starting points for this class of model, not measurements of
              your cameras, your lighting or your people. Review the recognition attempts for the
              first weeks before trusting the threshold.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-caution" aria-hidden />
            <span>
              <span className="font-medium text-navy">A match is an opinion, not a record.</span>{" "}
              Recognition never writes attendance. The employee is shown to the admin, and the
              attendance row appears only after the approval button is pressed.
            </span>
          </li>
        </ul>

        {state.ok && state.message ? (
          <p className="mt-5 flex items-center gap-2 rounded-[8px] border border-positive/25 bg-positive-tint px-3.5 py-2.5 text-sm text-navy">
            <Check className="size-4 shrink-0 text-positive" aria-hidden />
            {state.message}
          </p>
        ) : null}

        {!state.ok && Object.keys(errors).length > 0 ? (
          <p className="mt-5 flex items-center gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy" role="alert">
            <TriangleAlert className="size-4 shrink-0 text-negative" aria-hidden />
            Some values need attention. Nothing was saved.
          </p>
        ) : null}

        <FormActions>
          <Button disabled={pending} type="submit">
            <Save className="size-4" aria-hidden />
            {pending ? "Saving…" : "Save recognition settings"}
          </Button>
        </FormActions>
      </Card>
    </form>
  );
}

/**
 * What this deployment has, as the server reports it: the two weights, and where the runtime has
 * got to.
 *
 * One status call, answered from what the process already knows rather than by loading a model into
 * a page render, so an administrator can find out whether recognition works without opening the
 * scanner and watching a camera fail. Presence is reported by role, not by path: the browser already
 * knows the paths it is supposed to be given, and the server never sends the one it resolved.
 */
function ModelFiles() {
  const { status, problem } = useFaceStatus();

  return (
    <div className="mt-6 border-t border-line-soft pt-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
        Model files this feature needs
      </p>
      <ul className="mt-3 flex flex-col divide-y divide-line-soft rounded-[8px] border border-line px-3">
        {FACE_MODEL_ASSETS.map((asset) => {
          const present = status?.models.find((model) => model.role === asset.role)?.present;
          return (
            <li className="flex items-start gap-2.5 py-2.5 text-sm" key={asset.path}>
              {present ? (
                <Check className="mt-0.5 size-4 shrink-0 text-positive" aria-hidden />
              ) : (
                <CircleSlash className="mt-0.5 size-4 shrink-0 text-ink-faint" aria-hidden />
              )}
              <span className="min-w-0">
                <span className="numeric block text-[13px] font-medium text-navy">{asset.path}</span>
                <span className="block text-xs text-ink-soft">
                  {asset.role} — {asset.purpose}
                </span>
              </span>
              <span className="ml-auto text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-soft">
                {present === undefined ? "Checking…" : present ? "Found" : "Missing"}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2.5 text-xs leading-relaxed text-ink-soft">
        {status
          ? status.message
          : (problem ?? "Asking this deployment what its recognition engine can do…")}
      </p>
      <p className="mt-2.5 text-xs leading-relaxed text-ink-faint">
        The portal does not download weights and never substitutes another model: they have to be the
        files the owner authorised, placed under <span className="numeric">public/models/</span> on
        this deployment, with their provenance and licences recorded in{" "}
        <span className="numeric">docs/face-recognition.md</span>. Inference runs here, on this
        server — no frame is sent to any outside recognition service.
      </p>
    </div>
  );
}
