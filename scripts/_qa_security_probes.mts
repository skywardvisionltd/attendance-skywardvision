/**
 * Final phase, tasks 3 and 12: the probes a reviewer would run from outside. Every question is asked
 * of the running application over real HTTP and against the real Neon branch — headers, cookie
 * handling, token entropy, revocation, privacy of hidden records and injection attempts.
 *
 * It creates no records. The state round-trips (unpublish then publish one profile, disable then
 * enable the directory) put the same status and the same working address back, because both helpers
 * reuse the existing link instead of minting a new one. The one thing that does not come back is an
 * address this probe deliberately revokes; the harness republishes the profile on a fresh link and
 * prints that fact at the end.
 *
 * Run: NODE_OPTIONS="--conditions=react-server" node ./node_modules/tsx/dist/cli.mjs scripts/_qa_security_probes.mts
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const BASE = process.env.APP_URL ?? "http://localhost:3111";
// The public-url helper reads this when there is no request to take the host from.
process.env.APP_URL = BASE;

const { createHash, createHmac, randomBytes, randomUUID } = await import("node:crypto");
const { asc, eq, inArray, sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const {
  admins,
  directorySettings,
  employees,
  employeePublicProfiles,
  qrCredentials,
  shareTokens,
} = await import("@/db/schema");
const qrSecret = await import("@/lib/qr-secret");
const shareSecret = await import("@/lib/share-secret");
const throttle = await import("@/lib/login-throttle");
const profiles = await import("@/server/profiles");
const directory = await import("@/server/directory");
const publicProfile = await import("@/server/public-profile");
const qr = await import("@/server/qr");

const authSecret: string = process.env.AUTH_SECRET ?? "";
if (!authSecret) throw new Error("AUTH_SECRET is missing from .env.local");

const problems: string[] = [];
function expect(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(`${label}${detail ? ` (${detail})` : ""}`);
}

/** The sealed copy of one link row, so the probe can open an address the database only hashes. */
async function sealedOfShareToken(id: string) {
  const [row] = await getDb()
    .select({
      ciphertext: shareTokens.tokenCiphertext,
      iv: shareTokens.tokenIv,
      tag: shareTokens.tokenTag,
    })
    .from(shareTokens)
    .where(eq(shareTokens.id, id))
    .limit(1);
  if (!row) throw new Error(`share token ${id} has no row`);
  return row;
}

async function tokenOfShareToken(id: string): Promise<string> {
  return shareSecret.openShareToken(await sealedOfShareToken(id));
}

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion, hash: admins.passwordHash })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No administrator in the database.");

/** The same seal `createSession` produces: base64url payload, then the HMAC of that payload. */
function sessionCookie(minutes = 10, version = admin.ver, adminId = admin.id): string {
  const body = Buffer.from(
    JSON.stringify({ adminId, expiresAt: Date.now() + minutes * 60_000, ver: version }),
  ).toString("base64url");
  return `sv_session=${body}.${createHmac("sha256", authSecret).update(body).digest("base64url")}`;
}

const auth = { Cookie: sessionCookie() };

async function read(path: string, headers: Record<string, string> = auth) {
  const response = await fetch(`${BASE}${path}`, { headers, redirect: "manual" });
  return {
    code: response.status,
    text: await response.text(),
    headers: Object.fromEntries(response.headers),
  };
}

/** Strings that only ever appear in authenticated admin output. */
const LEAKY = /employee_code|Check-in recorded|duration_seconds|Skyward Vision Administrator|password_hash/;

/**
 * The markers above are prose, so a real roster value is the second detector: one name off the
 * employee table is admin data that must never reach a page the visitor is not authorised to read.
 * Without it the cookie probes below would be asserting against a pattern nothing can ever match.
 * The roster's default sort is by name, so the first name in that order is on the first page.
 */
const [rosterSample] = await getDb()
  .select({ fullName: employees.fullName })
  .from(employees)
  .orderBy(asc(employees.fullName))
  .limit(1);
const sampleName = rosterSample?.fullName ?? "";
const reveals = (text: string) => LEAKY.test(text) || (sampleName.length > 0 && text.includes(sampleName));

/**
 * A closed share link is answered inside the page rather than with a 404 — see the comment on
 * `PublicProfilePage` — so these probes ask what a visitor can actually read, not what the status
 * line says. The sentence must be there and the person's own fields must not be.
 */
const CLOSED = "This link no longer opens";
function expectClosed(label: string, page: { code: number; text: string }, secretWords: string[]) {
  const echoed = secretWords.filter((word) => word.length > 2 && page.text.includes(word));
  expect(label, page.text.includes(CLOSED) && echoed.length === 0, `status ${page.code}, echoed ${echoed.join(", ")}`);
}

// ------------------------------------------------------ 3G: what every response carries
const login = await read("/login", {});
const H = login.headers;
const csp = H["content-security-policy"] ?? "";
expect("CSP is present", csp.length > 0, `headers: ${Object.keys(H).join(", ")}`);
expect(
  "CSP forbids foreign origins, objects and framing",
  ["default-src 'self'", "object-src 'none'", "frame-ancestors 'self'", "form-action 'self'", "base-uri 'self'", "connect-src 'self'"].every(
    (needle) => csp.includes(needle),
  ),
  csp.slice(0, 200),
);
expect(
  "no eval outside development",
  !csp.includes("'unsafe-eval'") || process.env.NODE_ENV !== "production",
  csp,
);
expect("sniffing is refused", H["x-content-type-options"] === "nosniff", String(H["x-content-type-options"]));
expect("referrer is same-origin", H["referrer-policy"] === "same-origin", String(H["referrer-policy"]));
expect("framing is refused for old browsers too", H["x-frame-options"] === "SAMEORIGIN", String(H["x-frame-options"]));
expect("shared pages ask search engines to stay out", (H["x-robots-tag"] ?? "").includes("noindex"), String(H["x-robots-tag"]));
expect(
  "only the camera stays available to the scanner",
  (H["permissions-policy"] ?? "").includes("camera=(self)") &&
    (H["permissions-policy"] ?? "").includes("microphone=()") &&
    (H["permissions-policy"] ?? "").includes("geolocation=()"),
  String(H["permissions-policy"]),
);
expect(
  "no cross-origin embedding of these documents",
  (H["cross-origin-opener-policy"] ?? "").includes("same-origin"),
  String(H["cross-origin-opener-policy"]),
);
expect("documents are not kept in a shared browser", (H["cache-control"] ?? "").includes("no-store"), String(H["cache-control"]));

const httpsProbe = await read("/login", { "x-forwarded-proto": "https" });
expect(
  "HSTS is carried on a secure-scheme request",
  (httpsProbe.headers["strict-transport-security"] ?? "").includes("max-age=31536000"),
  String(httpsProbe.headers["strict-transport-security"]),
);

// ------------------------------------------------------ 3A: how a session is made and broken
expect(
  "the stored password is a recognised KDF envelope",
  /^\$argon2(id|2i|13)\$|^scrypt\$/.test(admin.hash),
  admin.hash.slice(0, 14),
);
expect("the stored hash holds no guessable password", admin.hash.length > 32 && !/password|admin123|123456/i.test(admin.hash));

const forged = `sv_session=${Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 600_000, ver: admin.ver }),
).toString("base64url")}.${createHmac("sha256", "the-wrong-secret").update("x").digest("base64url")}`;
const forgedPage = await read("/dashboard/employees", { Cookie: forged });
expect("a cookie signed with another secret opens nothing", !reveals(forgedPage.text), `status ${forgedPage.code}`);

const [sealBody, sealTag] = sessionCookie().split(".");
const tampered = `sv_session=${sealBody.slice(0, -2)}xx.${sealTag}`;
const tamperedPage = await read("/dashboard", { Cookie: tampered });
expect("editing the payload after the seal opens nothing", !reveals(tamperedPage.text), `status ${tamperedPage.code}`);

const ghostPage = await read("/dashboard", { Cookie: sessionCookie(10, admin.ver, randomUUID()) });
expect("a cookie naming an admin who does not exist opens nothing", !reveals(ghostPage.text), `status ${ghostPage.code}`);

const expired = await read("/dashboard/reports", { Cookie: sessionCookie(-5) });
expect("an expired cookie opens nothing", !reveals(expired.text), `status ${expired.code}`);

const staleVersion = await read("/dashboard/employees", { Cookie: sessionCookie(10, admin.ver + 7) });
expect("a cookie issued before a credential change opens nothing", !reveals(staleVersion.text), `status ${staleVersion.code}`);

const unsigned = await read("/dashboard", { Cookie: "sv_session=not-a-seal" });
expect("a malformed cookie opens nothing", !reveals(unsigned.text), `status ${unsigned.code}`);

const crossAdmin = createHash("sha256").update(admin.id).digest("base64url");
const swapped = await read("/dashboard", { Cookie: `sv_session=${crossAdmin}.${crossAdmin}` });
expect("a hash of a real id is not a session", !reveals(swapped.text), `status ${swapped.code}`);

// Calibration for every probe above: the same detector must fire on a page the seal does open.
if (sampleName) {
  const live = await read("/dashboard/employees");
  expect("a correctly sealed cookie does open the roster", reveals(live.text), `status ${live.code}`);
} else {
  console.log("skip  no employee on the branch, so the cookie probes have no calibration value");
}

// Failed sign-ins are counted, blocked, and eventually forgotten.
const t0 = Date.now();
const key = `probe:${randomBytes(4).toString("hex")}`;
expect("a fresh key is not blocked", throttle.retryAfterMs(key, t0) === 0);
for (let i = 1; i <= 4; i += 1) throttle.recordFailedAttempt(key, t0);
expect("four failures are not yet a block", throttle.retryAfterMs(key, t0) === 0, `${throttle.retryAfterMs(key, t0)}ms`);
throttle.recordFailedAttempt(key, t0);
expect("the fifth failure blocks further attempts", throttle.retryAfterMs(key, t0) > 0, `${throttle.retryAfterMs(key, t0)}ms`);
expect(
  "the wait is reported coarsely",
  throttle.formatRetryAfter(throttle.retryAfterMs(key, t0)).includes("minute"),
  throttle.formatRetryAfter(throttle.retryAfterMs(key, t0)),
);
expect("the block lifts once its window has passed", throttle.retryAfterMs(key, t0 + 16 * 60_000) === 0);
throttle.clearAttempts(key);
expect("a successful sign-in clears the counter", throttle.retryAfterMs(key, t0) === 0);

// ------------------------------------------------------ 3B: every sensitive read is authorised
const ADMIN_READS = [
  "/dashboard",
  "/dashboard/employees",
  "/dashboard/employees/new",
  "/dashboard/attendance",
  "/dashboard/reports",
  "/dashboard/directory",
  "/dashboard/public-profiles",
  "/dashboard/settings",
  "/dashboard/settings/account",
  "/dashboard/scanner",
  "/dashboard/face-scanner",
  "/dashboard/face-scanner/faces",
  "/dashboard/face-scanner/faces/new",
  "/api/employees/search?q=SV",
];
for (const path of ADMIN_READS) {
  const anonymous = await fetch(`${BASE}${path}`, { redirect: "manual" });
  const anonymousBody = await anonymous.text();
  expect(
    `anonymous cannot read ${path}`,
    anonymous.status >= 300 || !reveals(anonymousBody),
    `status ${anonymous.status}, leaky ${reveals(anonymousBody)}`,
  );

  const forgedResponse = await fetch(`${BASE}${path}`, { headers: { Cookie: forged }, redirect: "manual" });
  const forgedBody = await forgedResponse.text();
  expect(
    `a forged cookie cannot read ${path}`,
    forgedResponse.status >= 300 || !reveals(forgedBody),
    `status ${forgedResponse.status}, leaky ${reveals(forgedBody)}`,
  );
}

// ------------------------------------------- path and query parameters are parsed, never joined
const clean = await read("/dashboard/employees/00000000-0000-4000-8000-000000000000");
expect("an unknown employee id is a page, not a crash", clean.code < 500, `status ${clean.code}`);
for (const nasty of ["%27%20or%201%3D1", "..%2F..%2Fetc%2Fpasswd", "00000000-0000-4000-8000-000000000000%20;drop"]) {
  const probe = await read(`/dashboard/employees/${nasty}`);
  expect(`a hostile path segment ${nasty} is not a 500`, probe.code < 500, `status ${probe.code}`);
}
for (const nasty of ["1%20or%201%3D1", "%2527%2520OR%25201%3D1", "%3Cscript%3E", "99999999999999999999"]) {
  const probe = await read(`/dashboard/employees?q=${nasty}&page=${nasty}`);
  expect(`a hostile query value ${nasty} still renders the roster`, probe.code < 500, `status ${probe.code}`);
}

// ------------------------------------------------------ 3C + 3D: privacy of people who are hidden
const [retired] = await getDb()
  .select({ id: employees.id, fullName: employees.fullName })
  .from(employees)
  .where(eq(employees.status, "inactive"))
  .limit(1);

if (retired) {
  const entries = await directory.listDirectoryEntries({}, 500);
  expect(
    "the directory service never returns a retired employee",
    !entries.some((entry) => entry.employeeId === retired.id),
    `${entries.length} entries`,
  );
  const searched = await directory.listDirectoryEntries({ search: retired.fullName.split(" ")[0] }, 500);
  expect("directory search cannot reach a retired employee", !searched.some((entry) => entry.employeeId === retired.id));

  const roster = await getDb()
    .select({ listed: employeePublicProfiles.directoryListing, status: employeePublicProfiles.status })
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, retired.id));
  expect(
    "a retired employee is either not listed or not published",
    roster.every((row) => !row.listed || row.status !== "published"),
    JSON.stringify(roster),
  );
} else {
  console.log("skip  no retired employee to hide");
}

const published = await getDb()
  .select({
    id: employeePublicProfiles.id,
    employeeId: employeePublicProfiles.employeeId,
    tokenId: employeePublicProfiles.activeTokenId,
    visibility: employeePublicProfiles.visibility,
  })
  .from(employeePublicProfiles)
  .where(eq(employeePublicProfiles.status, "published"));

for (const row of published) {
  const view = await publicProfile.readPublicProfile(row.id);
  const visibility = profiles.normaliseVisibility(row.visibility);
  const serialised = JSON.stringify(view ?? null);
  // employeeCode, email and phone are approvable fields; each is allowed through only when the
  // stored visibility says so. Columns the DTO must never carry at all are listed separately.
  expect(
    `profile ${row.id.slice(0, 8)} DTO carries no private column`,
    view !== null &&
      (visibility.employeeCode || view.employeeCode === null) &&
      (visibility.email || view.email === null) &&
      (visibility.phone || view.phone === null) &&
      !/"(passwordHash|address|emergencyContact|notes|tokenHash)"/i.test(serialised),
    serialised.slice(0, 140),
  );
}

const hiddenProfiles = await getDb()
  .select({
    id: employeePublicProfiles.id,
    status: employeePublicProfiles.status,
    tokenId: employeePublicProfiles.activeTokenId,
  })
  .from(employeePublicProfiles)
  .where(inArray(employeePublicProfiles.status, ["draft", "revoked"]))
  .limit(3);
for (const row of hiddenProfiles) {
  if (!row.tokenId) continue;
  const page = await read(`/p/${await tokenOfShareToken(row.tokenId)}`, {});
  expect(
    `a ${row.status} profile does not answer at its own address`,
    page.code !== 200 || page.text.includes(CLOSED),
    `status ${page.code}`,
  );
}

// ------------------------------------------- 3E: tokens are random, hashed, sealed separately
const credentialRows = await getDb()
  .select({
    hash: qrCredentials.tokenHash,
    ciphertext: qrCredentials.tokenCiphertext,
    iv: qrCredentials.tokenIv,
    tag: qrCredentials.tokenTag,
  })
  .from(qrCredentials)
  .limit(10);
expect("there are credentials to inspect", credentialRows.length > 0);

for (const row of credentialRows) {
  const token = qrSecret.openQrToken({ ciphertext: row.ciphertext, iv: row.iv, tag: row.tag });
  expect("a stored credential is 192 bits of base64url or better", /^[A-Za-z0-9_-]{32,43}$/.test(token), `length ${token.length}`);
  expect(
    "the credential table holds a hash and a sealed copy, never the secret",
    row.hash === qrSecret.hashQrToken(token) && !row.ciphertext.includes(token),
    row.hash.slice(0, 12),
  );
}

const identities = await getDb()
  .select({ employeeCode: employees.employeeCode, fullName: employees.fullName })
  .from(employees)
  .limit(50);
const shareRows = await getDb()
  .select({ id: shareTokens.id, hash: shareTokens.tokenHash, kind: shareTokens.kind })
  .from(shareTokens)
  .limit(20);
expect("there are links to inspect", shareRows.length > 0);

for (const row of shareRows) {
  const token = await tokenOfShareToken(row.id);
  expect("a share link carries 256 bits", token.length === 43 && shareSecret.isShareToken(token), `length ${token.length}`);
  expect(`link ${row.id.slice(0, 8)} is stored as a hash`, row.hash === shareSecret.hashShareToken(token));
  expect(
    "a link is not built from a code, a name or an id",
    !token.includes(row.id) &&
      !identities.some((employee) => token.includes(employee.employeeCode) || token.includes(employee.fullName.toLowerCase())),
    token.slice(0, 8),
  );
}

const samples = new Set(Array.from({ length: 200 }, () => qrSecret.generateQrToken()));
expect("two hundred fresh credentials are all different", samples.size === 200, `${samples.size} unique`);
expect("a fresh credential is 256 bits", [...samples].every((token) => token.length === 43));
expect(
  "the credential key and the link key are separate secrets",
  Boolean(process.env.QR_CREDENTIAL_KEY) &&
    Boolean(process.env.SHARE_TOKEN_KEY) &&
    process.env.QR_CREDENTIAL_KEY !== process.env.SHARE_TOKEN_KEY,
);

if (published[0]?.tokenId) {
  const profileToken = await tokenOfShareToken(published[0].tokenId);
  const resolution = await qr.resolveScannedToken(qrSecret.buildQrPayload(profileToken));
  expect("a profile address cannot check anybody in", resolution.kind === "unknown", JSON.stringify(resolution));
}
const unknownScan = await qr.resolveScannedToken(qrSecret.buildQrPayload(qrSecret.generateQrToken()));
expect("a random credential string resolves to nothing", unknownScan.kind === "unknown", JSON.stringify(unknownScan));
expect("a foreign QR payload is refused before it is queried", qrSecret.readQrPayload("https://example.com/p/abc") === null);
expect("a truncated credential is refused", qrSecret.readQrPayload(qrSecret.buildQrPayload("short")) === null);

// ------------------------------------- 3E: revocation and unpublishing take effect per request
let revokedAddress = "";
if (published[0]?.tokenId) {
  const token = await tokenOfShareToken(published[0].tokenId);
  const employeeId = published[0].employeeId;
  const [person] = await getDb()
    .select({ fullName: employees.fullName, employeeCode: employees.employeeCode })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  const view = await publicProfile.readPublicProfile(published[0].id);
  const words = [person?.fullName ?? "", view?.employeeCode ?? "", view?.designation ?? ""].filter(
    (word) => word.length > 2,
  );

  const beforeOpen = await read(`/p/${token}`, {});
  expect(
    "a published profile link opens with its approved fields",
    beforeOpen.code === 200 && !beforeOpen.text.includes(CLOSED) && Boolean(view),
    `status ${beforeOpen.code}`,
  );
  if (person?.fullName) {
    expect(
      "the open page shows what the admin approved (so the closed-page checks below mean something)",
      view?.displayName === null || beforeOpen.text.includes(person.fullName),
      `approved name visibility ${view?.displayName}`,
    );
  }

  await profiles.unpublishProfile(employeeId);
  expectClosed("unpublishing stops the very next request", await read(`/p/${token}`, {}), words);

  const republished = await profiles.publishProfile(employeeId);
  const afterRepublish = await read(`/p/${token}`, {});
  expect(
    "publishing again reopens the address it already had",
    afterRepublish.code === 200 && !afterRepublish.text.includes(CLOSED) && republished.url.endsWith(token),
    `${republished.url.slice(-12)} / status ${afterRepublish.code}`,
  );

  await profiles.revokeProfileLink(employeeId);
  revokedAddress = token;
  expectClosed("a revoked link stops opening on the next request", await read(`/p/${token}`, {}), words);

  const restored = await profiles.publishProfile(employeeId);
  const freshToken = restored.url.replace(`${BASE}/p/`, "");
  const reopened = await read(`/p/${freshToken}`, {});
  expect(
    "republishing after a revocation works at a brand-new address",
    reopened.code === 200 && !reopened.text.includes(CLOSED) && freshToken !== token,
    `status ${reopened.code}`,
  );
  expectClosed("the revoked address stays dead afterwards", await read(`/p/${token}`, {}), words);
}

const [dir] = await getDb().select().from(directorySettings).limit(1);
if (dir?.enabled && dir.activeTokenId) {
  const dirToken = await tokenOfShareToken(dir.activeTokenId);
  const directoryHref = `${BASE}/directory/${dirToken}`;
  const listedNames = (await directory.listDirectoryEntries({}, 50)).map((entry) => entry.displayName).filter((name): name is string => Boolean(name));

  const openBefore = await read(`/directory/${dirToken}`, {});
  expect(
    "the open directory answers with its listed people",
    openBefore.code === 200 && !openBefore.text.includes(CLOSED),
    `status ${openBefore.code}`,
  );

  await directory.disableDirectory();
  expectClosed("closing the directory stops the next request", await read(`/directory/${dirToken}`, {}), listedNames);

  const again = await directory.enableDirectory();
  const openAfter = await read(`/directory/${dirToken}`, {});
  expect(
    "reopening reuses the same address, so the printed link still works",
    openAfter.code === 200 && !openAfter.text.includes(CLOSED) && again.url === directoryHref,
    `${again.url} / status ${openAfter.code}`,
  );
} else {
  console.log("skip  the directory is closed, so there is nothing to disable");
}

// --------------------------------------------- 3G: injection attempts through the query string
const INJECTIONS = [
  "'; drop table \"employees\"; --",
  "1 or 1=1",
  "<script>alert(1)</script>",
  "javascript:alert(1)",
  "' UNION SELECT token_hash FROM share_tokens --",
  "../../../../etc/passwd",
  "{{7*7}}",
  "$({curl evil})",
];
const secretHashes = [...shareRows.map((row) => row.hash), ...credentialRows.map((row) => row.hash)];
for (const attack of INJECTIONS) {
  const probe = await read(`/dashboard/reports?q=${encodeURIComponent(attack)}`, auth);
  // Echoing the typed value back is fine — it arrives escaped. What must never happen is live
  // markup, or a read that hands back a token hash the injected SQL was reaching for.
  const lifted = secretHashes.find((hash) => probe.text.includes(hash));
  expect(
    `the reports screen survives ${JSON.stringify(attack)}`,
    probe.code < 500 &&
      !probe.text.includes("<script>alert(1)</script>") &&
      !probe.text.includes('href="javascript:') &&
      !lifted,
    `status ${probe.code}, lifted ${String(lifted).slice(0, 12)}`,
  );

  const rosterProbe = await read(`/api/employees/search?q=${encodeURIComponent(attack)}`);
  expect(
    `the roster lookup survives ${JSON.stringify(attack)}`,
    rosterProbe.code < 500 && !rosterProbe.text.includes("<script>"),
    `status ${rosterProbe.code}`,
  );
}
const stillThere = await getDb().select({ value: sql<number>`count(*)::int` }).from(employees);
expect("the roster still has its people after the injection probes", Number(stillThere[0]?.value ?? 0) > 0);
const tableCount = await getDb().execute(sql`select count(*)::int as n from information_schema.tables where table_schema = 'public'`);
const tables = Number((tableCount as unknown as { rows: Array<{ n: number }> }).rows[0]?.n ?? 0);
expect("every table is still there", tables >= 10, String(tables));

// ------------------------------- 5 + 3G: nothing secret ever rides along in a page payload
const banned = [
  process.env.DATABASE_URL ?? "",
  process.env.DATABASE_URL_UNPOOLED ?? "",
  process.env.QR_CREDENTIAL_KEY ?? "",
  process.env.SHARE_TOKEN_KEY ?? "",
  process.env.AUTH_SECRET ?? "",
  "scrypt$",
  "$argon2",
].filter((value) => value.length > 8);

const PAGES: Array<[string, Record<string, string>]> = [
  ["/dashboard/employees", auth],
  ["/dashboard/reports", auth],
  ["/login", {}],
];
for (const [path, headers] of PAGES) {
  const page = await read(path, headers);
  const hit = banned.find((value) => page.text.includes(value));
  expect(`no credential material in ${path}`, !hit, String(hit).slice(0, 16));
}
if (published[0]?.tokenId) {
  const page = await read(`/p/${await tokenOfShareToken(published[0].tokenId)}`, {});
  const hit = banned.find((value) => page.text.includes(value));
  expect("no credential material on a public profile page", !hit, String(hit).slice(0, 16));
  expect("a public page names no private column", !/employee_code|password_hash|emergency_contact/i.test(page.text), `status ${page.code}`);
}

// The revoked address is the one thing this run does not hand back, so print it rather than leave
// the operator guessing why that link stopped opening.
console.log(`\n${problems.length === 0 ? "PASS" : "FAIL"} — ${problems.length} problem(s)`);
for (const problem of problems) console.log(`  · ${problem}`);
if (revokedAddress) {
  console.log(`note  this run revoked /p/${revokedAddress.slice(0, 8)}… and republished that profile on a new address.`);
}
process.exit(problems.length === 0 ? 0 : 1);
