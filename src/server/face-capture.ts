import "server-only";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { employees, faceRecognitionLogs } from "@/db/schema";
import { FACE_ENGINE_IDENTITY } from "@/lib/face-models";
import type { EnrollmentOutcome, RecognizedEmployee, RecognitionState } from "@/lib/face-types";
import { sealMatchTicket } from "@/lib/face-ticket";
import { companyDayOf, formatInstant } from "@/lib/time";
import { bestSimilarity, decideMatch, type ScoredCandidate } from "@/server/face-match";
import { decodeFrame, FrameError, type RgbaFrame } from "@/server/face-frame";
import { getFacePipeline, type DetectedFace } from "@/server/face-pipeline";
import { describeFaceRuntime, FaceRuntimeError } from "@/server/face-runtime";
import { loadMatchableTemplates } from "@/server/face-templates";
import { finishFaceEnrollment, startFaceEnrollment } from "@/server/faces";
import { logWarn } from "@/server/log";
import { getSessionByDay } from "@/server/queries/attendance";
import { getSettings } from "@/server/queries/settings";

/**
 * Frames in, decision out — the half of the module that a camera actually talks to.
 *
 * The rule this file exists to enforce is that inference happens here and nowhere else. A browser
 * sends pixels and receives a conclusion; it never sends an embedding, because an embedding the
 * server did not compute is an assertion about a person that the server has no way to check. The
 * same rule runs the other way on enrollment: the template is built from these bytes, so what lands
 * in `employee_face_profiles` is something this process produced from a frame it just looked at.
 *
 * Nothing here stores or logs a frame. Pixels are decoded, passed to the two models, and dropped.
 */

/** A frame is refused before it is decoded if it is bigger than this; see `MAX_FRAME_BYTES`. */
const MAX_ENROLLMENT_FRAMES = 12;
/** Below this, a registration is one bad lighting accident away from failing every scan. */
const MIN_ENROLLMENT_FRAMES = 3;

/**
 * A recognition attempt reads every enrolled template, so it gets a ceiling of its own. The window
 * is per server instance — a deployment that scales out keeps one count per instance — which makes
 * this a brake on a runaway scanner tab rather than a firewall. What stops an unauthorized gallery
 * read is the session check in the route that calls this.
 *
 * The number is set against the client, not against an attacker: the fastest interval the Settings
 * form allows is 500 ms (`faceFrameIntervalMs` in `src/server/validation.ts`), which is exactly 120
 * frames a minute, so one desk scanning continuously is never refused and a stuck tab saturating the
 * machine is. A refused frame is answered as `throttled`, and the scanner shows it as its own state
 * rather than retrying into a wall.
 */
// Exported so the HTTP harness can name the ceiling it measured against instead of repeating it.
export const RECOGNITIONS_PER_MINUTE = 120;
const attemptLog = new Map<string, number[]>();

function rateLimited(adminId: string): boolean {
  const now = Date.now();
  const recent = (attemptLog.get(adminId) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= RECOGNITIONS_PER_MINUTE) {
    attemptLog.set(adminId, recent);
    return true;
  }
  recent.push(now);
  attemptLog.set(adminId, recent);
  return false;
}

/**
 * Runs one frame through both models and matches it. Every branch answers something the scanner can
 * show, and none of them writes attendance: a match ends as a sealed ticket, and the approval that
 * turns it into a check-in is a separate call the administrator makes.
 */
export async function recognizeFrame(input: {
  body: Uint8Array;
  adminId: string;
  scannerId: string | null;
}): Promise<RecognitionState> {
  const settings = await getSettings();
  if (!settings.faceRecognitionEnabled) {
    return {
      kind: "off",
      message: "Face recognition is switched off in company settings.",
    };
  }

  if (rateLimited(input.adminId)) {
    return { kind: "throttled", message: "The scanner is asking too often. Wait a moment." };
  }

  let frame: RgbaFrame;
  try {
    frame = decodeFrame(input.body);
  } catch (error) {
    if (error instanceof FrameError) return { kind: "error", message: error.message };
    throw error;
  }

  let pipeline: Awaited<ReturnType<typeof getFacePipeline>>;
  let faces: DetectedFace[];
  let embedding: Float32Array;
  try {
    pipeline = await getFacePipeline();
    faces = await pipeline.detect(frame);

    if (faces.length === 0) return { kind: "no_face", message: "No face is clearly in frame yet." };
    if (faces.length > 1) {
      await recordAttempt({ result: "multiple_faces", scannerId: input.scannerId });
      return {
        kind: "multiple_faces",
        message: "Only one person should be in frame. Ask the others to step back.",
      };
    }

    embedding = await pipeline.embed(frame, faces[0]!);
  } catch (error) {
    if (error instanceof FaceRuntimeError) {
      return { kind: "error", message: describeFaceRuntime().message };
    }
    throw error;
  }

  const templates = await loadMatchableTemplates(pipeline.embeddingDimensions);
  if (templates.length === 0) return { kind: "empty" };

  const scored: ScoredCandidate[] = templates.map((template) => ({
    employeeId: template.employeeId,
    profileId: template.profileId,
    similarity: bestSimilarity(template.samples, embedding),
  }));

  const decision = decideMatch(scored, {
    threshold: settings.faceMatchThreshold,
    ambiguityMargin: settings.faceAmbiguityMargin,
  });

  if (decision.kind !== "matched") {
    await recordAttempt({
      result: decision.kind,
      confidence: decision.confidence,
      margin: "margin" in decision ? decision.margin : null,
      scannerId: input.scannerId,
    });

    if (decision.kind === "ambiguous") {
      return {
        kind: "ambiguous",
        message: "Two employees are equally close to this face. Nothing was chosen.",
        confidence: decision.confidence,
      };
    }
    return {
      kind: decision.kind,
      message:
        decision.kind === "low_confidence"
          ? "The closest registration is near the threshold but not over it."
          : "Employee not recognized.",
      confidence: decision.confidence,
    };
  }

  // The match is only a conclusion about a template. The person behind it is read back here, so an
  // inactive or deleted employee cannot be recognized even from a template that is still on file.
  const [row] = await getDb()
    .select({
      id: employees.id,
      fullName: employees.fullName,
      employeeCode: employees.employeeCode,
      designation: employees.designation,
      photoUrl: employees.photoUrl,
      departmentName: sql<string | null>`(SELECT d.name FROM departments d WHERE d.id = ${employees.departmentId})`,
      status: employees.status,
    })
    .from(employees)
    .where(eq(employees.id, decision.employeeId))
    .limit(1);

  if (!row || row.status !== "active") {
    await recordAttempt({ result: "unknown", scannerId: input.scannerId });
    logWarn("face.match_on_ineligible_employee", { employeeId: decision.employeeId });
    return { kind: "unknown", message: "Employee not recognized.", confidence: decision.confidence };
  }

  const employee: RecognizedEmployee = {
    id: row.id,
    fullName: row.fullName,
    employeeCode: row.employeeCode,
    designation: row.designation,
    photoUrl: row.photoUrl,
    departmentName: row.departmentName,
    status: row.status,
  };

  const now = new Date();
  const workDate = companyDayOf(settings.timezone, now);
  const day = await getSessionByDay(settings, employee.id, workDate, now);
  const session = day?.status === "open" ? day : null;

  await recordAttempt({
    result: "matched",
    employeeId: employee.id,
    confidence: decision.confidence,
    margin: decision.margin,
    scannerId: input.scannerId,
  });

  const ticket = sealMatchTicket({
    employeeId: employee.id,
    profileId: decision.profileId,
    confidence: decision.confidence,
  });

  if (day?.status === "complete") {
    return {
      kind: "matched",
      ticket,
      employee,
      confidence: decision.confidence,
      currentState: `Attendance completed today · in ${formatInstant(day.checkInAt, settings.timezone)}`,
      canCheckIn: false,
      canCheckOut: false,
      completed: true,
    };
  }

  return {
    kind: "matched",
    ticket,
    employee,
    confidence: decision.confidence,
    currentState: session
      ? `Checked in at ${formatInstant(session.checkInAt, settings.timezone)} · still present`
      : "Not checked in yet today",
    canCheckIn: !session,
    canCheckOut: Boolean(session),
    completed: false,
  };
}

/**
 * How many faces one frame contains, and nothing else.
 *
 * The enrollment wizard asks this between captures so it can say "two people are in frame" while
 * there is still time to ask one of them to move. It deliberately does not embed, does not match and
 * does not read the gallery: a preview is a count.
 */
export async function countFacesInFrame(body: Uint8Array): Promise<
  { faceCount: number; message: string | null } | { error: string }
> {
  let frame: RgbaFrame;
  try {
    frame = decodeFrame(body);
  } catch (error) {
    if (error instanceof FrameError) return { error: error.message };
    throw error;
  }

  try {
    const pipeline = await getFacePipeline();
    const faces = await pipeline.detect(frame);
    return { faceCount: faces.length, message: null };
  } catch (error) {
    if (error instanceof FaceRuntimeError) return { error: describeFaceRuntime().message };
    throw error;
  }
}

/**
 * Builds a registration out of captured frames: exactly one face per usable frame, aligned and
 * embedded here, then handed to the sealing and storage layer that has always owned the write.
 *
 * A frame that shows nobody, or shows two people, is dropped and counted rather than retried — the
 * administrator is watching the camera and will hear about it at the end, with numbers. What is
 * refused outright is a batch too thin to register from, because a one-frame template makes every
 * later scan depend on that one lighting accident.
 */
export async function enrollFromFrames(input: {
  employeeId: string;
  adminId: string;
  frames: Uint8Array[];
}): Promise<EnrollmentOutcome> {
  if (input.frames.length === 0) {
    return { ok: false, message: "No captured frames arrived with this registration." };
  }
  if (input.frames.length > MAX_ENROLLMENT_FRAMES) {
    return { ok: false, message: `A registration takes at most ${MAX_ENROLLMENT_FRAMES} frames.` };
  }

  let pipeline: Awaited<ReturnType<typeof getFacePipeline>>;
  try {
    pipeline = await getFacePipeline();
  } catch (error) {
    if (error instanceof FaceRuntimeError) return { ok: false, message: describeFaceRuntime().message };
    throw error;
  }

  const embeddings: number[][] = [];
  const samples: Record<string, unknown>[] = [];
  let noFace = 0;
  let multipleFaces = 0;
  let unreadable = 0;

  for (const body of input.frames) {
    let frame: RgbaFrame;
    try {
      frame = decodeFrame(body);
    } catch (error) {
      if (error instanceof FrameError) {
        unreadable += 1;
        continue;
      }
      throw error;
    }

    const faces = await pipeline.detect(frame);
    if (faces.length === 0) {
      noFace += 1;
      continue;
    }
    if (faces.length > 1) {
      multipleFaces += 1;
      continue;
    }

    const embedding = await pipeline.embed(frame, faces[0]!);
    const face = faces[0]!;
    embeddings.push(Array.from(embedding));
    samples.push({
      width: frame.width,
      height: frame.height,
      score: Number(face.score.toFixed(4)),
      box: {
        x: Math.round(face.box.x),
        y: Math.round(face.box.y),
        width: Math.round(face.box.width),
        height: Math.round(face.box.height),
      },
    });
  }

  if (embeddings.length < MIN_ENROLLMENT_FRAMES) {
    const reasons = [
      noFace > 0 ? `${noFace} showed no face` : null,
      multipleFaces > 0 ? `${multipleFaces} showed more than one person` : null,
      unreadable > 0 ? `${unreadable} arrived damaged` : null,
    ].filter((entry): entry is string => entry !== null);

    return {
      ok: false,
      message: `Only ${embeddings.length} of ${input.frames.length} frames were usable${
        reasons.length > 0 ? `: ${reasons.join(", ")}` : ""
      }. At least ${MIN_ENROLLMENT_FRAMES} are needed.`,
    };
  }

  const started = await startFaceEnrollment({
    employeeId: input.employeeId,
    adminId: input.adminId,
    model: {
      modelId: FACE_ENGINE_IDENTITY.modelId,
      modelVersion: FACE_ENGINE_IDENTITY.modelVersion,
      embeddingDim: pipeline.embeddingDimensions,
    },
    consentConfirmedAt: new Date(),
  });
  if (!started.ok) return { ok: false, message: enrollmentRefusalMessage(started.reason) };

  const finished = await finishFaceEnrollment({
    profileId: started.profileId,
    embeddings,
    quality: {
      capturedFrames: input.frames.length,
      usedFrames: embeddings.length,
      droppedFrames: { noFace, multipleFaces, unreadable },
      samples,
      enrolledFrom: "dashboard",
    },
  });
  if (!finished.ok) return { ok: false, message: enrollmentRefusalMessage(finished.reason) };

  return {
    ok: true,
    profileId: started.profileId,
    sampleCount: finished.sampleCount,
    embeddingDimensions: pipeline.embeddingDimensions,
    modelId: FACE_ENGINE_IDENTITY.modelId,
    modelVersion: FACE_ENGINE_IDENTITY.modelVersion,
  };
}

async function recordAttempt(input: {
  result:
    | "matched"
    | "unknown"
    | "ambiguous"
    | "low_confidence"
    | "multiple_faces"
    | "quality_rejected";
  employeeId?: string | null;
  confidence?: number | null;
  margin?: number | null;
  scannerId?: string | null;
}): Promise<void> {
  await getDb()
    .insert(faceRecognitionLogs)
    .values({
      result: input.result,
      employeeId: input.employeeId ?? null,
      confidence: input.confidence ?? null,
      margin: input.margin ?? null,
      scannerId: input.scannerId ?? null,
    });
}

function enrollmentRefusalMessage(reason: string): string {
  switch (reason) {
    case "unknown_employee":
      return "That employee is not on the roster.";
    case "inactive_employee":
      return "Only active employees can be registered for face attendance.";
    case "profile_not_found":
      return "That registration was removed or switched off while the camera was open.";
    case "no_samples":
      return "No usable face samples came out of those frames.";
    case "too_many_samples":
      return "Too many samples were captured for one registration.";
    case "bad_dimension":
      return "The captured embedding is not a size this model produces.";
    case "inconsistent_dimensions":
      return "The captured samples are not all the same size.";
    case "not_finite":
      return "The capture produced a value that is not a number.";
    default:
      return "The registration could not be saved.";
  }
}
