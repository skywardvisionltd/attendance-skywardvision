import "server-only";
import { existsSync } from "node:fs";
import path from "node:path";
import type * as OnnxRuntime from "onnxruntime-node";
import { FACE_MODEL_ASSETS } from "@/lib/face-models";
import type {
  FaceRuntimeReport,
  FaceRuntimeState,
} from "@/lib/face-types";
import { logWarn } from "@/server/log";

/**
 * The inference runtime, on the server, for the two model files the owner placed under
 * `public/models/`.
 *
 * Two rules shape everything below. First, a model is loaded once per process and reused: an ONNX
 * session costs tens of milliseconds to a few seconds to build, so creating one per camera frame
 * would make the scanner unusable and would hide a failing load behind a wall of retries. Second,
 * "ready" is a claim about behaviour, not about files — the sessions are only called ready after
 * each one has actually run an inference and returned finite numbers of the expected shape. A
 * deployment where the weights sit on disk but cannot execute says so, because a scanner that
 * reports itself healthy while matching nothing is worse than one that admits it is broken.
 *
 * What never leaves this file: filesystem paths and thrown messages. `describe()` collapses the
 * state into a sentence an administrator can act on; the raw error travels only to the process log.
 */

/** One model file, as the runtime sees it. */
export type FaceModelFile = {
  kind: "detection" | "embedding";
  role: string;
  /** Relative to the project root, for logs and for `outputFileTracingIncludes`. */
  diskPath: string;
  present: boolean;
};

/** What the sessions accept and return, read back from the loaded models rather than assumed. */
export type FaceModelSignature = {
  inputName: string;
  inputDims: readonly number[];
  outputNames: readonly string[];
  /**
   * Declared output shapes, as far as the graph declares them. Both of these models export dynamic
   * shapes, so this is names plus types rather than sizes; the pipeline checks the shapes the run
   * actually returned instead of trusting this.
   */
  outputDims: Record<string, readonly number[]>;
};

export type FaceSessions = {
  ort: typeof OnnxRuntime;
  detection: OnnxRuntime.InferenceSession;
  embedding: OnnxRuntime.InferenceSession;
  detectionSignature: FaceModelSignature;
  embeddingSignature: FaceModelSignature;
  /** Concrete tensor shape, e.g. [1,3,640,640] — read from the model, never assumed. */
  detectionInputShape: number[];
  embeddingInputShape: number[];
  /** How many numbers one face produces, measured from the model's own output. */
  embeddingDimensions: number;
};

/** Failure kinds the routes map onto the states above. `detail` stays in the process log. */
export class FaceRuntimeError extends Error {
  constructor(
    readonly state: Exclude<FaceRuntimeState, "checking" | "loading" | "ready">,
    readonly detail: string,
  ) {
    super(detail);
    this.name = "FaceRuntimeError";
  }
}

/**
 * Where the weights live. `FACE_MODEL_DIR` exists for a deployment that keeps them outside the
 * source tree; nothing in this repository populates it, and no code here downloads a model.
 */
function modelDirectory(): string {
  const configured = process.env.FACE_MODEL_DIR;
  return configured && configured.trim() !== ""
    ? path.resolve(configured)
    : path.resolve(process.cwd(), "public", "models");
}

function inspectFiles(): FaceModelFile[] {
  const dir = modelDirectory();
  return FACE_MODEL_ASSETS.map((asset) => {
    const diskPath = path.join(dir, path.basename(asset.path));
    return { kind: asset.kind, role: asset.role, diskPath, present: existsSync(diskPath) };
  });
}

/**
 * Single-flight by construction: `starting` is assigned before the first await, so a scanner page
 * and a settings page that ask at the same instant share one load rather than building two sets of
 * sessions and doubling the memory of a serverless function that has a hard cap.
 */
let starting: Promise<FaceSessions> | null = null;
let loaded: FaceSessions | null = null;
let failure: FaceRuntimeError | null = null;
let failureAt = 0;
/** How soon after a failed attempt the next caller may retry the load. The status page keeps
 * reporting the last failure meanwhile, but a model placed on disk afterwards does not need a
 * process restart to become reachable. */
const FAILURE_RETRY_MS = 60_000;
/** Progress observed while `starting` is still in flight, for the status report. */
let phase: Exclude<FaceRuntimeState, "checking" | "package-missing" | "models-missing" | "failed"> =
  "loading";

export function faceSessions(): Promise<FaceSessions> {
  if (loaded) return Promise.resolve(loaded);
  if (failure && Date.now() - failureAt < FAILURE_RETRY_MS) return Promise.reject(failure);
  starting ??= load().then(
    (sessions) => {
      loaded = sessions;
      failure = null;
      return sessions;
    },
    (error: unknown) => {
      failure =
        error instanceof FaceRuntimeError
          ? error
          : new FaceRuntimeError("failed", error instanceof Error ? error.message : String(error));
      failureAt = Date.now();
      logWarn("face.runtime_failed", { state: failure.state, detail: failure.detail });
      // Forget the failed attempt itself so a later call can retry once the window passes; the
      // error stays on `failure` for the status report until then.
      starting = null;
      throw failure;
    },
  );
  return starting;
}

/** Forget the loaded sessions. Used by the QA harness to prove a cold start works. */
export function resetFaceRuntime(): void {
  starting = null;
  loaded = null;
  failure = null;
  failureAt = 0;
  phase = "loading";
}

async function load(): Promise<FaceSessions> {
  const files = inspectFiles();
  const missing = files.filter((file) => !file.present);
  if (missing.length > 0) {
    throw new FaceRuntimeError(
      "models-missing",
      `Absent: ${missing.map((file) => file.diskPath).join(", ")}`,
    );
  }

  let ort: typeof OnnxRuntime;
  try {
    // Imported rather than imported-at-top so a build without the dependency still boots and can
    // say which capability is missing, instead of failing every page of the portal.
    ort = await import("onnxruntime-node");
  } catch (error) {
    throw new FaceRuntimeError(
      "package-missing",
      `onnxruntime-node could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const onDisk = new Map(files.map((file) => [file.kind, file.diskPath]));
  const detection = await createSession(ort, onDisk.get("detection")!, "detection");
  phase = "detection-ready";
  const embedding = await createSession(ort, onDisk.get("embedding")!, "recognition");
  phase = "recognition-ready";

  const detectionSignature = signature(detection);
  const embeddingSignature = signature(embedding);
  const detectionInputShape = inputShape(detectionSignature);
  const embeddingInputShape = inputShape(embeddingSignature);

  const embeddingDimensions = await smokeTest({
    ort,
    detection,
    embedding,
    detectionSignature,
    embeddingSignature,
    detectionInputShape,
    embeddingInputShape,
  });
  phase = "ready";

  return {
    ort,
    detection,
    embedding,
    detectionSignature,
    embeddingSignature,
    detectionInputShape,
    embeddingInputShape,
    embeddingDimensions,
  };
}

async function createSession(
  ort: typeof OnnxRuntime,
  file: string,
  role: string,
): Promise<OnnxRuntime.InferenceSession> {
  try {
    return await ort.InferenceSession.create(file, {
      // The runtime is chatty about ops it cannot fuse in a quantized graph; an administrator
      // reading a portal log wants the portal's lines, not the dependency's.
      logSeverityLevel: 3,
      graphOptimizationLevel: "all",
    });
  } catch (error) {
    throw new FaceRuntimeError(
      "failed",
      `The ${role} model could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function signature(session: OnnxRuntime.InferenceSession): FaceModelSignature {
  const inputName = session.inputNames[0] ?? "";
  const metadata = session.inputMetadata as unknown as Array<{
    name: string;
    isTensor?: boolean;
    type?: string;
    shape?: number[];
  }>;
  const input = metadata.find((entry) => entry.name === inputName);
  const outputDims = Object.fromEntries(
    (session.outputMetadata as unknown as Array<{ name: string; shape?: number[] }>).map((entry) => [
      entry.name,
      entry.shape ?? [],
    ]),
  );

  return {
    inputName,
    inputDims: input?.shape ?? [],
    outputNames: [...session.outputNames],
    outputDims,
  };
}

/**
 * Real inference on a flat mid-grey frame. It contains no face and nothing here claims it does: the
 * test is that each graph executes, returns the tensors it advertises, and produces finite numbers.
 * A file that is truncated, quantized against an op this build lacks, or exported for a different
 * runtime fails here and reports `failed`, instead of opening a scanner that would match nothing.
 */
async function smokeTest(sessions: Omit<FaceSessions, "embeddingDimensions">): Promise<number> {
  const {
    ort,
    detection,
    embedding,
    detectionSignature,
    embeddingSignature,
    detectionInputShape,
    embeddingInputShape,
  } = sessions;

  try {
    const result = await detection.run({
      [detectionSignature.inputName]: new ort.Tensor(
        "float32",
        filled(elementCount(detectionInputShape), 127),
        detectionInputShape,
      ),
    });
    for (const name of detectionSignature.outputNames) {
      const tensor = result[name];
      if (!tensor) throw new Error(`the detection model returned no ${name} output`);
      if (!tensor.data.every(Number.isFinite)) {
        throw new Error(`the detection model produced ${name} values that are not numbers`);
      }
    }
  } catch (error) {
    throw new FaceRuntimeError(
      "failed",
      `The detection model ran but did not behave as advertised: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    const result = await embedding.run({
      [embeddingSignature.inputName]: new ort.Tensor(
        "float32",
        filled(elementCount(embeddingInputShape), 127),
        embeddingInputShape,
      ),
    });
    const tensor = result[embeddingSignature.outputNames[0] ?? ""];
    if (!tensor) throw new Error("the recognition model returned no embedding");
    if (!tensor.data.every(Number.isFinite)) {
      throw new Error("the recognition model produced values that are not numbers");
    }
    if (tensor.data.length < 2) {
      throw new Error(`the recognition model returned ${tensor.data.length} values, not an embedding`);
    }
    return tensor.data.length;
  } catch (error) {
    throw new FaceRuntimeError(
      "failed",
      `The recognition model ran but did not behave as advertised: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function filled(length: number, value: number): Float32Array {
  const data = new Float32Array(length);
  data.fill(value);
  return data;
}

function elementCount(shape: readonly number[]): number {
  return shape.reduce((total, value) => total * (value > 0 ? value : 1), 1);
}

/**
 * The advertised input shape, or a refusal if it carries a symbol the runtime did not resolve. The
 * pipeline needs a concrete size to resize frames into; "dynamic" is not something a scanner can
 * work with, and guessing 640 here would be exactly the kind of assumption this module exists to
 * stop making.
 */
function inputShape(signature: FaceModelSignature): number[] {
  const shape = [...signature.inputDims];
  if (shape.length < 2 || shape.some((value) => !Number.isInteger(value) || value <= 0)) {
    throw new FaceRuntimeError(
      "failed",
      `The model advertises an unresolved input shape (${signature.inputDims.join("×")}); this build needs a fixed one.`,
    );
  }
  return shape;
}

/**
 * The client-visible half of the runtime: a state, a sentence, which files were found, and how wide
 * an embedding is. Never a path, never the dependency's own error text — those go to the process
 * log, because an administrator reading a portal page should not have to interpret a stack trace,
 * and a serverless function's working directory is not information a browser needs.
 *
 * This function never waits for the models. Asking for the state must not turn a page render into a
 * multi-second load, so the first call reports what is known and starts the work in the background;
 * the page then polls, and the states below are what it watches go by.
 */
export function describeFaceRuntime(): FaceRuntimeReport {
  const models = inspectFiles().map(({ role, present }) => ({ role, present }));
  const missing = models.filter((model) => !model.present);

  if (missing.length > 0) {
    // Nothing can load, so there is no point starting the attempt; say which half is absent.
    return { state: "models-missing", message: sentence("models-missing"), models, embeddingDimensions: null };
  }

  if (starting === null && loaded === null && failure === null) {
    faceSessions().catch(() => undefined);
    return { state: "checking", message: sentence("checking"), models, embeddingDimensions: null };
  }

  if (failure) {
    return { state: failure.state, message: sentence(failure.state), models, embeddingDimensions: null };
  }

  if (loaded) {
    return {
      state: "ready",
      message: sentence("ready"),
      models,
      embeddingDimensions: loaded.embeddingDimensions,
    };
  }

  return { state: phase, message: sentence(phase), models, embeddingDimensions: null };
}

function sentence(state: FaceRuntimeState): string {
  switch (state) {
    case "checking":
      return "Checking the recognition runtime…";
    case "package-missing":
      return "The inference package is not installed on this deployment, so nothing can turn a frame into a match.";
    case "models-missing":
      return "The model files are not where this deployment expects them, so recognition is off.";
    case "loading":
      return "Loading the recognition models…";
    case "detection-ready":
      return "The face detection model is loaded; loading the recognition model.";
    case "recognition-ready":
      return "Both models are loaded; running the readiness check.";
    case "ready":
      return "Recognition engine ready.";
    case "failed":
      return "The recognition runtime failed to start. Face attendance is off until it is fixed.";
  }
}
