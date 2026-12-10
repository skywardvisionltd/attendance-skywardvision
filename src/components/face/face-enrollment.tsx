"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CameraOff,
  CircleCheck,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldQuestion,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { LoadingState } from "@/components/ui/states";
import { EngineNotice } from "@/components/face/engine-notice";
import { countFaces, enrollFrames, useFaceStatus } from "@/components/face/face-engine";
import { CAMERA_COPY, useFaceCamera, type CameraStatus } from "@/components/face/use-face-camera";
import type { EnrollmentOutcome } from "@/lib/face-types";

const TARGET_SAMPLES = 6;
const MIN_SAMPLES = 3;
/** Frames are resized to this longest edge before analysis and before upload. */
const CAPTURE_WIDTH = 480;

/** Quality here means "is this frame usable as a template", never "is this a live person". */
type SampleQuality = { luminance: number; contrast: number; width: number; height: number };

type Sample = {
  /** Held in memory for this review only, and dropped when the page closes. */
  pixels: ImageData;
  /** The same frame as the server receives it: enrollment is built from these, not from the pixels. */
  jpeg: Blob;
  quality: SampleQuality;
};

type Hit = {
  id: string;
  fullName: string;
  employeeCode: string;
  designation: string | null;
  departmentName: string | null;
  photoUrl: string | null;
  status: "active" | "inactive";
};

const STEPS = [
  { label: "Employee", hint: "Who is being registered" },
  { label: "Camera", hint: "Framing, light, main frame" },
  { label: "Capture", hint: `Up to ${TARGET_SAMPLES} samples` },
  { label: "Review", hint: "What would be stored" },
  { label: "Save", hint: "Consent, then write" },
] as const;

export function FaceEnrollment({ preselected }: { preselected: Hit | null }) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [employee, setEmployee] = useState<Hit | null>(preselected);
  const { status: engine, problem: statusProblem } = useFaceStatus();
  const [samples, setSamples] = useState<Sample[]>([]);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState<EnrollmentOutcome | null>(null);
  const [pending, startTransition] = useTransition();

  const { status: camera, attachVideo, start, stopScanning, grabFrame } = useFaceCamera();
  const [capturing, setCapturing] = useState(false);
  const capturingRef = useRef(false);
  const savingRef = useRef(false);

  const engineReady = engine?.state === "ready";

  /** Real measurements from the frame: enough light, enough range, face-sized subject. */
  const analyse = useCallback((frame: ImageData): SampleQuality => {
    const { data } = frame;
    let sum = 0;
    let square = 0;
    const count = data.length / 4;

    for (let index = 0; index < data.length; index += 4) {
      // Rec. 601 luma, which is what a camera's own brightness control is closest to.
      const level = 0.299 * data[index]! + 0.587 * data[index + 1]! + 0.114 * data[index + 2]!;
      sum += level;
      square += level * level;
    }

    const mean = sum / count;
    return {
      luminance: Math.round(mean),
      contrast: Math.round(Math.sqrt(Math.max(0, square / count - mean * mean))),
      width: frame.width,
      height: frame.height,
    };
  }, []);

  /**
   * One frame, checked before it is kept, and reported back so a caller can tell a capture from a
   * refusal without reading the error text.
   *
   * The face count is the server's answer — the same detector that will later decide who is at work
   * — and the lighting figures are measured here, because they describe the picture the
   * administrator is looking at rather than the geometry of a face. The frame itself is held only as
   * a thumbnail and a JPEG until Save; nothing is stored until the consent box has been ticked.
   */
  const captureOne = useCallback(async (): Promise<boolean> => {
    const frame = await grabFrame(CAPTURE_WIDTH);
    if (!frame) {
      setCaptureError("The camera has not produced a frame yet. Wait a moment and try again.");
      return false;
    }

    let faces: number;
    try {
      faces = await countFaces(frame.jpeg);
    } catch (error) {
      setCaptureError(
        error instanceof Error && error.message !== ""
          ? error.message
          : "The portal could not check this frame. Nothing was captured.",
      );
      return false;
    }

    if (faces === 0) {
      setCaptureError("No face was found in this frame. Sit facing the camera, in even light.");
      return false;
    }
    if (faces > 1) {
      setCaptureError("More than one face was in frame. Only the employee being registered should be there.");
      return false;
    }

    const quality = analyse(frame.pixels);
    if (quality.luminance < 40 || quality.luminance > 225) {
      setCaptureError(
        quality.luminance < 40
          ? "This frame is too dark to store as a template. Add light and try again."
          : "This frame is over-lit or back-lit. Try again with the light in front of the face.",
      );
      return false;
    }
    if (quality.contrast < 20) {
      setCaptureError("This frame has almost no contrast — check the lens is clean and uncovered.");
      return false;
    }

    setCaptureError(null);
    setSamples((current) =>
      current.length >= TARGET_SAMPLES ? current : [...current, { ...frame, quality }],
    );
    return true;
  }, [analyse, grabFrame]);

  /**
   * Fills the slots that are still empty, one pass each, spaced so the employee can blink and shift
   * slightly. The list itself decides whether a frame still fits, so a burst can never overrun the
   * target — and a step that already holds the main frame asks only for what is missing.
   */
  const captureBurst = useCallback(async () => {
    if (!engineReady || camera !== "live" || capturingRef.current) return;
    capturingRef.current = true;
    setCapturing(true);
    setCaptureError(null);

    const remaining = Math.max(0, TARGET_SAMPLES - samples.length);
    try {
      for (let index = 0; index < remaining; index += 1) {
        await captureOne();
        await new Promise((resolve) => window.setTimeout(resolve, 900));
      }
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }, [camera, captureOne, engineReady, samples.length]);

  /**
   * Sends the captured frames and lets the server build the template. What comes back is a count and
   * a model stamp, never the numbers themselves: an embedding that travelled through the browser on
   * its way to the database would be a biometric the administrator could have edited.
   */
  const save = () => {
    if (!employee || samples.length < MIN_SAMPLES || !engineReady || savingRef.current) return;

    savingRef.current = true;
    startTransition(async () => {
      try {
        const result = await enrollFrames(
          employee.id,
          samples.map((sample) => sample.jpeg),
        );
        setSaving(result);
        if (result.ok) {
          // The thumbnails live only in this component; leaving drops them with it.
          stopScanning();
          router.push("/dashboard/face-scanner/faces?saved=1");
        }
      } catch {
        setSaving({
          ok: false,
          message: "The portal could not be reached to save this registration. Nothing was stored.",
        });
      } finally {
        savingRef.current = false;
      }
    });
  };

  /**
   * Step 2 now asks for more than a live preview: it wants the main frame, the first usable picture
   * of this person, because the samples taken after it are only worth having once the framing and
   * the light have been proved on screen. Review only needs something to review — the consent box
   * lives on the next step, so gating this one on a tick that cannot yet be made would strand the
   * wizard. The camera is closed on the way to consent: a recording light has no business staying on
   * while somebody ticks a box.
   */
  const canAdvance =
    step === 1
      ? Boolean(employee)
      : step === 2
        ? camera === "live" && samples.length >= 1
        : step === 3 || step === 4
          ? samples.length >= MIN_SAMPLES
          : false;

  const advance = () => {
    if (step === 4) stopScanning();
    setCaptureError(null);
    setStep((value) => Math.min(5, value + 1));
  };

  const goBack = () => {
    setCaptureError(null);
    setStep((value) => Math.max(1, value - 1));
  };

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-wrap items-stretch gap-1.5" aria-label="Enrollment progress">
        {STEPS.map((entry, index) => {
          const number = index + 1;
          const state = number < step ? "done" : number === step ? "current" : "todo";
          return (
            <li
              className={`flex min-w-0 flex-1 flex-col gap-0.5 rounded-[10px] border px-3 py-2 ${
                state === "current"
                  ? "border-cyan/30 bg-cyan-tint"
                  : state === "done"
                    ? "border-positive/25 bg-positive-tint"
                    : "border-line bg-surface"
              }`}
              key={entry.label}
            >
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-soft">
                {state === "done" ? (
                  <CircleCheck className="size-3.5 text-positive" aria-hidden />
                ) : (
                  <span className="numeric">{number}.</span>
                )}
                {entry.label}
              </span>
              <span className="truncate text-xs text-ink-faint">{entry.hint}</span>
            </li>
          );
        })}
      </ol>

      {step === 1 ? (
        <EmployeeStep
          employee={employee}
          onPick={(value) => {
            setEmployee(value);
            setSamples([]);
          }}
        />
      ) : null}

      {employee && step >= 2 ? <SelectedEmployee employee={employee} /> : null}

      {/*
        The preview belongs to the flow, not to a step: mounted outside the step branches, it stays the
        same element from framing through review, so advancing cannot unmount the video the frames are
        read out of. It is removed once the samples are in and the camera is closed with it.
      */}
      {employee && step >= 2 && step <= 4 ? (
        <CameraStage
          attachVideo={attachVideo}
          camera={camera}
          onStop={stopScanning}
          onStart={() => void start()}
        />
      ) : null}

      {step === 2 && employee ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={!engineReady || camera !== "live" || capturing || samples.length >= 1}
              onClick={() => void captureOne()}
            >
              <Camera className="size-4" aria-hidden />
              {samples.length >= 1 ? "Main frame taken" : "Take the main frame"}
            </Button>
            <p className="text-xs leading-relaxed text-ink-soft">
              {samples.length >= 1
                ? "That first picture is the one you are looking at below, and sample 1 of the registration. Continue to take the rest."
                : "The first usable frame is the main picture of this registration: one face, in good light, inside the circle."}
            </p>
          </div>

          {samples.length >= 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => setSamples([])} size="sm" variant="ghost">
                Discard the main frame
              </Button>
              <p className="text-xs text-ink-soft">
                Wrong person, or the light changed? Discard it and take the frame again.
              </p>
            </div>
          ) : null}

          <CaptureNote message={captureError} />

          {!engineReady ? <EngineNotice enabled status={engine} problem={statusProblem} /> : null}

          {samples.length >= 1 ? <SampleStrip samples={samples} /> : null}
        </div>
      ) : null}

      {step === 3 && employee ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={
                !engineReady || camera !== "live" || capturing || samples.length >= TARGET_SAMPLES
              }
              onClick={() => void captureBurst()}
            >
              {engineReady ? (
                capturing ? (
                  <>
                    <LoaderCircle className="size-4 animate-spin" aria-hidden />
                    Capturing…
                  </>
                ) : (
                  <>
                    <RefreshCw className="size-4" aria-hidden />
                    Capture {Math.max(0, TARGET_SAMPLES - samples.length)} more sample
                    {TARGET_SAMPLES - samples.length === 1 ? "" : "s"}
                  </>
                )
              ) : (
                <>
                  <ShieldQuestion className="size-4" aria-hidden />
                  Engine is not ready
                </>
              )}
            </Button>
            {samples.length > 0 ? (
              <Button onClick={() => setSamples([])} size="sm" variant="ghost">
                Discard {samples.length} capture{samples.length === 1 ? "" : "s"}
              </Button>
            ) : null}
            <p className="text-xs text-ink-soft">
              {samples.length} of {TARGET_SAMPLES} usable frames · at least {MIN_SAMPLES} needed
            </p>
          </div>

          <CaptureNote message={captureError} />

          {!engineReady ? <EngineNotice enabled status={engine} problem={statusProblem} /> : null}

          <SampleStrip samples={samples} />
        </div>
      ) : null}

      {step === 4 ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-ink">
            These {samples.length} frames are what the registration would be built from, the first of
            them the main frame taken at the camera step. Review them before saving: on save they are
            sent to this portal&rsquo;s own server, which measures
            each face in them and keeps only the numbers it derives. The pictures are not stored, and
            this page drops them the moment it is left.
          </p>
          <SampleStrip samples={samples} />
          <ul className="flex flex-col gap-1.5 rounded-[8px] bg-canvas px-3.5 py-3 text-xs text-ink-soft">
            {samples.map((sample, index) => (
              <li className="numeric flex flex-wrap gap-x-4" key={index}>
                <span>{index === 0 ? "main frame" : `sample ${index + 1}`}</span>
                <span>{Math.round(sample.jpeg.size / 1024)} KB sent</span>
                <span>brightness {sample.quality.luminance}</span>
                <span>contrast {sample.quality.contrast}</span>
                <span>
                  {sample.quality.width}×{sample.quality.height}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs leading-relaxed text-ink-faint">
            Quality figures are measurements of these frames, not a liveness check. This portal does
            not claim to detect a photograph held up to the camera; see the settings page for what
            protection does exist.
          </p>
        </div>
      ) : null}

      {step === 5 && employee ? (
        <div className="flex flex-col gap-4">
          <label className="flex items-start gap-3 rounded-[12px] border border-line bg-surface p-4 shadow-card">
            <input
              checked={consent}
              className="mt-0.5 size-4 shrink-0 accent-cyan"
              onChange={(event) => setConsent(event.currentTarget.checked)}
              type="checkbox"
            />
            <span className="text-sm leading-relaxed text-ink">
              <span className="font-semibold text-navy">
                {employee.fullName} has been told, in person, what this registers
              </span>{" "}
              — a numeric description of their face, stored encrypted in this portal, used only to
              match them for attendance at this company. They know it can be switched off or deleted
              from the Faces page at any time, that deleting it destroys the template with no undo,
              and that their attendance history is kept either way.
            </span>
          </label>

          <p className="text-xs leading-relaxed text-ink-soft">
            {samples.length} sample{samples.length === 1 ? "" : "s"}. Each is measured on this
            portal&rsquo;s server by <span className="numeric">{engine?.modelId ?? "no engine"}</span>{" "}
            into {engine?.embeddingDimensions ?? 0} numbers, and those numbers are what is sealed and
            stored. Saving replaces any template already on file for this employee.
          </p>

          {saving && !saving.ok ? <CaptureNote message={saving.message} /> : null}

          <Button disabled={!consent || pending || !engineReady} onClick={save}>
            {pending ? (
              <><LoaderCircle className="size-4 animate-spin" aria-hidden />Saving…</>
            ) : (
              <><CircleCheck className="size-4" aria-hidden />Register {employee.fullName}</>
            )}
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-4">
        <Button disabled={step === 1} onClick={goBack} size="sm" variant="ghost">
          <ArrowLeft className="size-4" aria-hidden />
          Back
        </Button>
        <div className="flex items-center gap-2">
          {engineReady ? null : step >= 2 ? (
            <span className="text-xs text-ink-faint">
              Capture needs the recognition engine — see the notice above.
            </span>
          ) : null}
          <Button
            disabled={!canAdvance || step === 5}
            onClick={advance}
            size="sm"
          >
            {step === 4 ? "To consent" : "Continue"}
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}

function EmployeeStep({
  employee,
  onPick,
}: {
  employee: Hit | null;
  onPick: (employee: Hit) => void;
}) {
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searchExpired, setSearchExpired] = useState(false);
  const [searching, setSearching] = useState(false);
  const timer = useRef<number | null>(null);
  const sequence = useRef(0);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const ask = (value: string) => {
    setTerm(value);
    if (timer.current !== null) window.clearTimeout(timer.current);

    const query = value.trim();
    if (query.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const mine = ++sequence.current;
    timer.current = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/employees/search?q=${encodeURIComponent(query)}`);
        // An expired admin session is bounced to /login; say so instead of claiming nobody matches.
        if (response.redirected) {
          if (mine === sequence.current) {
            setHits([]);
            setSearchExpired(true);
          }
          return;
        }
        const body = (await response.json()) as { results?: Hit[] };
        if (mine === sequence.current) {
          setHits(body.results ?? []);
          setSearchExpired(false);
        }
      } catch {
        if (mine === sequence.current) setHits([]);
      } finally {
        if (mine === sequence.current) setSearching(false);
      }
    }, 250);
  };

  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 shadow-card">
      <div className="flex items-center gap-2">
        <Search className="size-4 shrink-0 text-ink-soft" aria-hidden />
        <h2 className="text-[15px] font-semibold text-navy">Choose the employee</h2>
      </div>
      <p className="text-xs leading-relaxed text-ink-soft">
        Only active employees can be registered: an inactive record keeps its template but is not
        matched by the scanner, and cannot be enrolled again.
      </p>

      <label className="sr-only" htmlFor="face-enroll-search">
        Search the roster by name or code
      </label>
      <Input
        autoComplete="off"
        defaultValue={employee ? employee.fullName : ""}
        id="face-enroll-search"
        onChange={(event) => ask(event.currentTarget.value)}
        placeholder="Name or employee code"
        spellCheck={false}
        type="search"
      />

      {searching ? <LoadingState label="Searching the roster…" /> : null}

      {!searching && term.trim().length >= 2 && hits.length === 0 ? (
        <p className="flex items-start gap-2 text-xs text-ink-soft">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-caution" aria-hidden />
          {searchExpired
            ? "Your session has expired. Sign in again to search the roster."
            : `No employee matches “${term.trim()}”.`}
        </p>
      ) : null}

      {employee ? <SelectedEmployee employee={employee} /> : null}

      <ul className="flex flex-col divide-y divide-line-soft">
        {hits
          .filter((hit) => hit.id !== employee?.id)
          .map((hit) => (
            <li key={hit.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <Avatar name={hit.fullName} photoUrl={hit.photoUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-navy">{hit.fullName}</p>
                <p className="numeric truncate text-xs text-ink-soft">
                  {hit.employeeCode}
                  {hit.departmentName ? ` · ${hit.departmentName}` : ""}
                </p>
              </div>
              {hit.status === "inactive" ? (
                <Badge tone="neutral">Inactive</Badge>
              ) : null}
              <Button
                disabled={hit.status === "inactive"}
                onClick={() => onPick(hit)}
                size="sm"
                variant="secondary"
              >
                <UserRound className="size-4" aria-hidden />
                Choose
              </Button>
            </li>
          ))}
      </ul>
    </div>
  );
}

/**
 * The live preview, with its own start and stop control.
 *
 * It is rendered by the wizard rather than by a step, and it is given the ref callback the camera
 * hook exposes, so the element that carries the stream is the same one from the framing check to the
 * last sample. A preview that is remounted mid-flow is how a camera that is plainly running — the
 * indicator is lit, the picture is on screen — ends up reported as one that "has not produced a frame
 * yet": the pixels are read from whichever element is on screen, and an element that was never handed
 * the stream has none.
 */
function CameraStage({
  attachVideo,
  camera,
  onStop,
  onStart,
}: {
  attachVideo: (node: HTMLVideoElement | null) => void;
  camera: CameraStatus;
  onStop: () => void;
  onStart: () => void;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="relative overflow-hidden rounded-[12px] border border-line bg-navy shadow-card">
        <video
          ref={attachVideo}
          playsInline
          muted
          className={`block aspect-[4/3] w-full -scale-x-100 bg-navy object-contain ${
            camera === "live" ? "" : "opacity-0"
          }`}
        />
        {camera !== "live" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            {camera === "starting" ? (
              <Camera className="size-9 animate-pulse text-cyan" aria-hidden />
            ) : (
              <CameraOff className="size-9 text-surface/60" aria-hidden />
            )}
            <p className="text-sm font-semibold text-surface">{CAMERA_COPY[camera].title}</p>
            <p className="max-w-sm text-xs leading-relaxed text-surface/70">
              {CAMERA_COPY[camera].body}
            </p>
          </div>
        ) : (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="block size-[min(52vw,13rem)] rounded-full border-[3px] border-surface/80 shadow-[0_0_0_9999px_rgba(16,23,39,0.45)]" />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {camera === "live" ? (
          <Button onClick={onStop} variant="secondary">
            <CameraOff className="size-4" aria-hidden />
            Stop camera
          </Button>
        ) : (
          <Button disabled={camera === "starting"} onClick={onStart}>
            <Camera className="size-4" aria-hidden />
            Start camera
          </Button>
        )}
        <p className="text-xs leading-relaxed text-ink-soft">
          Shoulders and both eyebrows inside the circle, the face roughly 30–60 cm from the lens,
          light in front of the person rather than behind them.
        </p>
      </div>
    </div>
  );
}

function CaptureNote({ message }: { message: string | null }) {
  if (!message) return null;

  return (
    <p className="flex items-start gap-2 rounded-[8px] border border-negative/25 bg-negative-tint px-3.5 py-2.5 text-sm text-navy">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-negative" aria-hidden />
      {message}
    </p>
  );
}

function SelectedEmployee({ employee }: { employee: Hit }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-canvas px-3.5 py-3">
      <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size="md" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-navy">{employee.fullName}</p>
        <p className="numeric truncate text-xs text-ink-soft">
          {employee.employeeCode}
          {employee.designation ? ` · ${employee.designation}` : ""}
          {employee.departmentName ? ` · ${employee.departmentName}` : ""}
        </p>
      </div>
      <Badge tone={employee.status === "active" ? "cyan" : "neutral"}>
        {employee.status === "active" ? "Active" : "Inactive"}
      </Badge>
    </div>
  );
}

function SampleStrip({ samples }: { samples: Sample[] }) {
  if (samples.length === 0) {
    return (
      <p className="rounded-[12px] border border-dashed border-line bg-canvas/60 px-4 py-6 text-center text-sm text-ink-soft">
        No usable frame yet.
      </p>
    );
  }

  return (
    <ul className="flex flex-wrap gap-2.5">
      {samples.map((sample, index) => (
        <li key={index} className="flex flex-col gap-1">
          <FrameThumb frame={sample.pixels} index={index} />
          <span className="numeric text-center text-[10px] text-ink-faint">
            {sample.quality.luminance}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Painted into a canvas rather than an `<img>`: there is no object URL for these pixels and there
 * should not be one, because a URL is something a browser can cache, share and keep after this page
 * is gone. The JPEG that goes to the enrollment endpoint is the same frame; the thumbnail is only
 * what the administrator reviews before pressing save.
 */
function FrameThumb({ frame, index }: { frame: ImageData; index: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    canvas.getContext("2d")?.putImageData(frame, 0, 0);
  }, [frame]);

  return (
    <canvas
      aria-label={`Captured frame ${index + 1}`}
      className="size-20 rounded-[8px] border border-line bg-navy object-cover -scale-x-100"
      ref={ref}
      role="img"
    />
  );
}
