"use client";

import { useEffect, useState } from "react";
import type {
  EnrollmentOutcome,
  FaceRuntimeState,
  FaceRuntimeStatus,
  RecognitionState,
} from "@/lib/face-types";

/**
 * The browser's half of the recognition module: ask the server what it can do, hand it a frame, and
 * report what came back.
 *
 * There is no engine in this file any more. Inference runs on the server, against the weights the
 * owner placed in `public/models/`, so a page only ever needs to know which state that server is
 * sitting in — and a scanner only ever sends a JPEG of what the camera just saw. Nothing here can
 * produce a match, and nothing here receives an embedding: the numbers that decide a person's
 * identity are computed on the far side of these four requests and never cross back.
 */

const STATUS_POLL_MS = 800;

/** States the runtime cannot leave on its own; every other state is progress towards one of them. */
const SETTLED: readonly FaceRuntimeState[] = ["ready", "failed", "package-missing", "models-missing"];

export type FaceStatus = {
  status: FaceRuntimeStatus | null;
  /** Only when the status itself could not be read — not when the engine is broken. */
  problem: string | null;
};

/**
 * Asks once, then keeps asking until the runtime settles.
 *
 * Loading the two models takes seconds and the status endpoint deliberately does not wait for them,
 * so the answer on the first call is `checking` and the interesting states arrive afterwards. When
 * the answer is a settled one the polling stops: a deployment with no weights will not grow any, and
 * a page that keeps asking about it is a page that never stops making requests.
 */
export function useFaceStatus(): FaceStatus {
  const [status, setStatus] = useState<FaceRuntimeStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const ask = async () => {
      let again = true;
      try {
        const response = await fetch("/api/face/status", { cache: "no-store" });
        if (response.status === 401) {
          if (!cancelled) setProblem("This page is no longer signed in, so the engine status is hidden.");
          return;
        }
        if (!response.ok) throw new Error(`status ${response.status}`);

        const report = (await response.json()) as FaceRuntimeStatus;
        if (cancelled) return;
        setStatus(report);
        setProblem(null);
        again = !SETTLED.includes(report.state);
      } catch {
        if (!cancelled) setProblem("The portal could not reach the recognition status endpoint.");
      } finally {
        if (!cancelled && again) timer = window.setTimeout(ask, STATUS_POLL_MS);
      }
    };

    void ask();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  return { status, problem };
}

/** One frame, matched. The answer is a decision, never a number the browser gets to interpret. */
export async function scanFrame(jpeg: Blob, scannerId: string): Promise<RecognitionState> {
  const response = await fetch(`/api/face/scan?scannerId=${encodeURIComponent(scannerId)}`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: jpeg,
  });

  if (response.status === 401) {
    return {
      kind: "error",
      message: "This page is no longer signed in, so nothing was matched. Sign in again.",
    };
  }
  if (!response.ok) throw new Error(`scan ${response.status}`);

  return (await response.json()) as RecognitionState;
}

/**
 * How many faces the server can see in one frame, while the administrator is still holding the
 * camera on the employee. A count and nothing else: no embedding, no gallery, no identity.
 */
export async function countFaces(jpeg: Blob): Promise<number> {
  const response = await fetch("/api/face/detect", {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: jpeg,
  });

  const body = (await response.json().catch(() => null)) as
    | { faceCount?: number; message?: string }
    | null;

  if (!response.ok) {
    throw new Error(body?.message ?? "The frame could not be checked.");
  }
  return body?.faceCount ?? 0;
}

/**
 * Sends a capture session's frames to be turned into a registration.
 *
 * The frames go, the embeddings do not come back: what the server returns is how many of them were
 * usable and which model stamped them, which is everything the confirmation screen has to say.
 */
export async function enrollFrames(
  employeeId: string,
  frames: readonly Blob[],
): Promise<EnrollmentOutcome> {
  const form = new FormData();
  form.set("employeeId", employeeId);
  form.set("consentConfirmed", "true");
  for (const frame of frames) form.append("frames", frame, "capture.jpg");

  const response = await fetch("/api/face/enroll", { method: "POST", body: form });

  if (response.status === 401) {
    return {
      ok: false,
      message: "This page is no longer signed in, so nothing was registered. Sign in again.",
    };
  }

  const body = (await response.json().catch(() => null)) as EnrollmentOutcome | null;
  if (body && typeof body === "object" && "ok" in body) return body;

  return {
    ok: false,
    message: `The registration was not accepted (HTTP ${response.status}).`,
  };
}
