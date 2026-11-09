import "server-only";
import { faceSessions, type FaceSessions } from "@/server/face-runtime";
import {
  buildDetectionTensor,
  buildEmbeddingTensor,
  similarityTransform,
  type Point,
  type RgbaFrame,
} from "@/server/face-frame";

/**
 * The two inference stages, in the order the scanner needs them: find the faces, then turn one of
 * them into the numbers the matcher compares.
 *
 * Every number in this file is a property of the model files as they were measured, not as they are
 * usually described. The detector's exported graph hands back twelve raw heads and no priors, so the
 * anchor grid, the score combination and the box decode below are the reference decoder for
 * `face_detection_yunet_2023mar` written out against the output shapes this file actually advertises
 * (6400/1600/400 locations at strides 8/16/32 — one anchor per location, which is why no
 * `min_sizes` or `variance` pair appears anywhere here: the reference decode for this export
 * encodes offsets in cell units and size in stride units, and needs neither).
 */

export type DetectedFace = {
  /** Frame pixels, not model pixels: the resize and padding are undone before this is returned. */
  box: { x: number; y: number; width: number; height: number };
  score: number;
  /** Right eye, left eye, nose, right mouth corner, left mouth corner — the order the model emits. */
  landmarks: [Point, Point, Point, Point, Point];
};

/**
 * Detection confidence a candidate needs to be considered at all. The zoo's own Python wrapper uses
 * 0.6 and the C++ demo default is 0.9; 0.6 is the more permissive of the two published values, and
 * a face the detector is unsure about still has to clear the recognition threshold and an
 * administrator's approval before it means anything. Uncalibrated for this company's cameras —
 * see docs/face-recognition.md.
 */
const DETECTION_SCORE_THRESHOLD = 0.6;
/** Overlap at which two candidates are treated as the same face. Published reference default. */
const DETECTION_NMS_THRESHOLD = 0.3;
/** Candidate ceiling before non-maximum suppression, as in the reference implementation. */
const DETECTION_TOP_K = 5000;

/** The alignment template the recognition model was trained against, at 112×112. */
const ARCFACE_TEMPLATE_112: readonly [number, number][] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

const STRIDES = [8, 16, 32] as const;

export type FacePipeline = {
  /** Zero, one, or several. The scanner refuses everything except exactly one. */
  detect(frame: RgbaFrame): Promise<DetectedFace[]>;
  /** L2-normalized embedding, the same length the runtime measured from the model. */
  embed(frame: RgbaFrame, face: DetectedFace): Promise<Float32Array>;
  embeddingDimensions: number;
  detectionInputSize: number;
};

/**
 * One pipeline per process, built from the sessions the runtime holds open. Callers never create
 * sessions: `getFacePipeline()` is the only way in, so a frame cannot reach a model that has not
 * passed its smoke test.
 */
export async function getFacePipeline(): Promise<FacePipeline> {
  const sessions = await faceSessions();
  const [batch, channels, height, width] = sessions.detectionInputShape;
  assertSquareInput(batch, channels, height, width);

  return {
    embeddingDimensions: sessions.embeddingDimensions,
    detectionInputSize: width,
    async detect(frame) {
      return detectFaces(sessions, frame, width);
    },
    async embed(frame, face) {
      return embedFace(sessions, frame, face);
    },
  };
}

function assertSquareInput(batch: number, channels: number, height: number, width: number): void {
  if (batch !== 1 || channels !== 3 || height !== width) {
    throw new Error(
      `The detection model wants [1,3,640,640]-shaped input; this build was written for a square frame and got [${[batch, channels, height, width].join(",")}].`,
    );
  }
}

async function detectFaces(
  sessions: FaceSessions,
  frame: RgbaFrame,
  size: number,
): Promise<DetectedFace[]> {
  const { tensor, scale } = buildDetectionTensor(frame, size);
  const inputs = { [sessions.detectionSignature.inputName]: new sessions.ort.Tensor("float32", tensor, sessions.detectionInputShape) };
  const outputs = await sessions.detection.run(inputs);

  type Candidate = {
    score: number;
    x: number;
    y: number;
    width: number;
    height: number;
    landmarks: [Point, Point, Point, Point, Point];
  };

  const candidates: Candidate[] = [];

  for (const stride of STRIDES) {
    const classification = head(outputs, `cls_${stride}`, size, stride, 1);
    const objectness = head(outputs, `obj_${stride}`, size, stride, 1);
    const regression = head(outputs, `bbox_${stride}`, size, stride, 4);
    const keypoints = head(outputs, `kps_${stride}`, size, stride, 10);
    if (!classification || !objectness || !regression || !keypoints) continue;

    const columns = size / stride;
    const rows = size / stride;

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const index = row * columns + column;

        // The exported graph sigmoidises both heads, so the caller only clamps. The reference
        // decoder takes the geometric mean of the two, not their product.
        const classScore = clamp01(classification[index]!);
        const objectScore = clamp01(objectness[index]!);
        const score = Math.sqrt(classScore * objectScore);
        if (score < DETECTION_SCORE_THRESHOLD) continue;

        const offset = index * 4;
        const centerX = (column + regression[offset]!) * stride;
        const centerY = (row + regression[offset + 1]!) * stride;
        const boxWidth = Math.exp(regression[offset + 2]!) * stride;
        const boxHeight = Math.exp(regression[offset + 3]!) * stride;

        const landmarks = [] as unknown as [Point, Point, Point, Point, Point];
        for (let point = 0; point < 5; point += 1) {
          const kpsOffset = index * 10 + point * 2;
          landmarks[point] = {
            x: (keypoints[kpsOffset]! + column) * stride,
            y: (keypoints[kpsOffset + 1]! + row) * stride,
          };
        }

        candidates.push({
          score,
          x: centerX - boxWidth / 2,
          y: centerY - boxHeight / 2,
          width: boxWidth,
          height: boxHeight,
          landmarks,
        });
      }
    }
  }

  const kept = nonMaxSuppression(candidates);

  // Back into frame pixels: the model grid was drawn into the top-left of a padded square, so the
  // only correction is the scale, and the only clipping left to do is against the frame itself.
  return kept.map((face) => {
    const x = clampRange(face.x / scale, 0, frame.width);
    const y = clampRange(face.y / scale, 0, frame.height);
    const right = clampRange((face.x + face.width) / scale, 0, frame.width);
    const bottom = clampRange((face.y + face.height) / scale, 0, frame.height);

    return {
      score: face.score,
      box: { x, y, width: right - x, height: bottom - y },
      landmarks: face.landmarks.map(
        (point) => ({
          x: clampRange(point.x / scale, 0, frame.width),
          y: clampRange(point.y / scale, 0, frame.height),
        }) as Point,
      ) as [Point, Point, Point, Point, Point],
    };
  });
}

/**
 * One decoded head, as a flat array in `[1, locations, channels]` order.
 *
 * The exported graph declares dynamic output shapes — `outputMetadata.dims` is undefined for every
 * one of the twelve heads — so the layout cannot be checked against the signature and this is the
 * place where it *is* checked: against the tensor the run actually returned. A head whose length is
 * not `locations × channels` is a different decode than the one written below, and continuing would
 * turn real inference into invented coordinates.
 */
function head(
  outputs: Record<string, { data: unknown; dims?: readonly number[] }>,
  name: string,
  size: number,
  stride: number,
  channels: number,
): Float32Array | null {
  const tensor = outputs[name];
  if (!tensor) return null;

  const locations = (size / stride) * (size / stride);
  const data = tensor.data as Float32Array;
  if (data.length !== locations * channels) {
    throw new Error(
      `The detection model returned ${name} with ${data.length} values, not the ${locations * channels} a ${size}×${size} grid at stride ${stride} implies.`,
    );
  }
  return data;
}

/**
 * Greedy suppression over the pooled candidates from all three levels, which is how the reference
 * implementation does it: one list, highest score first, anything overlapping it above the
 * threshold dropped. Doing it per level would let the same face survive three times and be counted
 * as three people.
 */
function nonMaxSuppression<T extends { score: number; x: number; y: number; width: number; height: number }>(
  candidates: T[],
): T[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score).slice(0, DETECTION_TOP_K);
  const kept: T[] = [];

  for (const candidate of sorted) {
    const overlapping = kept.filter((other) => intersectionOverUnion(candidate, other) > DETECTION_NMS_THRESHOLD);
    if (overlapping.length === 0) kept.push(candidate);
  }

  return kept;
}

function intersectionOverUnion(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  const overlap = Math.max(0, right - left) * Math.max(0, bottom - top);
  if (overlap <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - overlap;
  return union > 0 ? overlap / union : 0;
}

async function embedFace(
  sessions: FaceSessions,
  frame: RgbaFrame,
  face: DetectedFace,
): Promise<Float32Array> {
  const template = ARCFACE_TEMPLATE_112.map(([x, y]) => ({ x, y }));
  const size = sessions.embeddingInputShape[2] ?? 112;
  if (size !== 112) {
    // The template above is the 112×112 one. A different crop size needs its own scaled template,
    // and silently reusing these coordinates would misalign every face.
    throw new Error(`The alignment template is written for 112×112; the model wants ${size}.`);
  }

  const transform = similarityTransform(face.landmarks, template);
  const tensor = buildEmbeddingTensor(frame, transform, size);
  const outputs = await sessions.embedding.run({
    [sessions.embeddingSignature.inputName]: new sessions.ort.Tensor(
      "float32",
      tensor,
      sessions.embeddingInputShape,
    ),
  });

  const outputName = sessions.embeddingSignature.outputNames[0] ?? "";
  const raw = outputs[outputName];
  if (!raw) throw new Error("The recognition model returned no embedding.");

  const embedding = normalize(raw.data as Float32Array);
  if (embedding.length !== sessions.embeddingDimensions) {
    throw new Error(
      `The recognition model returned ${embedding.length} values but reported itself as ${sessions.embeddingDimensions}-d.`,
    );
  }
  return embedding;
}

/**
 * Unit length, so the matcher's dot product is a cosine similarity. The model emits an unnormalized
 * vector and the reference implementation normalizes at comparison time; normalizing here once keeps
 * every stored template and every query on the same footing.
 */
function normalize(values: Float32Array): Float32Array {
  let sum = 0;
  for (const value of values) sum += value * value;
  const length = Math.sqrt(sum);
  if (!Number.isFinite(length) || length === 0) {
    throw new Error("The recognition model produced an embedding with no direction.");
  }
  const out = new Float32Array(values.length);
  for (let index = 0; index < values.length; index += 1) out[index] = values[index]! / length;
  return out;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clampRange(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}
