"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { CircleSlash, Hourglass, ShieldQuestion, TriangleAlert } from "lucide-react";
import { FACE_MODEL_ASSETS } from "@/lib/face-models";
import type { EngineStatus } from "@/components/face/face-engine";

/**
 * Why the scanner is not matching anyone, in as much detail as is actually knowable.
 *
 * The names of the missing files are printed rather than a generic &ldquo;engine unavailable&rdquo;,
 * because the fix is to place specific authorized weights at specific paths, and a portal that
 * cannot say which ones is a portal that will be "fixed" by downloading whatever is easiest.
 */
export function EngineNotice({
  enabled,
  engine,
}: {
  enabled: boolean;
  engine: EngineStatus | null;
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

  if (engine === null) {
    return (
      <Panel icon={Hourglass} tone="neutral" title="Checking for the recognition engine…">
        The scanner looks for the model files once, when this page opens.
      </Panel>
    );
  }

  if (engine.kind === "ready") return null;

  if (engine.kind === "assets-missing") {
    return (
      <Panel
        icon={CircleSlash}
        tone="caution"
        title="Recognition engine not connected"
      >
        <p>
          Face attendance cannot run yet: this deployment has no model files. The browser would need
          these, in order:
        </p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {engine.missing.map((file) => (
            <li key={file.path} className="text-sm">
              <span className="numeric rounded bg-canvas px-1.5 py-0.5 text-[13px] text-navy ring-1 ring-line">
                {file.path}
              </span>{" "}
              <span className="text-ink-soft">— {rolePurpose(file.role)}</span>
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

  if (engine.kind === "runtime-missing") {
    return (
      <Panel icon={CircleSlash} tone="caution" title="Model files found, runtime not installed">
        <p>
          These files are present:{" "}
          {engine.present.map((path) => (
            <span
              className="numeric rounded bg-canvas px-1.5 py-0.5 text-[13px] text-navy ring-1 ring-line"
              key={path}
            >
              {path}
            </span>
          ))}
        </p>
        <p className="mt-2">
          No inference runtime is compiled into this build, so nothing can turn a frame into an
          embedding yet. Recognition stays off rather than falling back to a weaker comparison.
        </p>
      </Panel>
    );
  }

  return (
    <Panel icon={TriangleAlert} tone="negative" title="Could not check the engine">
      {engine.message}
    </Panel>
  );
}

function rolePurpose(role: string): string {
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
