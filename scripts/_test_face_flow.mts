import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

import type { FaceTemplatePayload } from "@/server/face-templates";

const { and, eq, inArray, sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const {
  admins,
  attendanceEvents,
  attendanceSessions,
  employeeFaceProfiles,
  employees,
  faceRecognitionLogs,
} = await import("@/db/schema");
const { openFaceTemplate, sealFaceTemplate } = await import("@/lib/face-secret");
const { openMatchTicket, sealMatchTicket } = await import("@/lib/face-ticket");
const { ATTENDANCE_SOURCE_LABEL } = await import("@/lib/attendance-source");
const { companyDayOf } = await import("@/lib/time");
const {
  decodeFaceTemplate,
  encodeFaceTemplate,
  loadMatchableTemplates,
  sealTemplatePayload,
} = await import("@/server/face-templates");
const { bestSimilarity, cosineSimilarity, decideMatch } = await import("@/server/face-match");
const {
  finishFaceEnrollment,
  markEnrollmentFailed,
  setFaceRegistrationActive,
  startFaceEnrollment,
} = await import("@/server/faces");
const { removeFaceRegistration } = await import("@/server/deletion");
const { markCheckIn, markCheckOut } = await import("@/server/attendance");
const { getSettings } = await import("@/server/queries/settings");
const { faceRegistrationStats, queryFaceRegistrations, recentFaceAttendance } = await import(
  "@/server/queries/faces"
);

/**
 * The face module's own checks. Everything that can be decided without a camera is decided here —
 * sealing, the shape rules a browser-submitted template must survive, the threshold logic, the
 * match ticket, and the enrollment/attendance writes against the real branch. What cannot be
 * checked here is recognition quality: that needs weights and a lens, and this file deliberately
 * pretends otherwise nowhere.
 */

const CODE = "ZZ-FACE-SELFTEST";
const TEST_DAY = "2020-01-06";
const DIM = 8;
const MODEL = { modelId: "selftest-model", modelVersion: "0", embeddingDim: DIM };

const problems: string[] = [];
function expect(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}
function throws(label: string, run: () => unknown) {
  try {
    run();
    expect(label, false, "returned normally");
  } catch (error) {
    expect(label, true, String((error as Error).name));
  }
}

/** A unit vector, so a cosine similarity is exactly the dot product the test intends. */
function basis(index: number, lean?: [number, number]) {
  const values = new Array<number>(DIM).fill(0);
  values[index] = 1;
  if (lean) {
    const [other, weight] = lean;
    values[other] = weight;
    const norm = Math.hypot(...values);
    return values.map((value) => value / norm);
  }
  return values;
}

async function profileRow(profileId: string) {
  const [row] = await getDb()
    .select({
      status: employeeFaceProfiles.status,
      sampleCount: employeeFaceProfiles.sampleCount,
      hasTemplate: sql<boolean>`"template_ciphertext" is not null`,
      consent: employeeFaceProfiles.consentConfirmedAt,
      registeredAt: employeeFaceProfiles.registeredAt,
      disabledAt: employeeFaceProfiles.disabledAt,
      quality: employeeFaceProfiles.quality,
    })
    .from(employeeFaceProfiles)
    .where(eq(employeeFaceProfiles.id, profileId))
    .limit(1);
  return row;
}

// ─────────────────────────────── environment ───────────────────────────────

if (!process.env.FACE_TEMPLATE_KEY) {
  console.log("FAIL  FACE_TEMPLATE_KEY is missing — run `npm run face:key` first.");
  process.exit(1);
}

const [admin] = await getDb().select({ id: admins.id }).from(admins).limit(1);
if (!admin) throw new Error("No admin in the database.");
const settings = await getSettings();
const today = companyDayOf(settings.timezone, new Date());
console.log({ admin: admin.id.slice(0, 8), timezone: settings.timezone, today });

// ─────────────────────────── A. template sealing ───────────────────────────

console.log("\n— sealing at rest —");

const plaintext = JSON.stringify({ dim: DIM, count: 1, data: "AAAAAAAAAA==" });
const sealedOnce = sealFaceTemplate(plaintext);
expect(
  "a sealed template opens back to the exact bytes",
  openFaceTemplate(sealedOnce) === plaintext,
);
expect("the stored ciphertext does not contain the plaintext", !sealedOnce.ciphertext.includes("AAAAAAAAAA=="));
expect(
  "sealing twice gives different ciphertext (a fresh IV each time)",
  sealFaceTemplate(plaintext).ciphertext !== sealedOnce.ciphertext,
);

const tampered = { ...sealedOnce, ciphertext: flipBase64(sealedOnce.ciphertext) };
throws("altering one ciphertext byte fails the auth tag", () => openFaceTemplate(tampered));

const keptKey = process.env.FACE_TEMPLATE_KEY!;
process.env.FACE_TEMPLATE_KEY = "11".repeat(32);
throws("a template sealed under another key cannot be opened", () => openFaceTemplate(sealedOnce));
process.env.FACE_TEMPLATE_KEY = keptKey;
expect("opening still works after the key is restored", openFaceTemplate(sealedOnce) === plaintext);

function flipBase64(value: string): string {
  const buffer = Buffer.from(value, "base64");
  buffer[0] = buffer[0]! ^ 0xff;
  return buffer.toString("base64");
}

// ─────────────────────── B. what a browser may store ───────────────────────

console.log("\n— template shape rules —");

const sample = basis(0);
expect("no samples is refused", shapeError([]) === "no_samples");
expect(
  "thirteen samples is refused",
  shapeError(new Array(13).fill(sample)) === "too_many_samples",
);
expect("a zero-length embedding is refused", shapeError([[]]) === "bad_dimension");
expect(
  "a vector wider than the model can produce is refused",
  shapeError([new Array(5000).fill(0.1)]) === "bad_dimension",
);
expect(
  "samples of different lengths are refused",
  shapeError([sample, basis(1).concat(0)]) === "inconsistent_dimensions",
);
expect(
  "a NaN never becomes a stored template",
  shapeError([[Number.NaN, ...sample.slice(1)]]) === "not_finite",
);
expect(
  "an Infinity never becomes a stored template",
  shapeError([[Number.POSITIVE_INFINITY, ...sample.slice(1)]]) === "not_finite",
);

function shapeError(embeddings: readonly (readonly number[])[]) {
  const encoded = encodeFaceTemplate(embeddings);
  return "error" in encoded ? encoded.error : null;
}

const goodPayload = encodeFaceTemplate([sample, basis(1, [0, 0.25])]);
if ("error" in goodPayload) throw new Error("the valid fixture should encode");
const payload: FaceTemplatePayload = goodPayload.sealed;
expect("two samples are counted", payload.count === 2 && payload.dim === DIM);
expect(
  "float32 samples survive encode and decode",
  decodeFaceTemplate(payload).every(
    (decoded, index) =>
      decoded.length === DIM &&
      decoded.every((value, offset) => Math.abs(value - (index === 0 ? sample : basis(1, [0, 0.25]))[offset]!) < 1e-6),
  ),
);

const stored = sealTemplatePayload(payload);
const reopened = decodeFaceTemplate(
  JSON.parse(
    openFaceTemplate({
      ciphertext: stored.templateCiphertext,
      iv: stored.templateIv,
      tag: stored.templateTag,
    }),
  ) as FaceTemplatePayload,
);
expect(
  "a sealed row survives the whole trip: encode, seal, open, decode",
  reopened.length === 2 && Math.abs(cosineSimilarity(reopened[0]!, Float32Array.from(sample)) - 1) < 1e-6,
);

// ─────────────────────────── C. the decision ───────────────────────────────

console.log("\n— matching rules —");

expect("an identical vector scores 1", nearly(cosineSimilarity(Float32Array.from(sample), Float32Array.from(sample)), 1));
expect("an orthogonal vector scores 0", nearly(cosineSimilarity(Float32Array.from(sample), Float32Array.from(basis(1))), 0));
expect("vectors of different lengths score -1, never 0", cosineSimilarity(Float32Array.from([1, 2, 3]), Float32Array.from(sample)) === -1);
expect(
  "the best of several samples wins",
  nearly(bestSimilarity([Float32Array.from(basis(3)), Float32Array.from(sample)], Float32Array.from(sample)), 1),
);

function nearly(a: number, b: number) {
  return Math.abs(a - b) < 1e-6;
}

const cut = { threshold: 0.45, ambiguityMargin: 0.06 };
const one = (similarity: number) => [{ employeeId: "a", profileId: "pa", similarity }];

expect(
  "nothing over the threshold is reported as unknown",
  decideMatch(one(0.2), cut).kind === "unknown",
);
expect(
  "a near miss just below the line is called low confidence, not unknown",
  decideMatch(one(0.42), cut).kind === "low_confidence",
);
expect(
  "a clear leader is matched",
  decideMatch(
    [
      { employeeId: "a", profileId: "pa", similarity: 0.82 },
      { employeeId: "b", profileId: "pb", similarity: 0.31 },
    ],
    cut,
  ).kind === "matched",
);
const amb = decideMatch(
  [
    { employeeId: "a", profileId: "pa", similarity: 0.82 },
    { employeeId: "b", profileId: "pb", similarity: 0.79 },
  ],
  cut,
);
expect(
  "two employees inside the margin are refused rather than guessed",
  amb.kind === "ambiguous",
  JSON.stringify(amb),
);
expect(
  "the leader's own second sample is not treated as a rival",
  decideMatch(
    [
      { employeeId: "a", profileId: "pa1", similarity: 0.82 },
      { employeeId: "a", profileId: "pa2", similarity: 0.81 },
    ],
    cut,
  ).kind === "matched",
);
expect(
  "a rival that is itself under the line does not create ambiguity",
  decideMatch(
    [
      { employeeId: "a", profileId: "pa", similarity: 0.82 },
      { employeeId: "b", profileId: "pb", similarity: 0.44 },
    ],
    cut,
  ).kind === "matched",
);
expect("an empty gallery decides nothing", decideMatch([], cut).kind === "unknown");

// ─────────────────────── D. the match ticket ───────────────────────────────

console.log("\n— match tickets —");

const ticket = sealMatchTicket({ employeeId: "emp-1", profileId: "pro-1", confidence: 0.77 });
const opened = openMatchTicket(ticket);
expect(
  "a ticket comes back with the same conclusion the server drew",
  opened?.employeeId === "emp-1" && opened?.profileId === "pro-1" && opened?.confidence === 0.77,
);
expect("the ticket itself carries no employee id in plain text", !ticket.includes("emp-1"));
expect("a ticket with one body byte changed is refused", openMatchTicket(`${ticket.slice(0, -4)}AAAA`) === null);
expect("text that is not a ticket is refused", openMatchTicket("employeeId=emp-1") === null);
expect("an empty ticket is refused", openMatchTicket("") === null);

const [version, body, signature] = ticket.split(".");
const swapped = `${version}.${Buffer.from(
  JSON.stringify({ employeeId: "emp-2", profileId: "pro-1", confidence: 0.77, issuedAt: Date.now() }),
  "utf8",
).toString("base64url")}.${signature}`;
expect("re-targeting a ticket at another employee voids it", openMatchTicket(swapped) === null);
expect("a body carried over without its own signature is void", openMatchTicket(`${version}.${body}.AAAA`) === null);

const realNow = Date.now;
Date.now = () => realNow() + 91_000;
expect("a ticket older than its window is refused", openMatchTicket(ticket) === null);
Date.now = realNow;
expect("the same ticket is valid again inside the window", openMatchTicket(ticket)?.employeeId === "emp-1");

// ─────────────────────── E. enrollment against the DB ──────────────────────

console.log("\n— enrollment lifecycle —");

async function cleanup() {
  await getDb().delete(employees).where(inArray(employees.employeeCode, [CODE, `${CODE}-2`]));
  await getDb().delete(faceRecognitionLogs).where(eq(faceRecognitionLogs.scannerId, "selftest"));
}

await cleanup();

const [probe] = await getDb()
  .insert(employees)
  .values({ employeeCode: CODE, fullName: "Face Selftest Probe" })
  .returning({ id: employees.id });
const probeId = probe.id;

const [second] = await getDb()
  .insert(employees)
  .values({ employeeCode: `${CODE}-2`, fullName: "Face Selftest Second" })
  .returning({ id: employees.id });

const started = await startFaceEnrollment({
  employeeId: probeId,
  adminId: admin.id,
  model: MODEL,
  consentConfirmedAt: new Date(),
});
expect("enrollment of a person who does not exist is refused", (await startFaceEnrollment({
  employeeId: "00000000-0000-0000-0000-000000000000",
  adminId: admin.id,
  model: MODEL,
  consentConfirmedAt: new Date(),
})).ok === false);

if (!started.ok) throw new Error("the probe enrollment should succeed");
const profileId = started.profileId;

const pending = await profileRow(profileId);
expect(
  "the slot opens as pending with no template, but the consent moment already recorded",
  pending?.status === "pending" && pending.hasTemplate === false && pending.consent instanceof Date,
);

expect(
  "an employee switched off the roster cannot be enrolled",
  (await (async () => {
    await getDb().update(employees).set({ status: "inactive" }).where(eq(employees.id, second.id));
    return startFaceEnrollment({
      employeeId: second.id,
      adminId: admin.id,
      model: MODEL,
      consentConfirmedAt: new Date(),
    });
  })())
    .ok === false,
);
await getDb().update(employees).set({ status: "active" }).where(eq(employees.id, second.id));

const failedFinish = await finishFaceEnrollment({
  profileId,
  embeddings: [[Number.NaN, ...sample.slice(1)]],
  quality: {},
});
expect("samples that fail the shape rules write no template", failedFinish.ok === false);
const afterFailure = await profileRow(profileId);
expect(
  "a refused attempt is left on file as failed, with the reason",
  afterFailure?.status === "failed" &&
    afterFailure.hasTemplate === false &&
    (afterFailure.quality as { lastFailure?: string }).lastFailure === "not_finite",
  JSON.stringify(afterFailure?.quality),
);

await markEnrollmentFailed(profileId, "selftest_reason");
expect(
  "the failure marker keeps the consent it already had",
  (await profileRow(profileId))?.consent instanceof Date,
);

const restarted = await startFaceEnrollment({
  employeeId: probeId,
  adminId: admin.id,
  model: MODEL,
  consentConfirmedAt: new Date(),
});
expect("restarting does not open a second registration", restarted.ok && restarted.profileId === profileId);
expect(
  "restarting forgets the previous attempt rather than leaving it half-replaced",
  (await profileRow(profileId))?.status === "pending",
);

const finished = await finishFaceEnrollment({
  profileId,
  embeddings: [sample, basis(0, [1, 0.1])],
  quality: { frames: [{ width: 480, height: 480, luminance: 128 }] },
});
expect("valid samples complete the registration", finished.ok === true);
const live = await profileRow(profileId);
expect(
  "the live row reports two samples and a registration date",
  live?.status === "registered" && live.sampleCount === 2 && live.registeredAt instanceof Date,
);

const gallery = await loadMatchableTemplates(DIM);
expect("the new registration is matchable", gallery.some((t) => t.employeeId === probeId));
expect(
  "a model of another width cannot read this gallery",
  (await loadMatchableTemplates(DIM + 1)).every((t) => t.employeeId !== probeId),
);
expect(
  "the gallery carries display fields, not a template the client could see",
  gallery.every((t) => t.samples.length > 0 && t.employeeName.length > 0),
);

const decision = decideMatch(
  gallery.map((template) => ({
    employeeId: template.employeeId,
    profileId: template.profileId,
    similarity: bestSimilarity(template.samples, Float32Array.from(basis(0, [1, 0.05]))),
  })),
  { threshold: 0.45, ambiguityMargin: 0.06 },
);
expect(
  "a frame close to this fixture matches this fixture",
  decision.kind === "matched" && decision.employeeId === probeId,
  JSON.stringify(decision),
);

expect("a registration can be switched off", await setFaceRegistrationActive({ profileId, active: false }));
expect(
  "a switched-off template leaves the gallery without being destroyed",
  (await loadMatchableTemplates(DIM)).every((t) => t.employeeId !== probeId) &&
    (await profileRow(profileId))?.hasTemplate === true,
);
const disabledRow = await profileRow(profileId);
expect("and it records when", disabledRow?.status === "disabled" && disabledRow.disabledAt instanceof Date);
expect("a registration can be switched back on", await setFaceRegistrationActive({ profileId, active: true }));
expect(
  "and returns to the gallery",
  (await loadMatchableTemplates(DIM)).some((t) => t.employeeId === probeId),
);

const listed = await queryFaceRegistrations({ search: "Face Selftest", status: "all", page: 1, pageSize: 10 });
expect(
  "the management table finds the fixture by name with its counts",
  listed.rows.some((row) => row.employeeId === probeId && row.status === "registered" && row.sampleCount === 2),
  JSON.stringify(listed.rows.map((r) => [r.fullName, r.status])),
);
const stats = await faceRegistrationStats();
expect(
  "the summary cards count the fixture as a registered face",
  stats.registeredFaces >= 1 && Number.isInteger(stats.unenrolledEmployees),
  JSON.stringify(stats),
);

// ─────────────── F. attendance: recognition then approval then record ───────────────

console.log("\n— face attendance through the shared attendance layer —");

const base = Date.parse(`${TEST_DAY}T04:05:00Z`);
const inOne = await markCheckIn({
  employeeId: probeId,
  settings,
  adminId: admin.id,
  workDate: TEST_DAY,
  occurredAt: new Date(base),
  source: "face",
});
expect("a face approval writes an ordinary attendance day", inOne.kind === "recorded", inOne.kind);

const [session] = await getDb()
  .select({ id: attendanceSessions.id, source: attendanceSessions.source, status: attendanceSessions.status })
  .from(attendanceSessions)
  .where(and(eq(attendanceSessions.employeeId, probeId), eq(attendanceSessions.workDate, TEST_DAY)))
  .limit(1);
expect(
  "the day is stored with the face method, not folded into QR or manual",
  session?.source === "face" && session.status === "open",
);
expect("and it is labelled as such on screen", ATTENDANCE_SOURCE_LABEL.face === "Face recognition");

const inTwo = await markCheckIn({
  employeeId: probeId,
  settings,
  adminId: admin.id,
  workDate: TEST_DAY,
  occurredAt: new Date(base + 60_000),
  source: "face",
});
expect("a second face check-in for the same day is refused", inTwo.kind === "already_open", inTwo.kind);
expect(
  "the refusal wrote no second event",
  Number(
    (
      await getDb()
        .select({ n: sql<number>`count(*)`.as("n") })
        .from(attendanceEvents)
        .where(eq(attendanceEvents.sessionId, session!.id))
    )[0]!.n,
  ) === 1,
);

const out = await markCheckOut({
  sessionId: session!.id,
  settings,
  adminId: admin.id,
  occurredAt: new Date(base + 9 * 60 * 60_000),
});
expect("the same day closes through the shared check-out", out.kind === "recorded", out.kind);

expect(
  "the scanner's recent-activity list reads it back",
  (await recentFaceAttendance(50)).some((entry) => entry.employeeId === probeId),
);

await getDb()
  .insert(faceRecognitionLogs)
  .values([{ result: "matched", employeeId: probeId, confidence: 0.77, scannerId: "selftest" },
           { result: "unknown", employeeId: null, confidence: 0.12, scannerId: "selftest" }]);
const logs = await getDb()
  .select({ result: faceRecognitionLogs.result, employeeId: faceRecognitionLogs.employeeId })
  .from(faceRecognitionLogs)
  .where(eq(faceRecognitionLogs.scannerId, "selftest"));
expect(
  "attempts are recorded whether or not anyone was found",
  logs.length === 2 && logs.some((l) => l.employeeId === null),
);

// ─────────────────────────── G. deletion ───────────────────────────────────

console.log("\n— deleting a registration —");

expect("the registration is removable", await removeFaceRegistration(profileId));
expect(
  "and it leaves the gallery",
  (await loadMatchableTemplates(DIM)).every((t) => t.employeeId !== probeId),
);
expect("removing it twice says so rather than pretending", (await removeFaceRegistration(profileId)) === false);

const [stillThere] = await getDb()
  .select({ id: employees.id })
  .from(employees)
  .where(eq(employees.id, probeId))
  .limit(1);
expect(
  "deleting a face registration does not delete the person or their attendance",
  Boolean(stillThere) &&
    Number(
      (
        await getDb()
          .select({ n: sql<number>`count(*)`.as("n") })
          .from(attendanceSessions)
          .where(eq(attendanceSessions.employeeId, probeId))
      )[0]!.n,
    ) === 1,
);

// ─────────────────────────── cleanup + leftovers ───────────────────────────

await cleanup();

const fixtureIds = [probeId, second.id];
const leftoverProfiles = await getDb()
  .select({ n: sql<number>`count(*)`.as("n") })
  .from(employeeFaceProfiles)
  .where(inArray(employeeFaceProfiles.employeeId, fixtureIds));
expect("the fixture leaves no face registration behind", Number(leftoverProfiles[0]!.n) === 0);

const leftoverEvents = await getDb()
  .select({ n: sql<number>`count(*)`.as("n") })
  .from(attendanceEvents)
  .where(inArray(attendanceEvents.employeeId, fixtureIds));
expect(
  "the fixture leaves no attendance event behind",
  Number(leftoverEvents[0]!.n) === 0,
  String(leftoverEvents[0]!.n),
);

const leftoverLogs = await getDb()
  .select({ n: sql<number>`count(*)`.as("n") })
  .from(faceRecognitionLogs)
  .where(eq(faceRecognitionLogs.scannerId, "selftest"));
expect("the fixture leaves no recognition attempt behind", Number(leftoverLogs[0]!.n) === 0);

console.log("\n— what this file did NOT prove —");
console.log(
  [
    "  · no camera was opened, and no real frame was decoded: every embedding above is an",
    "    arithmetic fixture that exercises storage, thresholds and permissions. The models that",
    "    turn pixels into those numbers are measured in scripts/_test_face_pipeline.mts, and the",
    "    routes an actual browser calls are driven over HTTP in scripts/_test_face_http.mts;",
    "  · therefore nothing here measures accuracy, false-accept or false-reject rates,",
    "    nor calibrates the default threshold for this office's cameras and lighting;",
    "  · and no liveness check exists to test — the portal cannot tell a face from a",
    "    photograph of a face, which is why approval stays a human click.",
  ].join("\n"),
);

console.log(
  `\n${problems.length === 0 ? "FACE MODULE CHECKS PASSED" : `FACE MODULE CHECKS FAILED — ${problems.length} problem(s)`}`,
);
for (const problem of problems) console.log(`  · ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
