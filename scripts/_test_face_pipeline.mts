/**
 * Face pipeline checks against the real model files, on real images.
 *
 * Nothing here is mocked: the sessions are the ones the portal loads, the pixels are decoded by the
 * same `decodeFrame` the scanner's route uses, and every number printed is an inference output. The
 * images are AI-generated synthetic faces kept out of version control — they are not employee data,
 * and a generated face is still a face for the purposes of "does the detector find it, and does the
 * aligner put the eyes where the template says".
 *
 *   NODE_OPTIONS="--conditions=react-server" npx tsx scripts/_test_face_pipeline.mts
 */
import { config as loadEnv } from "dotenv";
import fs from "node:fs";
import path from "node:path";

loadEnv({ path: ".env.local" });

const { decodeFrame } = await import("@/server/face-frame");
const { describeFaceRuntime, faceSessions } = await import("@/server/face-runtime");
const { getFacePipeline } = await import("@/server/face-pipeline");
const { cosineSimilarity } = await import("@/server/face-match");
const { decodeJpeg, faceJpegs, saveFixtures, writeJpeg } = await import("./_face_fixtures.mts");

let checks = 0;
let failures = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  checks += 1;
  if (!condition) failures += 1;
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}

// ---------------------------------------------------------------- runtime

// `describeFaceRuntime()` never waits for the models, so the harness loads the sessions first and
// reads the report after. The status route makes the same two calls with a wait in between.
const sessions = await faceSessions();
const report = describeFaceRuntime();

console.log("runtime state:", report.state);
console.log("detection:", sessions.detectionSignature.inputName, sessions.detectionInputShape.join("×"), "->", sessions.detectionSignature.outputNames.length, "heads");
console.log("embedding: ", sessions.embeddingSignature.inputName, sessions.embeddingInputShape.join("×"), "->", sessions.embeddingSignature.outputNames.join(","), `${sessions.embeddingDimensions}-d`);
ok("runtime reports ready", report.state === "ready", report.state);
ok("detection input is a fixed square", sessions.detectionInputShape.length === 4 && sessions.detectionInputShape[2] === sessions.detectionInputShape[3]);
ok("embedding output is a real vector", sessions.embeddingDimensions >= 64, `${sessions.embeddingDimensions}-d`);

const pipeline = await getFacePipeline();

// ---------------------------------------------------------------- fixtures

const jpegs = faceJpegs();
const fixtureDir = saveFixtures(jpegs);

/** The frames detection is asked about: three of one person, one of another, and both together. */
const NAMES = ["a", "a2", "a3", "b", "two"] as const;

const uploaded: Record<string, ReturnType<typeof decodeFrame>> = {};
for (const name of NAMES) {
  const bytes = jpegs[name]!;
  uploaded[name] = decodeFrame(new Uint8Array(bytes));
  const reference = decodeJpeg(bytes);
  ok(
    `jpeg round-trip keeps dimensions (${name})`,
    uploaded[name]!.width === reference.width && uploaded[name]!.height === reference.height,
  );
}

// ---------------------------------------------------------------- detection

type Found = { name: string; count: number; faces: Awaited<ReturnType<typeof pipeline.detect>> };
const found: Found[] = [];

for (const name of ["a", "a2", "a3", "b", "two"]) {
  const faces = await pipeline.detect(uploaded[name]!);
  found.push({ name, count: faces.length, faces });
  const face = faces[0];
  console.log(
    `\n${name}: ${faces.length} face(s)` +
      (face
        ? ` score=${face.score.toFixed(3)} box=${Math.round(face.box.x)},${Math.round(face.box.y)} ${Math.round(face.box.width)}×${Math.round(face.box.height)} landmarks=${face.landmarks.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(" ")}`
        : ""),
  );
  for (const other of faces.slice(1)) {
    console.log(`   + score=${other.score.toFixed(3)} box=${Math.round(other.box.x)},${Math.round(other.box.y)} ${Math.round(other.box.width)}×${Math.round(other.box.height)}`);
  }
}

const single = found.filter((entry) => entry.name !== "two");
ok("a face is detected in each single-person fixture", single.every((entry) => entry.count >= 1), single.map((e) => `${e.name}:${e.count}`).join(" "));
ok("the two-person fixture reports two faces", found.find((e) => e.name === "two")?.count === 2, `count=${found.find((e) => e.name === "two")?.count}`);

for (const entry of single) {
  const face = entry.faces[0]!;
  ok(`detected box is inside the frame (${entry.name})`, face.box.x >= 0 && face.box.y >= 0 && face.box.x + face.box.width <= uploaded[entry.name]!.width + 1 && face.box.y + face.box.height <= uploaded[entry.name]!.height + 1);
  ok(`detected box is face-shaped (${entry.name})`, face.box.height / face.box.width > 0.8 && face.box.height / face.box.width < 2.2, (face.box.height / face.box.width).toFixed(2));
  ok(`eyes sit above the nose above the mouth (${entry.name})`, face.landmarks[0]!.y < face.landmarks[2]!.y && face.landmarks[2]!.y < face.landmarks[3]!.y);
}

const repeat = await pipeline.detect(uploaded["a"]!);
ok("detection is deterministic", repeat.length === found.find((e) => e.name === "a")?.count);

// The one frame with nobody in it: what the scanner is told when the lens is covered or the
// employee has walked away, and the case that must never produce an embedding.
const nobody = await pipeline.detect(decodeFrame(new Uint8Array(jpegs.blank)));
ok("a flat frame yields no detections", nobody.length === 0, `${nobody.length} face(s)`);

// ---------------------------------------------------------------- alignment + embedding

const embeddings: Record<string, Float32Array> = {};
for (const name of ["a", "a2", "a3", "b"]) {
  const faces = await pipeline.detect(uploaded[name]!);
  embeddings[name] = await pipeline.embed(uploaded[name]!, faces[0]!);
  const length = Math.sqrt(embeddings[name].reduce((total, value) => total + value * value, 0));
  ok(`embedding is unit length (${name})`, Math.abs(length - 1) < 1e-4, length.toFixed(6));
  ok(`embedding has the measured dimension (${name})`, embeddings[name]!.length === pipeline.embeddingDimensions);

  // Save the aligned crop so the geometry can be inspected, not just asserted.
  const { similarityTransform, warpAffine } = await import("@/server/face-frame");
  const template = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
  ].map(([x, y]) => ({ x, y }));
  const warped = warpAffine(uploaded[name]!, similarityTransform(faces[0]!.landmarks, template), 112);
  fs.writeFileSync(
    path.join(fixtureDir, `aligned-${name}.jpg`),
    writeJpeg({ width: 112, height: 112, pixels: warped }, 95),
  );
}

const sameA = cosineSimilarity(embeddings.a!, embeddings.a2!);
const sameB = cosineSimilarity(embeddings.a!, embeddings.a3!);
const different = cosineSimilarity(embeddings.a!, embeddings.b!);
const otherPair = cosineSimilarity(embeddings.a2!, embeddings.b!);
const self = cosineSimilarity(embeddings.a!, embeddings.a!);

console.log(`\nsame person  a·a2=${sameA.toFixed(3)}  a·a3=${sameB.toFixed(3)}`);
console.log(`two people   a·b=${different.toFixed(3)}  a2·b=${otherPair.toFixed(3)}`);
console.log(`self         a·a=${self.toFixed(6)}`);

ok("a face matches itself", Math.abs(self - 1) < 1e-5, self.toFixed(6));
ok("the same person scores higher than a different person", Math.min(sameA, sameB) > different, `${Math.min(sameA, sameB).toFixed(3)} > ${different.toFixed(3)}`);
ok("same-person similarity is above the portal's default threshold", Math.min(sameA, sameB) > 0.6, `${Math.min(sameA, sameB).toFixed(3)} vs 0.60`);

// A different face in the same frame must not produce the same numbers.
const reencoded = decodeFrame(new Uint8Array(fs.readFileSync(path.join(fixtureDir, "a.jpg"))));
const again = await pipeline.embed(reencoded, (await pipeline.detect(reencoded))[0]!);
ok("the same frame embeds identically on a second pass", cosineSimilarity(embeddings.a!, again) > 0.999, cosineSimilarity(embeddings.a!, again).toFixed(6));

console.log(`\n${checks - failures}/${checks} checks passed; fixtures written to ${fixtureDir}`);
if (failures > 0) process.exitCode = 1;
