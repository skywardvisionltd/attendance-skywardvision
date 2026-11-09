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
    body: "Start the camera when the employee is ready. Nothing is read until it is running, and a " +
      "camera frame never leaves this device: only the numeric embedding built from it is sent.",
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
 * One camera, one stream, released on unmount.
 *
 * Frames are read from the video element into a canvas the size the engine expects; the video
 * itself is never uploaded and never written to a log. The stream is held in a ref rather than
 * state so that re-renders cannot orphan a track and leave the recording indicator lit.
 */
export function useFaceCamera() {
  const [status, setStatus] = useState<CameraStatus>("idle");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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
   * The current frame, downscaled to `size` on its longest edge — the only resizing the pipeline
   * does here, so a 4K webcam and a phone produce the same input for the engine and the same
   * upload size for enrollment.
   */
  const grabFrame = useCallback((size: number): ImageData | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return null;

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

    return context.getImageData(0, 0, width, height);
  }, []);

  return { status, videoRef, start, stop, stopScanning, grabFrame };
}

function classify(error: unknown): CameraStatus {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no-camera";
  return "busy";
}
