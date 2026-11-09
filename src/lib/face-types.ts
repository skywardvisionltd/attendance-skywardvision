/**
 * The shapes that cross the line between the recognition server and the scanner's browser.
 *
 * They live here rather than beside the code that produces them because a client may not import a
 * `server-only` module, and the scanner needs to know what it is being handed. Nothing in this file
 * carries a biometric value: a status, a decision, and the fields a name card shows.
 */

export type FaceRuntimeState =
  | "checking"
  | "package-missing"
  | "models-missing"
  | "loading"
  | "detection-ready"
  | "recognition-ready"
  | "ready"
  | "failed";

/** One model file, named by what it does. Never a path. */
export type FaceModelView = { role: string; present: boolean };

export type FaceRuntimeReport = {
  state: FaceRuntimeState;
  /** Safe to render as-is: no dependency wording, no stack, no filesystem. */
  message: string;
  models: FaceModelView[];
  /** Measured from the recognition model once it has run; null until then. */
  embeddingDimensions: number | null;
};

/** What `GET /api/face/status` answers: the runtime plus the switch that turns the feature on. */
export type FaceRuntimeStatus = FaceRuntimeReport & {
  recognitionEnabled: boolean;
  modelId: string;
  modelVersion: string;
};

export type RecognizedEmployee = {
  id: string;
  fullName: string;
  employeeCode: string;
  designation: string | null;
  photoUrl: string | null;
  departmentName: string | null;
  status: "active" | "inactive";
};

/**
 * What one scanned frame produced. `matched` is the only kind that carries an identity, and it
 * carries it as a sealed ticket plus database-read details — never as an employee id the browser
 * can choose or edit.
 */
export type RecognitionState =
  | { kind: "off"; message: string }
  | { kind: "empty" }
  | { kind: "no_face"; message: string }
  | { kind: "multiple_faces"; message: string }
  | {
      kind: "matched";
      ticket: string;
      employee: RecognizedEmployee;
      confidence: number;
      currentState: string;
      canCheckIn: boolean;
      canCheckOut: boolean;
      completed: boolean;
    }
  | { kind: "unknown"; message: string; confidence: number }
  | { kind: "ambiguous"; message: string; confidence: number }
  | { kind: "low_confidence"; message: string; confidence: number }
  | { kind: "throttled"; message: string }
  | { kind: "error"; message: string };

/** What one enrollment batch produced: how many frames became templates, and from what. */
export type EnrollmentOutcome =
  | {
      ok: true;
      profileId: string;
      sampleCount: number;
      embeddingDimensions: number;
      modelId: string;
      modelVersion: string;
    }
  | { ok: false; message: string };
