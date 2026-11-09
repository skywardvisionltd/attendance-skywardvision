import "server-only";
import jpeg from "jpeg-js";

/**
 * Pixel plumbing for the two model files: decode a frame, get it into the shape each graph
 * advertises, and cut the aligned 112×112 face the recognition model expects.
 *
 * The channel orders here are not a style choice. The detection export is fed raw BGR with no
 * normalization of any kind; the recognition export is fed raw RGB with no normalization either,
 * because its `(x − 127.5) / 127.5` lives inside the graph as a `Sub` followed by a quantized
 * `Mul`. Both were read off the loaded sessions and the graph contents rather than assumed, and
 * both match OpenCV's own reference demos for these exact files. Feeding one the other's tensor is
 * the sort of error that still produces confident-looking numbers, which is why each builder names
 * its order out loud.
 */

export type RgbaFrame = {
  width: number;
  height: number;
  /** Row-major RGBA, straight from the JPEG decoder. */
  pixels: Uint8ClampedArray;
};

/** Uploaded frames are refused before they are decoded, not after. */
const MAX_FRAME_PIXELS = 12_000_000;
const MAX_FRAME_BYTES = 6 * 1024 * 1024;

export class FrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameError";
  }
}

export function decodeFrame(body: Uint8Array): RgbaFrame {
  if (body.byteLength === 0) throw new FrameError("The frame arrived empty.");
  if (body.byteLength > MAX_FRAME_BYTES) {
    throw new FrameError("The frame is larger than this deployment accepts.");
  }
  // SOI marker: a JPEG and nothing else. A PNG or a truncated upload fails inside the decoder,
  // which is caught and reported as the same refusal rather than as a crash.
  if (body[0] !== 0xff || body[1] !== 0xd8) {
    throw new FrameError("The frame is not a JPEG image.");
  }

  let image: { width: number; height: number; data: Uint8Array };
  try {
    image = jpeg.decode(body, { useTArray: true, maxMemoryUsageInMB: 512 });
  } catch (error) {
    throw new FrameError(
      `The frame could not be decoded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (image.width * image.height > MAX_FRAME_PIXELS || image.data.length < image.width * image.height * 4) {
    throw new FrameError("The frame reports dimensions this deployment does not handle.");
  }

  return { width: image.width, height: image.height, pixels: Uint8ClampedArray.from(image.data) };
}

/**
 * The frame, resized into the top-left of a `size`×`size` square and zero-padded along the bottom
 * and right, returned as the CHW float tensor the detection graph wants.
 *
 * Two properties matter. Aspect ratio is preserved, because a webcam frame is not square and a
 * face stretched sideways is a face the detector was not trained on. Padding goes bottom/right
 * only, because that is what the reference implementation does, and it keeps the decode
 * arithmetic free of any offset to undo.
 */
export function buildDetectionTensor(
  frame: RgbaFrame,
  size: number,
): { tensor: Float32Array; scale: number; sourceWidth: number; sourceHeight: number } {
  const scale = Math.min(size / frame.width, size / frame.height);
  const targetWidth = Math.max(1, Math.min(size, Math.round(frame.width * scale)));
  const targetHeight = Math.max(1, Math.min(size, Math.round(frame.height * scale)));

  const plane = size * size;
  const tensor = new Float32Array(3 * plane); // zero padding: B=0, G=0, R=0 is black

  const resized = resize(frame, targetWidth, targetHeight);

  for (let y = 0; y < targetHeight; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      const offset = (y * targetWidth + x) * 4;
      const cell = y * size + x;
      tensor[cell] = resized[offset + 2]!; // blue plane first
      tensor[plane + cell] = resized[offset + 1]!;
      tensor[2 * plane + cell] = resized[offset]!;
    }
  }

  return { tensor, scale, sourceWidth: targetWidth, sourceHeight: targetHeight };
}

/** The aligned face as the recognition graph wants it: CHW RGB, raw 0–255, no normalization. */
export function buildEmbeddingTensor(
  frame: RgbaFrame,
  transform: SimilarityTransform,
  size: number,
): Float32Array {
  const plane = size * size;
  const tensor = new Float32Array(3 * plane);
  const warped = warpAffine(frame, transform, size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      const cell = y * size + x;
      tensor[cell] = warped[offset]!; // red plane first
      tensor[plane + cell] = warped[offset + 1]!;
      tensor[2 * plane + cell] = warped[offset + 2]!;
    }
  }

  return tensor;
}

/**
 * A 2D similarity transform — rotation, uniform scale, translation, nothing else. It is the same
 * model `cv2.estimateAffinePartial2D` fits, solved in closed form over complex numbers: fitting
 * `w ≈ c·z + t` for a complex `c` gives `c = Σ conj(z−z̄)(w−w̄) / Σ|z−z̄|²`, which cannot represent
 * a reflection or a shear. That is the point: a face alignment is a rigid-ish similarity, and a
 * free 6-degree affine would let a bad landmark set stretch the crop.
 *
 * Maps source pixels -> template pixels, the direction the alignment template is defined in.
 */
export type SimilarityTransform = { a: number; b: number; tx: number; ty: number };

export type Point = { x: number; y: number };

export function similarityTransform(source: readonly Point[], target: readonly Point[]): SimilarityTransform {
  if (source.length < 3 || source.length !== target.length) {
    throw new FrameError("Alignment needs matching point sets of at least three points.");
  }

  const meanSource = mean(source);
  const meanTarget = mean(target);

  let numeratorReal = 0;
  let numeratorImag = 0;
  let denominator = 0;

  for (let index = 0; index < source.length; index += 1) {
    const sx = source[index]!.x - meanSource.x;
    const sy = source[index]!.y - meanSource.y;
    const tx = target[index]!.x - meanTarget.x;
    const ty = target[index]!.y - meanTarget.y;

    // conj(z) * w with z = sx + i·sy and w = tx + i·ty
    numeratorReal += sx * tx + sy * ty;
    numeratorImag += sx * ty - sy * tx;
    denominator += sx * sx + sy * sy;
  }

  if (denominator <= 0) throw new FrameError("The detected landmarks are all the same point.");

  const a = numeratorReal / denominator;
  const b = numeratorImag / denominator;

  return {
    a,
    b,
    tx: meanTarget.x - (a * meanSource.x - b * meanSource.y),
    ty: meanTarget.y - (b * meanSource.x + a * meanSource.y),
  };
}

/**
 * Inverse of a similarity transform: since the forward map is multiplication by `a + i·b`, the
 * inverse is division by it — no general matrix solve needed, and no way to drift from the forward
 * definition.
 */
function inverseTransform(transform: SimilarityTransform) {
  const squared = transform.a * transform.a + transform.b * transform.b;
  if (squared <= 0 || !Number.isFinite(squared)) {
    throw new FrameError("The alignment produced a transform that cannot be inverted.");
  }
  const invA = transform.a / squared;
  const invB = -transform.b / squared;
  return {
    invA,
    invB,
    // t' = −R⁻¹·t applied to the rotated translation
    invTx: -(invA * transform.tx - invB * transform.ty),
    invTy: -(invB * transform.tx + invA * transform.ty),
  };
}

/**
 * Sampling from the source frame into the aligned square. Each output pixel is mapped back through
 * the inverse transform and read with bilinear interpolation; anything that falls outside the frame
 * becomes black, which is what the reference implementation's zero border value produces.
 */
export function warpAffine(frame: RgbaFrame, transform: SimilarityTransform, size: number): Uint8ClampedArray {
  const inverse = inverseTransform(transform);
  const out = new Uint8ClampedArray(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const srcX = inverse.invA * x - inverse.invB * y + inverse.invTx;
      const srcY = inverse.invB * x + inverse.invA * y + inverse.invTy;

      const index = (y * size + x) * 4;
      const sample = sampleBilinear(frame, srcX, srcY);
      out[index] = sample[0];
      out[index + 1] = sample[1];
      out[index + 2] = sample[2];
      out[index + 3] = 255;
    }
  }

  return out;
}

/** Bilinear read in the same index convention the alignment template is written in. */
function sampleBilinear(frame: RgbaFrame, x: number, y: number): [number, number, number] {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    y < 0 ||
    x > frame.width - 1 ||
    y > frame.height - 1
  ) {
    return [0, 0, 0];
  }

  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(frame.width - 1, x0 + 1);
  const y1 = Math.min(frame.height - 1, y0 + 1);
  const wx = x - x0;
  const wy = y - y0;

  const read = (column: number, row: number, channel: number) =>
    frame.pixels[(row * frame.width + column) * 4 + channel]!;

  const channels: [number, number, number] = [0, 0, 0];
  for (const channel of [0, 1, 2] as const) {
    const top = read(x0, y0, channel) * (1 - wx) + read(x1, y0, channel) * wx;
    const bottom = read(x0, y1, channel) * (1 - wx) + read(x1, y1, channel) * wx;
    channels[channel] = top * (1 - wy) + bottom * wy;
  }
  return channels;
}

/**
 * Resample the whole frame to `width`×`height`. Box averaging when shrinking (aliasing a face into
 * a checkerboard is how a detector loses small faces), bilinear when growing.
 */
function resize(frame: RgbaFrame, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const scaleX = frame.width / width;
  const scaleY = frame.height / height;
  const shrinking = scaleX >= 1 && scaleY >= 1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;

      if (shrinking) {
        const x0 = Math.floor(x * scaleX);
        const x1 = Math.min(frame.width, Math.max(x0 + 1, Math.ceil((x + 1) * scaleX)));
        const y0 = Math.floor(y * scaleY);
        const y1 = Math.min(frame.height, Math.max(y0 + 1, Math.ceil((y + 1) * scaleY)));
        const sums: [number, number, number] = [0, 0, 0];
        for (let row = y0; row < y1; row += 1) {
          for (let column = x0; column < x1; column += 1) {
            const offset = (row * frame.width + column) * 4;
            sums[0] += frame.pixels[offset]!;
            sums[1] += frame.pixels[offset + 1]!;
            sums[2] += frame.pixels[offset + 2]!;
          }
        }
        const count = (x1 - x0) * (y1 - y0);
        out[index] = Math.round(sums[0] / count);
        out[index + 1] = Math.round(sums[1] / count);
        out[index + 2] = Math.round(sums[2] / count);
        out[index + 3] = 255;
      } else {
        const sample = sampleBilinear(frame, (x + 0.5) * scaleX - 0.5, (y + 0.5) * scaleY - 0.5);
        out[index] = sample[0];
        out[index + 1] = sample[1];
        out[index + 2] = sample[2];
        out[index + 3] = 255;
      }
    }
  }

  return out;
}

function mean(points: readonly Point[]): Point {
  return {
    x: points.reduce((total, point) => total + point.x, 0) / points.length,
    y: points.reduce((total, point) => total + point.y, 0) / points.length,
  };
}
