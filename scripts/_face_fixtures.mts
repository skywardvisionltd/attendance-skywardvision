/**
 * The images the face suites are measured against.
 *
 * `vibe_images/` holds AI-generated synthetic portraits and is not in version control — they are
 * not employee data, but a generated face is still a face for the two questions these fixtures
 * answer: does the detector find it, and do two frames of the same generated person sit closer
 * together than a frame of a different one. Everything is re-encoded to JPEG because that is the
 * body the scanner and enrollment routes actually receive, so the round-trip loss is part of the
 * test rather than something the test gets to skip.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const jpeg = await import("jpeg-js");

export type Rgba = { width: number; height: number; pixels: Uint8ClampedArray };

export const FIXTURE_DIR = path.join(".qa", "face-fixtures");

const SOURCES = {
  a: "qa-face-a_1794232939195_171ca015.png",
  a2: "qa-face-a2_1794233185352_143ff6c4.png",
  a3: "qa-face-a3_1794233282121_1612e3e9.png",
  b: "qa-face-b_1794233389232_8f700193.png",
} as const;

export type FixtureName = keyof typeof SOURCES | "two" | "blank";

/**
 * The fixtures as JPEG bytes, keyed by name: `a`, `a2`, `a3` are three frames of one person, `b` a
 * different person, `two` both of them in one frame, `blank` a flat grey frame with nothing in it.
 */
export function faceJpegs(): Record<FixtureName, Buffer> {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });

  const source = Object.fromEntries(
    (Object.entries(SOURCES) as [keyof typeof SOURCES, string][]).map(([name, file]) => {
      const full = path.join("vibe_images", file);
      if (!fs.existsSync(full)) {
        throw new Error(`${full} is missing — the synthetic face images are not in version control.`);
      }
      return [name, readPng(full)];
    }),
  ) as Record<keyof typeof SOURCES, Rgba>;

  const frames: Record<FixtureName, Rgba> = {
    ...source,
    two: composite(source.a, source.b),
    blank: flat(source.a.width, source.a.height),
  };

  return Object.fromEntries(
    Object.entries(frames).map(([name, frame]) => [name, writeJpeg(frame)]),
  ) as Record<FixtureName, Buffer>;
}

/** Write the same JPEGs the suite measured, so a human can open them and see what the model saw. */
export function saveFixtures(jpegs: Record<FixtureName, Buffer>): string {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  for (const [name, buffer] of Object.entries(jpegs)) {
    fs.writeFileSync(path.join(FIXTURE_DIR, `${name}.jpg`), buffer);
  }
  return FIXTURE_DIR;
}

function flat(width: number, height: number): Rgba {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 118;
    pixels[i + 1] = 122;
    pixels[i + 2] = 126;
    pixels[i + 3] = 255;
  }
  return { width, height, pixels };
}

/** Two of the single-person fixtures side by side: a frame with two faces in it. */
export function composite(left: Rgba, right: Rgba): Rgba {
  const scale = 0.5;
  const w = Math.round(left.width * scale);
  const h = Math.round(left.height * scale);
  const out = new Uint8ClampedArray(w * 2 * h * 4);

  for (const [image, xShift] of [[left, 0], [right, w]] as const) {
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const source = Math.floor((y / h) * image.height) * image.width + Math.floor((x / w) * image.width);
        const target = ((y * w * 2) + x + xShift) * 4;
        for (let channel = 0; channel < 4; channel += 1) {
          out[target + channel] = image.pixels[source * 4 + channel]!;
        }
      }
    }
  }

  return { width: w * 2, height: h, pixels: out };
}

export function writeJpeg(image: Rgba, quality = 92): Buffer {
  const encoded = jpeg.encode(
    { data: Uint8ClampedArray.from(image.pixels), width: image.width, height: image.height },
    quality,
  );
  return Buffer.from(encoded.data);
}

export function readPng(file: string): Rgba {
  const buffer = fs.readFileSync(file);
  if (buffer.slice(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error(`${file} is not a PNG`);

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  let bitDepth = 0;
  const idat: Buffer[] = [];

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.slice(offset + 4, offset + 8).toString("ascii");
    const data = buffer.slice(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      if (data[12] !== 0) throw new Error("interlaced PNGs are not supported by this harness");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    offset += 12 + length;
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`${file}: only 8-bit colour types 2 and 6 are handled (got ${bitDepth}/${colorType})`);
  }

  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8ClampedArray(width * height * 4);
  const previous = new Uint8Array(stride);
  const current = new Uint8Array(stride);

  for (let row = 0; row < height; row += 1) {
    const base = row * (stride + 1);
    const filter = raw[base]!;
    raw.copy(current, 0, base + 1, base + 1 + stride);

    for (let index = 0; index < stride; index += 1) {
      const a = index >= channels ? current[index - channels]! : 0;
      const b = previous[index]!;
      const c = index >= channels ? previous[index - channels]! : 0;
      const value = current[index]!;
      let restored: number;
      switch (filter) {
        case 0: restored = value; break;
        case 1: restored = value + a; break;
        case 2: restored = value + b; break;
        case 3: restored = value + ((a + b) >> 1); break;
        default: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          restored = value + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
      }
      current[index] = restored & 0xff;
    }

    previous.set(current);

    for (let x = 0; x < width; x += 1) {
      const source = x * channels;
      const target = (row * width + x) * 4;
      out[target] = current[source]!;
      out[target + 1] = current[source + 1]!;
      out[target + 2] = current[source + 2]!;
      out[target + 3] = channels === 4 ? current[source + 3]! : 255;
    }
  }

  return { width, height, pixels: out };
}

/** A decoded JPEG back into pixels, for the checks that compare a fixture against itself. */
export function decodeJpeg(bytes: Buffer): Rgba {
  const decoded = jpeg.decode(bytes, { useTArray: true });
  return { width: decoded.width, height: decoded.height, pixels: new Uint8ClampedArray(decoded.data) };
}
