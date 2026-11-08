"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Flashlight,
  FlashlightOff,
  LogIn,
  LogOut,
  ScanLine,
  Search,
  SwitchCamera,
  TriangleAlert,
} from "lucide-react";
import jsQR from "jsqr";
import { Button } from "@/components/ui/button";
import { ManualSearch } from "@/components/scanner/manual-search";
import { ScanConfirmation, type ScanMode } from "@/components/scanner/scan-confirmation";
import { resolveScanAction, type MarkState, type ScanState } from "@/server/actions/attendance";

/**
 * Every camera situation the administrator can end up in. Each one is explained on screen — the
 * preview is never left as a black rectangle with no reason attached.
 */
type Status =
  | "idle"
  | "requesting"
  | "scanning"
  | "paused"
  | "denied"
  | "no-camera"
  | "busy"
  | "unsupported"
  | "insecure"
  | "ended";

/** `torch` is not in the DOM types, but every phone browser that supports it uses this shape. */
type TorchTrack = MediaStreamTrack & {
  capabilities?: { torch?: boolean };
  applyConstraints: (constraints: { advanced: { torch: boolean }[] }) => Promise<void>;
};

// Decoding a 640px frame is a few milliseconds of work; more pixels never help a QR.
const DECODE_WIDTH = 640;
const DECODE_EVERY_FRAME = 2;

const EXPLAINED = {
  denied: {
    title: "Camera permission was declined",
    body: "This browser blocked the camera for this site. Re-open the prompt from the padlock icon in " +
      "the address bar, allow the camera, then press Start scanner again.",
  },
  "no-camera": {
    title: "No camera was found",
    body: "This device reports no camera the browser can use. Use the manual fallback below, or open " +
      "the scanner on a device that has one.",
  },
  busy: {
    title: "The camera is unavailable",
    body: "Another app or browser tab is holding the camera. Close it and press Start scanner again.",
  },
  unsupported: {
    title: "This browser cannot open a camera",
    body: "Camera capture needs the media capture API. Use the manual fallback below, or open the " +
      "portal in a current Chrome, Edge, Safari or Firefox.",
  },
  insecure: {
    title: "Camera access needs HTTPS",
    body: "Browsers only hand out the camera on a secure origin. This page is served over an insecure " +
      "address, so publish the portal over HTTPS before scanning. Manual marking still works.",
  },
  ended: {
    title: "Camera stopped",
    body: "The preview is off and nothing is being read. Press Start scanner to resume.",
  },
} as const satisfies Record<string, { title: string; body: string }>;

function explanation(status: Status): { title: string; body: string } {
  if (status in EXPLAINED) return EXPLAINED[status as keyof typeof EXPLAINED];
  return status === "requesting"
    ? { title: "Waiting for permission…", body: "" }
    : { title: "Scanner is off", body: "" };
}

export function QrScanner() {
  // The mode is the administrator's decision and stays put: a scan never changes it, and the
  // confirmation dialog only ever offers the action belonging to the selected tab.
  const [mode, setMode] = useState<ScanMode>("check_in");
  const [status, setStatus] = useState<Status>("idle");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [cameras, setCameras] = useState(1);
  const [torch, setTorch] = useState<null | boolean>(null);
  const [scan, setScan] = useState<ScanState>({ kind: "idle" });
  const [payload, setPayload] = useState("");
  const [outcome, setOutcome] = useState<MarkState | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const tickRef = useRef(0);
  const lockedRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorch(null);
  }, []);

  // Unmounting has to release the camera, or the phone keeps the recording indicator lit.
  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  function pump() {
    frameRef.current = requestAnimationFrame(pump);

    const video = videoRef.current;
    if (!video || lockedRef.current || video.readyState < 2) return;
    if (tickRef.current++ % DECODE_EVERY_FRAME !== 0) return;

    const width = Math.min(DECODE_WIDTH, video.videoWidth);
    const height = Math.round((width * video.videoHeight) / video.videoWidth || 0);
    if (width === 0 || height === 0) return;

    const canvas = canvasRef.current ?? document.createElement("canvas");
    canvasRef.current = canvas;
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    context.drawImage(video, 0, 0, width, height);

    const frame = context.getImageData(0, 0, width, height);
    const found = jsQR(frame.data, width, height, { inversionAttempts: "dontInvert" });
    if (!found?.data) return;

    // Stop reading the moment something is recognised: one card should produce one prompt.
    lockedRef.current = true;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;

    setPayload(found.data);
    setOutcome(null);
    setScan({ kind: "idle" });
    setStatus("paused");

    void resolveScanAction(found.data)
      .then(setScan)
      .catch(() =>
        setScan({
          kind: "rejected",
          message: "The portal could not be reached to check that code. Check the connection and rescan.",
        }),
      );
  }

  async function startCamera(nextFacing: "environment" | "user") {
    setScan({ kind: "idle" });
    setOutcome(null);
    setPayload("");

    if (!window.isSecureContext) {
      setStatus("insecure");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return;
    }

    setStatus("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: nextFacing },
          height: { ideal: 720 },
          width: { ideal: 1280 },
        },
      });

      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }

      const track = stream.getVideoTracks()[0] as TorchTrack | undefined;
      setTorch(track?.capabilities?.torch ? false : null);

      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => null);
      setCameras(devices?.filter((device) => device.kind === "videoinput").length ?? 1);

      setStatus("scanning");
      lockedRef.current = false;
      tickRef.current = 0;
      if (frameRef.current === null) frameRef.current = requestAnimationFrame(pump);
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setStatus(classify(error));
    }
  }

  const stopScanning = () => {
    stopCamera();
    lockedRef.current = false;
    setScan({ kind: "idle" });
    setStatus("ended");
  };

  /** Back to reading codes: reuse the live stream when there is one, otherwise restart it. */
  const rescan = () => {
    setScan({ kind: "idle" });
    setOutcome(null);
    setPayload("");
    lockedRef.current = false;
    tickRef.current = 0;

    if (streamRef.current) {
      setStatus("scanning");
      if (frameRef.current === null) frameRef.current = requestAnimationFrame(pump);
      return;
    }

    void startCamera(facing);
  };

  const flip = () => {
    const next = facing === "environment" ? "user" : "environment";
    setFacing(next);
    stopCamera();
    void startCamera(next);
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0] as TorchTrack | undefined;
    if (!track) return;
    const next = !torch;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorch(next);
    } catch {
      // The device claimed the capability but refused it; drop the button rather than lie.
      setTorch(null);
    }
  };

  const identified = scan.kind === "valid" ? scan : null;
  const info = explanation(status);
  const previewLive = status === "scanning" || status === "paused";
  const confirming = Boolean(identified && !outcome);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-[14px] border border-line bg-surface p-1.5 shadow-card">
        <div aria-label="Attendance action" className="grid grid-cols-2 gap-1.5" role="tablist">
          {(["check_in", "check_out"] as const).map((value) => {
            const active = mode === value;
            return (
              <button
                aria-selected={active}
                className={`flex flex-col items-center justify-center gap-1 rounded-[10px] px-3 py-2.5 transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  active
                    ? "bg-navy text-surface shadow-sm"
                    : "text-ink-soft hover:bg-canvas hover:text-navy"
                }`}
                disabled={confirming}
                key={value}
                onClick={() => setMode(value)}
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
        <p className="px-2 pb-0.5 pt-2 text-xs leading-relaxed text-ink-soft">
          The selected tab decides what a scan records. It never switches on its own, and nothing is
          written until you approve the confirmation.
        </p>
      </div>

      <div className="relative overflow-hidden rounded-[12px] border border-line bg-navy shadow-card">
        {/* A live camera feed has no captions; every state it can be in is spelled out below it. */}
        <video
          ref={videoRef}
          playsInline
          muted
          className={`block aspect-[3/4] w-full bg-navy object-cover sm:aspect-[4/3] ${
            previewLive ? "" : "opacity-0"
          }`}
        />

        {status === "scanning" ? (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="block size-[min(62vw,17rem)] rounded-[18px] border-[3px] border-surface/85 shadow-[0_0_0_9999px_rgba(16,23,39,0.55)]" />
          </div>
        ) : null}

        {!previewLive ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            {status === "requesting" ? (
              <ScanLine className="size-9 animate-pulse text-cyan" aria-hidden />
            ) : (
              <CameraOff className="size-9 text-surface/60" aria-hidden />
            )}
            <p className="text-sm font-semibold text-surface">{info.title}</p>
            <p className="max-w-sm text-xs leading-relaxed text-surface/70">
              {status === "idle"
                ? "Start the scanner when the employee has their QR card ready. The camera only runs " +
                  "while you choose it to."
                : status === "requesting"
                  ? "Accept the browser prompt to start the preview. Nothing is read until the camera " +
                    "is running."
                  : info.body}
            </p>
          </div>
        ) : null}
      </div>

      <p aria-live="polite" className="sr-only">
        {status === "scanning"
          ? "Camera running. Point it at a Skyward QR card."
          : status === "paused"
            ? "A code was read and the loop is locked while you review it."
            : info.title}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {previewLive ? (
          <>
            <Button onClick={stopScanning} variant="secondary">
              <CameraOff className="size-4" aria-hidden />
              Stop scanner
            </Button>
            {cameras > 1 ? (
              <Button onClick={flip} variant="ghost">
                <SwitchCamera className="size-4" aria-hidden />
                Flip camera
              </Button>
            ) : null}
            {torch !== null ? (
              <Button onClick={() => void toggleTorch()} variant="ghost">
                {torch ? (
                  <FlashlightOff className="size-4" aria-hidden />
                ) : (
                  <Flashlight className="size-4" aria-hidden />
                )}
                {torch ? "Flashlight off" : "Flashlight on"}
              </Button>
            ) : null}
          </>
        ) : (
          <Button disabled={status === "requesting"} onClick={() => void startCamera(facing)}>
            <Camera className="size-4" aria-hidden />
            {status === "requesting"
              ? "Starting…"
              : status === "ended"
                ? "Start scanner again"
                : "Start scanner"}
          </Button>
        )}

        <span className="text-xs leading-relaxed text-ink-faint">
          The rear camera is preferred on phones. Frames are decoded on this device; only the printed
          token is sent to the server.
        </span>
      </div>

      {status === "paused" && scan.kind === "rejected" ? (
        <div className="flex items-start gap-3 rounded-[12px] border border-negative/25 bg-negative-tint px-4 py-3">
          <TriangleAlert className="mt-0.5 size-5 shrink-0 text-negative" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-navy">Code not accepted</p>
            <p className="mt-0.5 text-sm text-ink">{scan.message}</p>
          </div>
          <Button onClick={rescan} size="sm" variant="secondary">
            Rescan
          </Button>
        </div>
      ) : null}

      {status === "paused" && identified && !outcome ? (
        <ScanConfirmation
          mode={mode}
          onCancel={rescan}
          onRecorded={setOutcome}
          payload={payload}
          scan={identified}
        />
      ) : null}

      {outcome ? (
        <ResultPanel
          mode={mode}
          outcome={outcome}
          onContinue={rescan}
          onReview={() => setOutcome(null)}
        />
      ) : null}

      <div className="flex flex-col gap-3">
        <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
          <Search className="mt-0.5 size-4 shrink-0" aria-hidden />
          A credential identifies the employee record behind the card, not the person holding the
          phone — that is why every mark needs the administrator&rsquo;s confirmation. If the camera
          is unusable, search the roster below; the manual fallback records the action selected
          above.
        </p>
        <ManualSearch mode={mode} />
      </div>
    </div>
  );
}

/** After a mark: who, what and exactly when, plus the way back to the preview. */
function ResultPanel({
  mode,
  outcome,
  onContinue,
  onReview,
}: {
  mode: ScanMode;
  outcome: MarkState;
  onContinue: () => void;
  onReview: () => void;
}) {
  if (!outcome.ok) {
    return (
      <div className="flex flex-col gap-3 rounded-[12px] border border-negative/25 bg-negative-tint p-4">
        <p className="flex items-start gap-2 text-sm font-semibold text-navy">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-negative" aria-hidden />
          {outcome.message ?? "Attendance was not recorded."}
        </p>
        <div className="flex gap-2">
          <Button onClick={onContinue} size="sm" variant="primary">
            Rescan
          </Button>
          <Button onClick={onReview} size="sm" variant="ghost">
            Back to the employee
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-live="polite"
      className="flex flex-col gap-3 rounded-[12px] border border-positive/25 bg-positive-tint p-4"
    >
      <div className="flex items-start gap-3">
        <ScanLine className="mt-0.5 size-5 shrink-0 text-positive" aria-hidden />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-positive">
            {(outcome.action ?? mode) === "check_in" ? "Check-in recorded" : "Check-out recorded"}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-navy">
            {outcome.employeeName
              ? `${outcome.employeeName}${
                  outcome.employeeCode ? ` · ${outcome.employeeCode}` : ""
                }`
              : "Attendance recorded"}
          </p>
          <p className="numeric mt-1 text-sm text-ink">{outcome.detail ?? outcome.message}</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-soft">
            Written to Neon with the server timestamp, the company work date and this administrator
            account. The {(outcome.action ?? mode) === "check_in" ? "check-in" : "check-out"} tab
            stays selected for the next employee.
          </p>
        </div>
      </div>
      <Button className="self-start" onClick={onContinue} size="sm" variant="primary">
        <Camera className="size-4" aria-hidden />
        Scan next employee
      </Button>
    </div>
  );
}

function classify(error: unknown): Status {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no-camera";
  return "busy";
}
