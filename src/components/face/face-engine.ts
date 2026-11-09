"use client";

import { FACE_MODEL_ASSETS } from "@/lib/face-models";

/**
 * The seam between the camera loop and whatever turns pixels into a face embedding.
 *
 * Today nothing is behind it, and this module's job is to say so precisely rather than pretend:
 * `loadFaceEngine()` reports which model files are absent, and reports the missing inference runtime
 * when the files are present but no engine has been compiled into the build. Neither answer ever
 * produces a match — an unexplained biometric decision is worse than no decision.
 */

export type FaceEngineIdentity = {
  modelId: string;
  modelVersion: string;
  embeddingDim: number;
};

export type FaceEngine = {
  identity: FaceEngineIdentity;
  /** How many faces the detector sees. More than one is a refusal, not a ranking problem. */
  countFaces: (frame: ImageData) => Promise<number>;
  /** One embedding for the single face in the frame, normalized the way the server's matcher expects. */
  embed: (frame: ImageData) => Promise<Float32Array>;
};

export type EngineStatus =
  | { kind: "ready"; engine: FaceEngine }
  | {
      /** The weights are not on this deployment, so nothing can be said about accuracy. */
      kind: "assets-missing";
      missing: { path: string; role: string }[];
    }
  | {
      /** The weights are there; the code that runs them is not. */
      kind: "runtime-missing";
      present: string[];
    }
  | { kind: "probe-failed"; message: string };

/**
 * Probed once per page load and remembered: the files under `public/models/` do not appear mid
 * session, and a HEAD request per frame would be a lot of network for no new information.
 */
let probe: Promise<EngineStatus> | null = null;

export function loadFaceEngine(): Promise<EngineStatus> {
  probe ??= probeModelFiles();
  return probe;
}

async function probeModelFiles(): Promise<EngineStatus> {
  const checked: { path: string; role: string; ok: boolean }[] = [];

  try {
    for (const asset of FACE_MODEL_ASSETS) {
      const response = await fetch(asset.path, { method: "HEAD", cache: "no-store" });
      checked.push({ path: asset.path, role: asset.role, ok: response.ok });
    }
  } catch {
    return {
      kind: "probe-failed",
      message: "The portal could not check for the model files. Reload once the network is stable.",
    };
  }

  const missing = checked.filter((asset) => !asset.ok);
  if (missing.length > 0) {
    return {
      kind: "assets-missing",
      missing: missing.map(({ path, role }) => ({ path, role })),
    };
  }

  /**
   * Every file is present, but no inference runtime is compiled into this build.
   *
   * This is a constant rather than a failed `await import("onnxruntime-web")`, because bundlers
   * resolve the specifier at build time: importing a package that is not in `package.json` breaks
   * `npm run build` instead of reporting a missing dependency. The phase that adds the dependency
   * replaces this return with the engine it constructs.
   */
  return { kind: "runtime-missing", present: checked.map((asset) => asset.path) };
}
