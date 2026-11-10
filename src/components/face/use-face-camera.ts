"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Every camera situation the administrator can end up in with a front-facing camera. Each one is
 * explained on screen by the caller — a preview is never left as a black rectangle with no reason
 * attached, and none of these states is presented as "no face detected", which means something
 * else entirely.
 */
export type CameraStatus =
  | "idle"
  | "starting"
  | "live"
  | "denied"
  | "no-camera"
  | "busy"
  | "unsupported"
  | "insecure"
  | "ended";

export const CAMERA_COPY: Record<CameraStatus, { title: string; body: string }> = {
  idle: {
    title: "Camera is off",
    body: "Start the camera when the employee is ready. Nothing is read until it is running. Once it " +
      "is, each frame the scanner checks goes to this portal's own server, is measured there and is " +
      "not kept — no frame and no template is ever sent to an outside service.",
  },
  starting: {
    title: "Waiting for permission…",
    body: "Accept the browser prompt to open the preview.",
  },
  live: { title: "", body: "" },
  denied: {
    title: "Camera permission was declined",
    body: "This browser blocked the camera for this site. Re-open the prompt from the padlock icon " +
      "in the address bar, allow the camera, then start it again.",
  },
  "no-camera": {
    title: "No camera was found",
    body: "This device reports no camera the browser can use. Face attendance needs a working " +
      "front-facing camera on the machine running the scanner.",
  },
  busy: {
    title: "The camera is unavailable",
    body: "Another app or browser tab is holding the camera. Close it and start the camera again.",
  },
  unsupported: {
    title: "This browser cannot open a camera",
    body: "Camera capture needs the media capture API. Open the scanner in a current Chrome, Edge, " +
      "Safari or Firefox.",
  },
  insecure: {
    title: "Camera access needs HTTPS",
    body: "Browsers only hand out the camera on a secure origin. This page is served over an " +
      "insecure address, so publish the portal over HTTPS before using face attendance.",
  },
  ended: {
    title: "Camera stopped",
    body: "The preview is off and nothing is being read. Start the camera to resume.",
  },
} as const;

/**
 * One frame, twice: the pixels a page draws and measures locally, and the compressed copy the
 * recognition server decodes. They are the same frame, so a thumbnail cannot disagree with a match.
 */
export type GrabbedFrame = { pixels: ImageData; jpeg: Blob };

/**
 * One camera, one stream, released on unmount.
 *
 * A frame is drawn once into a canvas at the size the settings ask for and read out of it twice: as
 * pixels, for the thumbnail and the brightness figures a browser can measure itself, and as a JPEG,
 * which is what the recognition server decodes. The video element is never uploaded, no frame is
 * ever written to a log, and the stream is held in a ref rather than state so that re-renders cannot
 * orphan a track and leave the recording indicator lit.
 */
export function useFaceCamera() {
  const [status, setStatus] = useState<CameraStatus>("idle");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  /**
   * The preview is handed to React as a ref callback, not a ref object, because a wizard can move it
   * between steps. A step that stops rendering the preview unmounts that element and the stream keeps
   * running; the element mounted when the administrator comes back has nothing attached to it, so
   * every frame grab returns null and the page reports a camera that is on but has "not produced a
   * frame yet". Attaching on mount means any element that reaches the DOM inherits the live stream.
   */
  const attachVideo = useCallback((node: HTMLVideoElement | null) => {
    videoRef.current = node;
    if (!node) return;
    const stream = streamRef.current;
    if (!stream || node.srcObject === stream) return;
    node.srcObject = stream;
    void node.play().catch(() => undefined);
  }, []);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => stop, [stop]);

  const start = useCallback(async () => {
    if (!window.isSecureContext) {
      setStatus("insecure");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return;
    }

    setStatus("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "user" },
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
      setStatus("live");
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setStatus(classify(error));
    }
  }, []);

  const stopScanning = useCallback(() => {
    stop();
    setStatus("ended");
  }, [stop]);

  /**
   * The current frame, downscaled to `size` on its longest edge — the only resizing done here, so a
   * 4K webcam and a phone produce the same pixels for the browser and the same upload for the
   * server.
   *
   * JPEG rather than raw pixels: a 480×360 frame is 1.4 MB of RGBA and around 40 KB compressed, and
   * an enrollment is six of them in one request. The compression is the reason `jpeg-js` sits on the
   * server: it decodes exactly what `canvas.toBlob` produced here.
   */
  const grabFrame = useCallback(async (size: number): Promise<GrabbedFrame | null> => {
    // A stream that has just started, or a preview that has just been mounted, has not painted yet.
    // Asking it for pixels in that instant is the difference between a capture and a page that says
    // the camera "has not produced a frame yet" while its recording light is on — so wait a beat for
    // the first one, then say so honestly if there is genuinely still nothing.
    const video = await firstPaintedFrame(videoRef.current);
    if (!video) return null;

    const scale = Math.min(1, size / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = canvasRef.current ?? document.createElement("canvas");
    canvasRef.current = canvas;
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;

    // Mirrored the way the preview looks, so what the administrator sees is what is scored.
    context.save();
    context.translate(width, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0, width, height);
    context.restore();

    const pixels = context.getImageData(0, 0, width, height);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));

    return jpeg ? { pixels, jpeg } : null;
  }, []);

  return { status, attachVideo, start, stop, stopScanning, grabFrame };
}

/** The same element, once it has actually decoded a frame; null if it never does. */
async function firstPaintedFrame(video: HTMLVideoElement | null): Promise<HTMLVideoElement | null> {
  if (!video) return null;

  const painted = (node: HTMLVideoElement) => node.readyState >= 2 && node.videoWidth > 0;
  if (painted(video)) return video;

  // A frame and a half at any webcam rate: a stream that has not painted in this window is not going
  // to paint for this click, and the caller should report that rather than hang.
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (painted(video)) return video;
  }

  return null;
}

function classify(error: unknown): CameraStatus {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no-camera";
  return "busy";
}
