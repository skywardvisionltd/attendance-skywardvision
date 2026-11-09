"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { CircleSlash, Hourglass, ShieldQuestion, TriangleAlert } from "lucide-react";
import { FACE_MODEL_ASSETS } from "@/lib/face-models";
import type { FaceRuntimeStatus } from "@/lib/face-types";

/**
 * Why the scanner is not matching anyone, in as much detail as is actually knowable.
 *
 * The states are the server's, read from `/api/face/status`: a browser cannot tell whether a model
 * loaded, and a page that guessed would be guessing about the thing that decides who was at work.
 * What crosses over is a state and a sentence, and the stack trace behind a failure stays in the
 * process log rather than on a screen colleagues can see.
 *
 * The one thing named rather than described is the file a deployment is missing, because the fix is
 * to place a specific authorized weight at a specific path, and a portal that cannot say which one
 * will be "fixed" by downloading whatever is easiest.
 */
export function EngineNotice({
  enabled,
  status,
  problem,
}: {
  enabled: boolean;
  status: FaceRuntimeStatus | null;
  problem: string | null;
}) {
  if (!enabled) {
    return (
      <Panel icon={ShieldQuestion} tone="caution" title="Face recognition is switched off">
        Registrations can still be managed, but the scanner will not compare a camera frame against
        them until{" "}
        <Link
          className="font-medium text-cyan-deep transition-colors hover:text-cyan-press hover:underline"
          href="/dashboard/settings#face-recognition"
        >
          Settings → Face recognition
        </Link>{" "}
        says otherwise. Installing a model is not the same decision as trusting it.
      </Panel>
    );
  }

  if (status === null) {
    return problem ? (
      <Panel icon={TriangleAlert} tone="negative" title="Could not reach the recognition server">
        {problem}
      </Panel>
    ) : (
      <Panel icon={Hourglass} tone="neutral" title="Checking the recognition runtime…">
        This page is asking the deployment what its recognition engine can do, and will say as soon
        as it answers.
      </Panel>
    );
  }

  switch (status.state) {
    case "ready":
      return null;

    case "checking":
    case "loading":
    case "detection-ready":
    case "recognition-ready":
      return (
        <Panel icon={Hourglass} tone="neutral" title="Recognition engine is starting">
          <p>{status.message}</p>
          <p className="mt-2 text-ink-soft">
            The two models load once per server process and stay loaded, so this happens after a
            deployment or a restart — not on every scan.
          </p>
        </Panel>
      );

    case "models-missing": {
      const missing = status.models.filter((model) => !model.present);
      return (
        <Panel icon={CircleSlash} tone="caution" title="Model files are missing">
          <p>
            Face attendance cannot run yet: this deployment has no model files. The engine needs
            these, in order:
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {(missing.length > 0 ? missing : status.models).map((model) => (
              <li key={model.role} className="text-sm">
                <span className="numeric rounded bg-canvas px-1.5 py-0.5 text-[13px] text-navy ring-1 ring-line">
                  {assetPath(model.role)}
                </span>{" "}
                <span className="text-ink-soft">— {purpose(model.role)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2">
            The portal does not download weights, and no substitute model is used automatically: they
            have to be the assets the owner authorized, placed under{" "}
            <span className="numeric">public/models/</span> on this deployment. Their provenance and
            licences are recorded in <span className="numeric">docs/face-recognition.md</span>.
          </p>
          <p className="mt-2 text-ink-soft">
            Until then, the camera preview above is the only thing this page can honestly do — mark
            attendance with the QR scanner or the manual fallback.
          </p>
        </Panel>
      );
    }

    case "package-missing":
      return (
        <Panel icon={CircleSlash} tone="caution" title="Inference package is not installed">
          <p>
            The model files are on this deployment, but the package that runs them is not, so nothing
            can turn a frame into a match. Installing it is{" "}
            <span className="numeric rounded bg-canvas px-1.5 py-0.5 text-[13px] text-navy ring-1 ring-line">
              npm install onnxruntime-node
            </span>{" "}
            and a redeploy.
          </p>
          <p className="mt-2">
            Recognition stays off rather than falling back to a weaker comparison or an outside
            service.
          </p>
        </Panel>
      );

    case "failed":
      return (
        <Panel icon={TriangleAlert} tone="negative" title="Recognition engine failed to start">
          <p>{status.message}</p>
          <p className="mt-2 text-ink-soft">
            The reason is recorded in the server log as{" "}
            <span className="numeric">face.runtime_failed</span>. A model that loads but cannot run
            is reported here rather than quietly treated as ready.
          </p>
        </Panel>
      );
  }
}

function assetPath(role: string): string {
  return FACE_MODEL_ASSETS.find((asset) => asset.role === role)?.path ?? role;
}

function purpose(role: string): string {
  return FACE_MODEL_ASSETS.find((asset) => asset.role === role)?.purpose ?? role;
}

function Panel({
  icon: Icon,
  title,
  tone,
  children,
}: {
  icon: LucideIcon;
  title: string;
  tone: "neutral" | "caution" | "negative";
  children: ReactNode;
}) {
  const shell = {
    neutral: "border-line bg-surface",
    caution: "border-caution/25 bg-caution-tint",
    negative: "border-negative/25 bg-negative-tint",
  }[tone];

  const icon = {
    neutral: "text-ink-soft",
    caution: "text-caution",
    negative: "text-negative",
  }[tone];

  return (
    <div className={`flex items-start gap-3 rounded-[12px] border px-4 py-3.5 ${shell}`}>
      <Icon className={`mt-0.5 size-5 shrink-0 ${icon}`} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm leading-relaxed text-ink">
        <p className="text-sm font-semibold text-navy">{title}</p>
        {children}
      </div>
    </div>
  );
}
