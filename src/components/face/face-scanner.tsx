"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  Camera,
  CameraOff,
  CircleSlash,
  Hourglass,
  LogIn,
  LogOut,
  ScanFace,
  Search,
  TriangleAlert,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CAMERA_COPY, useFaceCamera } from "@/components/face/use-face-camera";
import { FaceConfirmation } from "@/components/face/face-confirmation";
import { EngineNotice } from "@/components/face/engine-notice";
import { scanFrame, useFaceStatus } from "@/components/face/face-engine";
import { approveFaceAttendanceAction, type FaceApprovalState } from "@/server/actions/faces";
import type { RecognitionState } from "@/lib/face-types";
import type { ScanMode } from "@/components/scanner/scan-confirmation";

export type FaceScannerProps = {
  timezone: string;
  /** `company_settings.face_recognition_enabled`, read server-side so the switch is authoritative. */
  enabled: boolean;
  /** Frames are resized to this longest edge before they are sent for recognition. */
  maxImageSize: number;
  /** How often the loop is allowed to ask the server about a face. */
  frameIntervalMs: number;
  /** Templates the scanner could match against, counted in the same query that renders the page. */
  gallerySize: number;
};

/**
 * Where the scanner is between "camera off" and "attendance recorded". `no_face`, `multiple_faces`
 * and `processing` are what the server reported about the last frame; everything after `matched` is
 * the administrator's decision, which is why the loop stops when it gets there.
 */
type Phase =
  | "waiting"
  | "searching"
  | "no_face"
  | "multiple_faces"
  | "processing"
  | "result";

/** What the loop last reported. `waiting` is not a reading, it is the absence of one. */
type Reading = Exclude<Phase, "waiting">;

export function FaceScanner(props: FaceScannerProps) {
  // The mode is the administrator's decision and stays put: a match never changes it, and the
  // confirmation only ever offers the action belonging to the selected tab.
  const [mode, setMode] = useState<ScanMode>("check_in");
  const { status: engine, problem: statusProblem } = useFaceStatus();
  /** The last thing the loop learned. Null means "asking", which is what the banner should say. */
  const [reading, setReading] = useState<Reading | null>(null);
  const [scan, setScan] = useState<RecognitionState | null>(null);
  const [outcome, setOutcome] = useState<FaceApprovalState | null>(null);

  const { status: camera, attachVideo, start, stopScanning, grabFrame } = useFaceCamera();
  const [pending, startTransition] = useTransition();

  const frameTimer = useRef<number | null>(null);
  const busyRef = useRef(false);
  const scannerId = useRef<string | null>(null);

  const engineReady = engine?.state === "ready";
  const matched = scan?.kind === "matched" ? scan : null;
  // A match is the only result that opens the approval dialog; every other kind is a sentence.
  const refusal = scan && scan.kind !== "matched" ? scan : null;
  const confirming = Boolean(matched && !outcome);
  const loopAllowed =
    props.enabled &&
    engineReady &&
    camera === "live" &&
    props.gallerySize > 0 &&
    !confirming &&
    !outcome &&
    reading !== "result";

  const phase: Phase = reading ?? (loopAllowed ? "searching" : "waiting");

  /**
   * One pass: a frame, compressed here and measured on the server, and whatever that server says
   * about who it is.
   *
   * A frame with nobody in it, or with two people in it, is a banner rather than a refusal panel: it
   * is the normal state of a camera pointed at a room, and stopping to explain it every second would
   * make the scanner unusable. Anything the server actually decided — including a decision not to
   * decide — stops the loop until the administrator looks again.
   */
  const inspect = useCallback(async () => {
    if (!loopAllowed || busyRef.current) return;
    busyRef.current = true;

    try {
      const frame = await grabFrame(props.maxImageSize);
      if (!frame) {
        setReading("searching");
        return;
      }

      setReading("processing");
      const result = await scanFrame(frame.jpeg, scannerId.current ??= crypto.randomUUID());
      setScan(result);

      if (result.kind === "no_face") {
        setReading("no_face");
        return;
      }
      if (result.kind === "multiple_faces") {
        setReading("multiple_faces");
        return;
      }
      setReading("result");
    } catch {
      setScan({
        kind: "error",
        message: "The portal could not be reached to check this face. Check the connection.",
      });
      setReading("result");
    } finally {
      busyRef.current = false;
    }
  }, [grabFrame, loopAllowed, props.maxImageSize]);

  useEffect(() => {
    if (!loopAllowed) {
      if (frameTimer.current !== null) window.clearInterval(frameTimer.current);
      frameTimer.current = null;
      return;
    }

    // The first pass happens one interval in, not synchronously: an immediate read would only
    // produce a frame the camera has not had time to deliver, and would re-render this component
    // before the browser has painted the preview.
    frameTimer.current = window.setInterval(() => void inspect(), props.frameIntervalMs);

    return () => {
      if (frameTimer.current !== null) window.clearInterval(frameTimer.current);
      frameTimer.current = null;
    };
  }, [inspect, loopAllowed, props.frameIntervalMs]);

  // Recording the approval ends this person's turn; the loop resumes on the next interval.
  const rescan = () => {
    setScan(null);
    setOutcome(null);
    setReading(null);
  };

  const approve = () => {
    if (!matched) return;
    startTransition(async () => {
      const data = new FormData();
      data.set("ticket", matched.ticket);
      data.set("action", mode);
      setOutcome(await approveFaceAttendanceAction({ ok: false }, data));
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <ModeTabs
        confirming={confirming}
        mode={mode}
        onMode={setMode}
        timezone={props.timezone}
      />

      <div className="relative overflow-hidden rounded-[12px] border border-line bg-navy shadow-card">
        <video
          ref={attachVideo}
          playsInline
          muted
          className={`block aspect-[3/4] w-full -scale-x-100 bg-navy object-cover sm:aspect-[4/3] ${
            camera === "live" ? "" : "opacity-0"
          }`}
        />

        {camera === "live" ? (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span
              className={`block size-[min(58vw,15rem)] rounded-full border-[3px] ${
                phase === "no_face" || phase === "multiple_faces"
                  ? "border-caution/80"
                  : "border-surface/80"
              } shadow-[0_0_0_9999px_rgba(16,23,39,0.5)]`}
            />
          </div>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            {camera === "starting" ? (
              <ScanFace className="size-9 animate-pulse text-cyan" aria-hidden />
            ) : (
              <CameraOff className="size-9 text-surface/60" aria-hidden />
            )}
            <p className="text-sm font-semibold text-surface">{CAMERA_COPY[camera].title}</p>
            <p className="max-w-sm text-xs leading-relaxed text-surface/70">
              {CAMERA_COPY[camera].body}
            </p>
          </div>
        )}

        {camera === "live" ? (
          <PreviewBanner phase={phase} scan={scan} />
        ) : null}
      </div>

      <p aria-live="polite" className="sr-only">
        {statusLine(camera, phase, scan, props.enabled)}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {camera === "live" ? (
          <Button onClick={stopScanning} variant="secondary">
            <CameraOff className="size-4" aria-hidden />
            Stop camera
          </Button>
        ) : (
          <Button disabled={camera === "starting"} onClick={() => void start()}>
            <Camera className="size-4" aria-hidden />
            {camera === "starting" ? "Starting…" : "Start camera"}
          </Button>
        )}

        <span className="text-xs leading-relaxed text-ink-soft">
          {props.gallerySize === 0
            ? "No face is registered yet, so there is nothing to match."
            : `${props.gallerySize} registered ${props.gallerySize === 1 ? "face" : "faces"} available to match.`}
        </span>
      </div>

      {!props.enabled || !engineReady ? (
        <EngineNotice enabled={props.enabled} status={engine} problem={statusProblem} />
      ) : null}

      {reading === "result" && refusal && !outcome ? (
        <Refusal notice={refusal} onRetry={rescan} showRetry={camera === "live"} />
      ) : null}

      {matched && !outcome ? (
        <FaceConfirmation
          match={matched}
          mode={mode}
          onCancel={rescan}
          onApprove={approve}
          pending={pending}
        />
      ) : null}

      {outcome ? (
        <OutcomePanel mode={mode} onContinue={rescan} onReview={() => setOutcome(null)} outcome={outcome} />
      ) : null}

      <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
        <Search className="mt-0.5 size-4 shrink-0" aria-hidden />
        A face match identifies a stored template, not a living person in front of the camera —
        that is why every mark still needs the administrator&rsquo;s confirmation, and why this
        portal records the decision and throws the frame away. Each frame is measured on this
        portal&rsquo;s own server and never on a service it does not run. The QR scanner remains the
        fallback for any employee who is not registered.
      </p>
    </div>
  );
}

function ModeTabs({
  mode,
  onMode,
  confirming,
  timezone,
}: {
  mode: ScanMode;
  onMode: (mode: ScanMode) => void;
  confirming: boolean;
  timezone: string;
}) {
  return (
    <div className="rounded-[14px] border border-line bg-surface p-1.5 shadow-card">
      <div aria-label="Attendance action" className="grid grid-cols-2 gap-1.5" role="tablist">
        {(["check_in", "check_out"] as const).map((value) => {
          const active = mode === value;
          return (
            <button
              aria-selected={active}
              className={`flex flex-col items-center justify-center gap-1 rounded-[10px] px-3 py-2.5 transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                active ? "bg-navy text-surface shadow-sm" : "text-ink-soft hover:bg-canvas hover:text-navy"
              }`}
              disabled={confirming}
              key={value}
              onClick={() => onMode(value)}
              role="tab"
              type="button"
            >
              <span className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em]">
                {value === "check_in" ? (
                  <LogIn className="size-4" aria-hidden />
                ) : (
                  <LogOut className="size-4" aria-hidden />
                )}
                {value === "check_in" ? "Check-in" : "Check-out"}
              </span>
              <span
                className={`text-[10px] font-medium uppercase tracking-[0.1em] ${
                  active ? "text-surface/70" : "text-ink-faint"
                }`}
              >
                {value === "check_in" ? "Arrivals" : "Departures"}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-0.5 pt-2">
        <p className="text-xs leading-relaxed text-ink-soft">
          The selected tab decides what a match records. It never switches on its own, and nothing is
          written until you approve the confirmation.
        </p>
        <CompanyClock className="text-xs" timezone={timezone} />
      </div>
    </div>
  );
}

/** The company-local wall clock, ticked once a minute. Times are stored by the server, never here. */
export function CompanyClock({ timezone, className = "" }: { timezone: string; className?: string }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <span className={`numeric text-ink-soft ${className}`}>
      {now ? (
        <>
          {new Intl.DateTimeFormat("en-GB", {
            timeZone: timezone,
            hourCycle: "h23",
            weekday: "short",
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          }).format(now)}{" "}
          <span className="text-ink-faint">{timezone}</span>
        </>
      ) : (
        "—"
      )}
    </span>
  );
}

function PreviewBanner({ phase, scan }: { phase: Phase; scan: RecognitionState | null }) {
  const copy =
    phase === "no_face"
      ? { text: "No face in frame", tone: "border-caution/40 bg-caution-tint" }
      : phase === "multiple_faces"
        ? { text: "More than one face in frame", tone: "border-caution/40 bg-caution-tint" }
        : phase === "processing"
          ? { text: "Checking…", tone: "border-cyan/40 bg-cyan-tint" }
          : phase === "searching"
            ? { text: "Looking for a face…", tone: "border-line bg-surface/90" }
            : scan?.kind === "matched"
              ? { text: `Matched · ${scan.employee.fullName}`, tone: "border-positive/40 bg-positive-tint" }
              : { text: "Camera running", tone: "border-line bg-surface/90" };

  return (
    <div className="absolute inset-x-0 bottom-0 flex justify-center p-3">
      <span
        className={`rounded-full border px-3 py-1.5 text-xs font-semibold text-navy shadow-sm ${copy.tone}`}
      >
        {copy.text}
      </span>
    </div>
  );
}

function statusLine(
  camera: ReturnType<typeof useFaceCamera>["status"],
  phase: Phase,
  scan: RecognitionState | null,
  enabled: boolean,
): string {
  if (!enabled) return "Face recognition is switched off in settings.";
  if (camera !== "live") return CAMERA_COPY[camera].title;
  if (phase === "no_face") return "No face is clearly in frame yet.";
  if (phase === "multiple_faces") return "More than one face is in frame.";
  if (phase === "processing") return "Checking this face against the registrations on file.";
  if (scan && scan.kind !== "matched") return scan.kind === "empty" ? "No registrations to match." : scan.message;
  if (scan?.kind === "matched") return `Recognized ${scan.employee.fullName}. Waiting for approval.`;
  return "Camera running.";
}

/** Every non-match reads as its own sentence; "unknown" and "ambiguous" are not the same event. */
function Refusal({
  notice,
  onRetry,
  showRetry,
}: {
  notice: Exclude<RecognitionState, { kind: "matched" }>;
  onRetry: () => void;
  showRetry: boolean;
}) {
  const message =
    notice.kind === "empty"
      ? "No employee has a face on file yet, so there is nothing to compare against."
      : notice.message;

  const Icon =
    notice.kind === "ambiguous" || notice.kind === "multiple_faces"
      ? Users
      : notice.kind === "off" || notice.kind === "throttled"
        ? CircleSlash
        : notice.kind === "error"
          ? TriangleAlert
          : Hourglass;

  return (
    <div className="flex items-start gap-3 rounded-[12px] border border-negative/25 bg-negative-tint px-4 py-3">
      <Icon className="mt-0.5 size-5 shrink-0 text-negative" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-navy">{REFUSAL_TITLE[notice.kind]}</p>
        <p className="mt-0.5 text-sm text-ink">{message}</p>
        {"confidence" in notice ? (
          <p className="numeric mt-1 text-xs text-ink-soft">
            Closest similarity {notice.confidence.toFixed(3)} — below the margin the settings allow.
          </p>
        ) : null}
      </div>
      {showRetry ? (
        <Button onClick={onRetry} size="sm" variant="secondary">
          Try again
        </Button>
      ) : null}
    </div>
  );
}

const REFUSAL_TITLE: Record<Exclude<RecognitionState["kind"], "matched">, string> = {
  off: "Face recognition is off",
  empty: "Nothing to match",
  no_face: "No face detected",
  multiple_faces: "More than one person",
  unknown: "Not recognized",
  ambiguous: "Two registrations are too close",
  low_confidence: "Closest match is too weak",
  throttled: "Scanner paused",
  error: "Recognition failed",
};

function OutcomePanel({
  mode,
  outcome,
  onContinue,
  onReview,
}: {
  mode: ScanMode;
  outcome: FaceApprovalState;
  onContinue: () => void;
  onReview: () => void;
}) {
  const [pending, startTransition] = useTransition();

  if (!outcome.ok) {
    return (
      <div className="flex flex-col gap-3 rounded-[12px] border border-negative/25 bg-negative-tint p-4">
        <p className="flex items-start gap-2 text-sm font-semibold text-navy">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-negative" aria-hidden />
          {outcome.message ?? "Attendance was not recorded."}
        </p>
        <div className="flex gap-2">
          <Button onClick={onContinue} size="sm" variant="primary">
            Look at the camera again
          </Button>
          <Button onClick={onReview} size="sm" variant="ghost">
            Back to the employee
          </Button>
        </div>
      </div>
    );
  }

  const action = outcome.action ?? mode;

  return (
    <div
      aria-live="polite"
      className="flex flex-col gap-3 rounded-[12px] border border-positive/25 bg-positive-tint p-4"
    >
      <div className="flex items-start gap-3">
        <ScanFace className="mt-0.5 size-5 shrink-0 text-positive" aria-hidden />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-positive">
            {action === "check_in" ? "Check-in recorded" : "Check-out recorded"}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-navy">
            {outcome.employeeName
              ? `${outcome.employeeName}${outcome.employeeCode ? ` · ${outcome.employeeCode}` : ""}`
              : "Attendance recorded"}
          </p>
          <p className="numeric mt-1 text-sm text-ink">{outcome.detail ?? outcome.message}</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-soft">
            Stored with method &ldquo;Face recognition&rdquo; in the same attendance table a QR scan
            writes to. The {action === "check_in" ? "check-in" : "check-out"} tab stays selected for
            the next employee.
          </p>
        </div>
      </div>
      <Button
        className="self-start"
        disabled={pending}
        onClick={() => startTransition(onContinue)}
        size="sm"
        variant="primary"
      >
        <Camera className="size-4" aria-hidden />
        Next employee
      </Button>
    </div>
  );
}
