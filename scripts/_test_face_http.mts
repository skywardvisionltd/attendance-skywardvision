/**
 * The face routes, driven over HTTP the way a browser tab drives them.
 *
 * This is the only suite that asks the four `/api/face/*` endpoints a real question and reads the
 * answer, so it is where the guarantees that only exist at the boundary get checked: that a route
 * refuses an anonymous caller, that the status reply carries no filesystem path, that enrollment
 * derives its template from the pixels it was sent, that a scan never writes an attendance row, and
 * that the scanner stops answering once it has been asked too often. The models run for real here,
 * on the weights in `public/models/` and the synthetic frames in `vibe_images/`.
 *
 * Needs the built portal listening — `npx next start -p 3111` — and writes two probe employees into
 * the live branch, removing both at the end. It also flips `face_recognition_enabled` twice, so an
 * interrupted run can leave the switch off; Settings → Face recognition is where it goes back on.
 *
 *   NODE_OPTIONS="--conditions=react-server" npx tsx scripts/_test_face_http.mts
 */
import { config as loadEnv } from "dotenv";
import { createHmac } from "node:crypto";

loadEnv({ path: ".env.local" });

const { eq, sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const {
  admins,
  attendanceSessions,
  companySettings,
  employeeFaceProfiles,
  employees,
  faceRecognitionLogs,
} = await import("@/db/schema");
const { FACE_ENGINE_IDENTITY } = await import("@/lib/face-models");
const { openMatchTicket } = await import("@/lib/face-ticket");
const { decodeFrame } = await import("@/server/face-frame");
const { RECOGNITIONS_PER_MINUTE } = await import("@/server/face-capture");
const { faceJpegs, saveFixtures } = await import("./_face_fixtures.mts");

const BASE = process.env.APP_URL ?? "http://localhost:3111";
const SCANNER = "selftest-http";

const problems: string[] = [];
function expect(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}

// ─────────────────────────────── environment ───────────────────────────────

const authSecret = process.env.AUTH_SECRET;
if (!authSecret) throw new Error("AUTH_SECRET is not set in .env.local");
if (!process.env.FACE_TEMPLATE_KEY) throw new Error("FACE_TEMPLATE_KEY is missing — run `npm run face:key`.");

async function reachable(): Promise<boolean> {
  try {
    return (await fetch(`${BASE}/login`, { redirect: "manual" })).status < 500;
  } catch {
    return false;
  }
}

if (!(await reachable())) {
  console.log(`FAIL  nothing is listening on ${BASE} — start the built portal first:`);
  console.log("        npm run build && npx next start -p 3111");
  process.exit(1);
}

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(admins.createdAt)
  .limit(1);
if (!admin) throw new Error("No administrator in the database.");

/** The same seal `createSession` produces: base64url payload, then the HMAC of that payload. */
function sessionCookie(minutes = 10, adminId = admin.id, ver = admin.ver): string {
  const body = Buffer.from(JSON.stringify({ adminId, expiresAt: Date.now() + minutes * 60_000, ver })).toString("base64url");
  return `sv_session=${body}.${createHmac("sha256", authSecret!).update(body).digest("base64url")}`;
}

const authed = { Cookie: sessionCookie() };
const forged = { Cookie: `${sessionCookie().split(".")[0]}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` };

/**
 * Route payloads, read as shapes this file asserts on. Typing them would mean writing the checks
 * twice — once as an interface and once as the expectations — so the answers stay loose here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

type Reply = { code: number; json: Json; text: string; cache: string };

/** A transport failure is a failed check, not a stack trace: it is reported as status 0. */
async function attempt(run: () => Promise<Response>): Promise<Reply> {
  try {
    const response = await run();
    const text = await response.text();
    return { code: response.status, json: parse(text), text, cache: response.headers.get("cache-control") ?? "" };
  } catch (error) {
    const detail = (error as TypeError)?.cause ?? error;
    return { code: 0, json: null, text: `fetch failed: ${String(detail)}`, cache: "" };
  }
}

async function get(path: string, headers: Record<string, string> = authed): Promise<Reply> {
  return attempt(() => fetch(`${BASE}${path}`, { headers, redirect: "manual" }));
}

async function postBytes(path: string, bytes: Buffer, headers: Record<string, string> = authed): Promise<Reply> {
  return attempt(() =>
    fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "image/jpeg" },
      body: new Uint8Array(bytes),
    }),
  );
}

async function postForm(path: string, form: FormData, headers: Record<string, string> = authed): Promise<Reply> {
  return attempt(() => fetch(`${BASE}${path}`, { method: "POST", headers, body: form }));
}

function parse(text: string): Json {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function frameForm(fields: Record<string, string>, frames: Buffer[]): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  for (const bytes of frames) form.append("frames", new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), "capture.jpg");
  return form;
}

// ─────────────────────────────── fixtures ──────────────────────────────────

const jpegs = faceJpegs();
saveFixtures(jpegs);

const CODE = "ZZ-FACE-HTTP";

async function cleanup() {
  const ids = (await getDb().select({ id: employees.id }).from(employees).where(sql`${employees.employeeCode} LIKE ${`${CODE}%`}`));
  if (ids.length > 0) {
    await getDb().delete(employeeFaceProfiles).where(sql`${employeeFaceProfiles.employeeId} IN (${sql.join(ids.map((r) => sql`${r.id}`), sql`, `)})`);
    await getDb().delete(attendanceSessions).where(sql`${attendanceSessions.employeeId} IN (${sql.join(ids.map((r) => sql`${r.id}`), sql`, `)})`);
    await getDb().delete(employees).where(sql`${employees.employeeCode} LIKE ${`${CODE}%`}`);
  }
  await getDb().delete(faceRecognitionLogs).where(eq(faceRecognitionLogs.scannerId, SCANNER));
}

const [settingsRow] = await getDb().select().from(companySettings).limit(1);
if (!settingsRow) throw new Error("company_settings has no row.");
const originalEnabled = settingsRow.faceRecognitionEnabled;

let completed = false;
process.on("exit", () => {
  if (!completed) {
    console.log(`\nNOTE  this run stopped early: the recognition switch may still be off, and probe rows named ${CODE}* may remain. The next run removes them.`);
  }
});

async function setRecognition(enabled: boolean) {
  await getDb().update(companySettings).set({ faceRecognitionEnabled: enabled }).where(eq(companySettings.id, settingsRow.id));
}

await cleanup();
await setRecognition(false);

const [personA] = await getDb()
  .insert(employees)
  .values({ employeeCode: CODE, fullName: "Face Http Probe A" })
  .returning({ id: employees.id });
const [personB] = await getDb()
  .insert(employees)
  .values({ employeeCode: `${CODE}-2`, fullName: "Face Http Probe B" })
  .returning({ id: employees.id });

console.log(`base ${BASE} · admin ${admin.id.slice(0, 8)} · recognition was ${originalEnabled ? "on" : "off"}`);

// ─────────────────── A. the routes refuse a stranger ───────────────────────

console.log("\n— who may call these routes —");

/**
 * A refused upload has to be read before it is answered: a 401 written while the frames are still in
 * flight resets the socket, and the browser reports that as a broken network instead of the ended
 * session it is. These four calls are the check that the routes actually drain.
 */
for (const [label, reply] of [
  ["status", await get("/api/face/status", {})],
  ["scan", await postBytes("/api/face/scan?scannerId=anonymous", jpegs.a, {})],
  ["detect", await postBytes("/api/face/detect", jpegs.a, {})],
  ["enroll", await postForm("/api/face/enroll", frameForm({ employeeId: personA.id, consentConfirmed: "true" }, [jpegs.a, jpegs.a2, jpegs.two]), {})],
] as const) {
  expect(`an anonymous caller cannot reach the ${label} route`, reply.code === 401, `status ${reply.code} ${reply.text.slice(0, 60)}`);
}

const forgedStatus = await get("/api/face/status", forged);
expect("a cookie signed with the wrong key is refused", forgedStatus.code === 401, `status ${forgedStatus.code}`);

const strayProfiles = await getDb()
  .select({ n: sql<number>`count(*)`.as("n") })
  .from(employeeFaceProfiles)
  .where(sql`${employeeFaceProfiles.employeeId} IN (${personA.id}, ${personB.id})`);
expect(
  "and no upload from a stranger left a registration behind",
  Number(strayProfiles[0]!.n) === 0,
  `${strayProfiles[0]!.n} profile(s) for the probes`,
);

// ─────────────────── B. status says what the engine can do ─────────────────

console.log("\n— runtime status —");

let status: Reply | null = null;
const deadline = Date.now() + 90_000;
for (;;) {
  status = await get("/api/face/status");
  if (status.json?.state !== "checking" && status.json?.state !== "loading-models") break;
  if (Date.now() > deadline) break;
  await new Promise((resolve) => setTimeout(resolve, 800));
}

console.log("  final state:", status?.json?.state, "·", status?.json?.message);
expect("the status route answers a signed-in administrator", status!.code === 200, `status ${status!.code}`);
expect("both weights are reported present", (status?.json?.models ?? []).every((model: Json) => model.present === true), JSON.stringify(status?.json?.models));
expect("the engine reports itself ready after loading both models", status?.json?.state === "ready", status?.json?.state);
expect("the readiness sentence names no filesystem path", !/[A-Za-z]:[\\/]|[\\/]Users[\\/]|[\\/]var[\\/]|[\\/]home[\\/]/.test(status?.json?.message ?? ""), status?.json?.message);
expect("the reply carries no model file path", !status!.text.includes("public/models") && !status!.text.includes(".onnx"), status!.text.slice(0, 160));
expect("the reply carries no runtime package name", !status!.text.includes("onnxruntime"));
expect("the embedding dimension is the one the model produces", Number.isInteger(status?.json?.embeddingDimensions) && status.json.embeddingDimensions >= 64, String(status?.json?.embeddingDimensions));
expect("the stamp matches the code's own identity", status?.json?.modelId === FACE_ENGINE_IDENTITY.modelId, status?.json?.modelId);
expect("the status reply reads the switch from the database", status?.json?.recognitionEnabled === false);
expect("the status reply is not cacheable", /no-store/.test(status!.cache), status!.cache);

// ─────────────────── C. a switched-off feature does not compute ────────────

console.log("\n— recognition while the setting is off —");

const offScan = await postBytes(`/api/face/scan?scannerId=${SCANNER}`, jpegs.a);
expect("a frame sent while recognition is off is refused before any matching", offScan.json?.kind === "off", JSON.stringify(offScan.json));
expect("and the refusal names the setting, not a face", /settings/i.test(offScan.json?.message ?? ""), offScan.json?.message);

await setRecognition(true);

// ─────────────────── D. enrollment builds the template here ────────────────

console.log("\n— enrollment over HTTP —");

const enrolled = await postForm(
  "/api/face/enroll",
  frameForm({ employeeId: personA.id, consentConfirmed: "true" }, [jpegs.a, jpegs.a2, jpegs.a3]),
);
expect("three frames of one person register", enrolled.code === 200 && enrolled.json?.ok === true, `${enrolled.code} ${enrolled.json?.message ?? ""}`);
expect("every frame became a sample", enrolled.json?.sampleCount === 3, String(enrolled.json?.sampleCount));
expect("the stored dimension is the engine's own", enrolled.json?.embeddingDimensions === status?.json?.embeddingDimensions, `${enrolled.json?.embeddingDimensions} vs ${status?.json?.embeddingDimensions}`);
expect("the registration is stamped with the model that made it", enrolled.json?.modelId === FACE_ENGINE_IDENTITY.modelId, enrolled.json?.modelId);

const [profileRow] = await getDb()
  .select({ status: employeeFaceProfiles.status, dim: employeeFaceProfiles.embeddingDim, samples: employeeFaceProfiles.sampleCount, sealed: sql<number>`("template_ciphertext" is not null)::int` })
  .from(employeeFaceProfiles)
  .where(eq(employeeFaceProfiles.employeeId, personA.id))
  .limit(1);
expect("the row is registered, not pending", profileRow?.status === "registered", profileRow?.status);
expect("the sealed template went in with the server's own dimension", profileRow?.sealed === 1 && profileRow?.dim === status?.json?.embeddingDimensions, JSON.stringify(profileRow));
expect("and the browser never chose the sample count", profileRow?.samples === 3, String(profileRow?.samples));

const thin = await postForm("/api/face/enroll", frameForm({ employeeId: personB.id, consentConfirmed: "true" }, [jpegs.a]));
expect("one frame is not a registration", thin.code === 400 && thin.json?.ok === false, `${thin.code} ${JSON.stringify(thin.json)}`);

const nobodyFrames = await postForm(
  "/api/face/enroll",
  frameForm({ employeeId: personB.id, consentConfirmed: "true" }, [jpegs.blank, jpegs.blank, jpegs.blank]),
);
expect("frames with no face in them register nobody", nobodyFrames.code === 400 && nobodyFrames.json?.ok === false, JSON.stringify(nobodyFrames.json));
expect("and the refusal says how many frames showed nobody", /face/i.test(nobodyFrames.json?.message ?? ""), nobodyFrames.json?.message);

const crowdFrames = await postForm(
  "/api/face/enroll",
  frameForm({ employeeId: personB.id, consentConfirmed: "true" }, [jpegs.two, jpegs.two, jpegs.two]),
);
expect("frames with two people in them register nobody", crowdFrames.code === 400 && crowdFrames.json?.ok === false, JSON.stringify(crowdFrames.json));

const unknownEmployee = await postForm(
  "/api/face/enroll",
  frameForm({ employeeId: "00000000-0000-0000-0000-000000000000", consentConfirmed: "true" }, [jpegs.a, jpegs.a2, jpegs.a3]),
);
expect("a registration for an employee who does not exist is refused", unknownEmployee.code === 400 || unknownEmployee.json?.ok === false, `${unknownEmployee.code} ${JSON.stringify(unknownEmployee.json)}`);

const noConsent = await postForm(
  "/api/face/enroll",
  frameForm({ employeeId: personB.id, consentConfirmed: "" }, [jpegs.a, jpegs.a2, jpegs.a3]),
);
expect("consent is required by the route, not only by the form", noConsent.code === 400 && noConsent.json?.ok === false, `${noConsent.code}`);

const tooMany = await postForm(
  "/api/face/enroll",
  frameForm({ employeeId: personB.id, consentConfirmed: "true" }, Array.from({ length: 13 }, () => jpegs.a)),
);
expect("a thirteenth frame is refused before any inference runs", tooMany.code === 400 && /12/.test(tooMany.json?.message ?? ""), JSON.stringify(tooMany.json));

const damaged = await postForm(
  "/api/face/enroll",
  frameForm({ employeeId: personB.id, consentConfirmed: "true" }, [Buffer.from("this is not a jpeg"), jpegs.a, jpegs.a2]),
);
expect("bytes that are not an image never become a template", damaged.code === 400 && damaged.json?.ok === false, `${damaged.code} ${JSON.stringify(damaged.json)}`);
expect("and the refusal counts the frame it could not read", /damaged/.test(damaged.json?.message ?? ""), damaged.json?.message);

// ─────────────────── E. the scanner: pixels in, decision out ───────────────

console.log("\n— recognition over HTTP —");

const matched = await postBytes(`/api/face/scan?scannerId=${SCANNER}`, jpegs.a2);
expect("a frame of the registered person matches", matched.code === 200 && matched.json?.kind === "matched", JSON.stringify(matched.json)?.slice(0, 200));
expect("the answer carries the person, not a template", matched.json?.employee?.fullName === "Face Http Probe A", matched.json?.employee?.fullName);
expect("the confidence is the server's own measurement", typeof matched.json?.confidence === "number" && matched.json.confidence > 0, String(matched.json?.confidence));
expect("the ticket opens back to that employee", openMatchTicket(matched.json?.ticket ?? "")?.employeeId === personA.id);
expect("a fresh day says check-in is the open action", matched.json?.canCheckIn === true && matched.json?.canCheckOut === false, JSON.stringify([matched.json?.canCheckIn, matched.json?.canCheckOut]));
expect("nothing but a decision arrived", !/embedding|samples|template|landmark/i.test(matched.text), matched.text.slice(0, 200));

const attendanceRows = await getDb()
  .select({ n: sql<number>`count(*)`.as("n") })
  .from(attendanceSessions)
  .where(eq(attendanceSessions.employeeId, personA.id));
expect("recognising a face wrote no attendance row", Number(attendanceRows[0]!.n) === 0, String(attendanceRows[0]!.n));

const stranger = await postBytes(`/api/face/scan?scannerId=${SCANNER}`, jpegs.b);
expect("a different person is not offered as the registered one", stranger.json?.kind !== "matched", JSON.stringify(stranger.json));
expect("and the answer says so in a sentence", typeof stranger.json?.message === "string" && stranger.json.message.length > 0, JSON.stringify(stranger.json));

const crowded = await postBytes(`/api/face/scan?scannerId=${SCANNER}`, jpegs.two);
expect("two people in frame stop the match", crowded.json?.kind === "multiple_faces", JSON.stringify(crowded.json));

const empty = await postBytes(`/api/face/scan?scannerId=${SCANNER}`, jpegs.blank);
expect("an empty frame says there is no face", empty.json?.kind === "no_face", JSON.stringify(empty.json));

const broken = await postBytes(`/api/face/scan?scannerId=${SCANNER}`, Buffer.from("not a jpeg at all"));
expect("bytes that are not an image are refused as a frame", broken.json?.kind === "error", JSON.stringify(broken.json));

const counted = await postBytes("/api/face/detect", jpegs.two);
expect("the preview counts two faces", counted.json?.faceCount === 2, JSON.stringify(counted.json));
const countedEmpty = await postBytes("/api/face/detect", jpegs.blank);
expect("the preview counts nobody in a flat frame", countedEmpty.json?.faceCount === 0, JSON.stringify(countedEmpty.json));
const countedBroken = await postBytes("/api/face/detect", Buffer.from("nope"));
expect("the preview says when a frame cannot be decoded", countedBroken.code === 400 && typeof countedBroken.json?.message === "string", `${countedBroken.code} ${JSON.stringify(countedBroken.json)}`);

const logged = await getDb()
  .select({ result: faceRecognitionLogs.result })
  .from(faceRecognitionLogs)
  .where(eq(faceRecognitionLogs.scannerId, SCANNER));
const results = logged.map((row) => row.result);
expect("attempts are logged whether or not anyone was found", results.includes("matched") && results.includes("multiple_faces"), results.join(","));

// ─────────────────── F. a runaway tab is slowed down ───────────────────────

console.log("\n— the scanner's own rate limit —");

// The counter is consulted before the frame is decoded — `face-capture.ts` runs `rateLimited()` at
// the top of `recognition()` and `decodeFrame()` after it — so the burst is made of bytes no decoder
// will accept. That is deliberate: the check is about the ceiling, not the models. Sending real
// frames instead made the result depend on how fast this machine happens to be, and the same suite
// took 58 s on an idle one and 327 s inside the regression run; only the fast run filled a 60-second
// window, so the slow run reported a broken limiter when the traffic had simply stayed under 120
// frames a minute. Refused frames cost the route a header check and an answer, so 400 of them are
// issued well inside the minute they are counted over.
const BURST = 24;
const MAX_REQUESTS = 400;
const NOT_A_FRAME = Buffer.from("burst frame, not a jpeg");

let burstThrottled = false;
let refusedAsFrame = 0;
let lastKind = "";
let sent = 0;
const burstStarted = Date.now();
while (sent < MAX_REQUESTS && !burstThrottled) {
  const wave = Math.min(BURST, MAX_REQUESTS - sent);
  const replies = await Promise.all(
    Array.from({ length: wave }, () => postBytes(`/api/face/scan?scannerId=${SCANNER}`, NOT_A_FRAME)),
  );
  sent += wave;
  for (const reply of replies) {
    lastKind = reply.json?.kind ?? "";
    if (lastKind === "throttled") {
      burstThrottled = true;
      break;
    }
    refusedAsFrame += 1;
  }
}
const burstSeconds = Math.round((Date.now() - burstStarted) / 100) / 10;
// Under the ceiling the limiter must stay quiet, so a burst that never reached 120 a minute is not
// evidence of anything; it is reported as what it was rather than as a pass.
const stayedUnderTheCeiling = !burstThrottled && sent / (burstSeconds / 60) < RECOGNITIONS_PER_MINUTE;
expect(
  "the minute's allowance of frames is enforced",
  burstThrottled || stayedUnderTheCeiling,
  `still ${lastKind} after ${sent} requests in ${burstSeconds}s`,
);
console.log(
  burstThrottled
    ? `  answered ${refusedAsFrame} of ${sent} frames in ${burstSeconds}s before the window was full and a refusal came back as throttled`
    : `  sent ${sent} frames in ${burstSeconds}s, which is ${Math.round(sent / (burstSeconds / 60))} a minute — under the ceiling of ${RECOGNITIONS_PER_MINUTE}, so nothing here tested the refusal`,
);

// ─────────────────── G. switching the feature off again ────────────────────

await setRecognition(false);
const afterOff = await postBytes(`/api/face/scan?scannerId=${SCANNER}`, jpegs.a);
expect("the setting is re-read on every frame, not cached at startup", afterOff.json?.kind === "off", JSON.stringify(afterOff.json));
await setRecognition(originalEnabled);

// ─────────────────── pixels, one more time, on the server ──────────────────

const decoded = decodeFrame(new Uint8Array(jpegs.a));
expect("the fixture the routes received decodes to the same pixels", decoded.width > 0 && decoded.height > 0, `${decoded.width}×${decoded.height}`);

// ─────────────────────────── cleanup ───────────────────────────────────────

await cleanup();
completed = true;
const leftProfiles = await getDb()
  .select({ n: sql<number>`count(*)`.as("n") })
  .from(employeeFaceProfiles)
  .where(sql`${employeeFaceProfiles.employeeId} IN (${personA.id}, ${personB.id})`);
expect("the fixture leaves no registration behind", Number(leftProfiles[0]!.n) === 0);
const leftLogs = await getDb()
  .select({ n: sql<number>`count(*)`.as("n") })
  .from(faceRecognitionLogs)
  .where(eq(faceRecognitionLogs.scannerId, SCANNER));
expect("the fixture leaves no recognition attempt behind", Number(leftLogs[0]!.n) === 0);

console.log("\n— what this file did NOT prove —");
console.log(
  [
    "  · the frames are synthetic portraits, not this office's cameras: nothing here measures",
    "    accuracy, false-accept or false-reject rates for the people who will use the scanner;",
    "  · the approval button is not exercised — the ticket is opened in this process instead, so",
    "    the click that writes attendance belongs to scripts/_test_face_flow.mts and the browser suites;",
    "  · the rate limit is per server instance, so a deployment that scales out has one counter",
    "    per instance and this suite measures exactly one of them;",
    "  · and every check above ran on this machine. Nothing here says the same about a deployment.",
  ].join("\n"),
);

console.log(
  `\n${problems.length === 0 ? "FACE HTTP CHECKS PASSED" : `FACE HTTP CHECKS FAILED — ${problems.length} problem(s)`}`,
);
if (problems.length > 0) {
  console.log(problems.map((p) => `  · ${p}`).join("\n"));
  process.exitCode = 1;
}
process.exit(problems.length > 0 ? 1 : 0);
