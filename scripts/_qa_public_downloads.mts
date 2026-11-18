/**
 * The QR code and the ID card a visitor can take from a public profile page without an admin login.
 *
 * It runs against the live Neon branch and the HTTP routes of a server booted from the current
 * build (`PROBE_BASE_URL`, default `http://localhost:3111`), on a probe employee it creates and
 * deletes again — the run never rotates a credential belonging to a real person's printed card.
 *
 * No token is ever printed: the served PNG is compared against a reference the encoder builds from
 * the credential read out of the database, which proves what the file encodes without naming it.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.PROBE_BASE_URL ?? process.env.APP_URL;

const { eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, employees } = await import("@/db/schema");
const profiles = await import("@/server/profiles");
const {
  ensureQrCredential,
  getQrCredentialView,
  issueQrCredential,
  resolveScannedToken,
  revokeQrCredential,
} = await import("@/server/qr");
const { qrPng } = await import("@/lib/qr-art");
const { readQrPayload } = await import("@/lib/qr-secret");

const CODE = "ZZ-PUBLIC-DOWNLOADS";
const SLUG = "qa-public-downloads";

const problems: string[] = [];
function expect(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}

/** Route handlers answer a closed surface with a redirect to the page, never with an error page. */
async function raw(path: string) {
  const response = await fetch(`${BASE}${path}`, { redirect: "manual" });
  const body = response.status >= 300 ? new ArrayBuffer(0) : await response.arrayBuffer();
  return {
    status: response.status,
    location: response.headers.get("location") ?? "",
    type: response.headers.get("content-type") ?? "",
    cache: response.headers.get("cache-control") ?? "",
    disposition: response.headers.get("content-disposition") ?? "",
    bytes: Buffer.from(body),
  };
}

async function cleanup() {
  await getDb().delete(employees).where(eq(employees.employeeCode, CODE));
}

const [admin] = await getDb().select({ id: admins.id }).from(admins).limit(1);
if (!admin) throw new Error("No admin in the database — run npm run admin:create first.");

await cleanup();

const [probe] = await getDb()
  .insert(employees)
  .values({
    employeeCode: CODE,
    fullName: "Public Downloads Probe",
    designation: "QA probe",
  })
  .returning({ id: employees.id });

const probeId = probe.id;

try {
  await ensureQrCredential(probeId, admin.id);
  await profiles.saveProfileVisibility(probeId, admin.id, {
    displayName: true,
    photograph: true,
    designation: true,
    department: true,
    employeeCode: true,
    email: false,
    phone: false,
    attendance: false,
  });
  const published = await profiles.publishProfile(probeId);
  const tokenPath = new URL(published.url).pathname;
  const address = await profiles.setProfileAddress(probeId, admin.id, SLUG);
  const slugPath = `/employee/${SLUG}`;

  expect("the probe has a readable address", address.ok && address.slug === SLUG);
  expect("the probe has a private address too", tokenPath.startsWith("/p/"));

  const view = await getQrCredentialView(probeId);
  expect("the probe holds a live credential", view.state === "live" && view.payload !== null, view.state);
  const payload = view.payload!;
  const token = readQrPayload(payload) ?? "";

  // The reference is the same encoder, the same options, the payload read from the row: a byte match
  // says the public file carries the live credential and nothing else.
  const reference = await qrPng(payload);
  expect("the encoder answers identically twice over", reference.equals(await qrPng(payload)));
  expect(
    "a different payload would not have matched",
    !(await qrPng("skyward-attendance:v1:different-different-different-different-01")).equals(reference),
  );

  // ---------------------------------------------------------------- the readable address

  const png = await raw(`${slugPath}/qr`);
  expect("the readable address serves a PNG", png.status === 200 && png.type === "image/png", `${png.status} ${png.type}`);
  expect("the served PNG encodes the live credential", png.bytes.equals(reference));
  expect("the credential file is never cached", png.cache === "no-store", png.cache);
  expect("the file downloads, named after the code", png.disposition.includes(`attachment; filename="skyward-${CODE}-qr.png"`), png.disposition);

  const svg = await raw(`${slugPath}/qr?format=svg`);
  expect("the SVG variant answers", svg.status === 200 && svg.type.startsWith("image/svg+xml"), `${svg.status} ${svg.type}`);
  expect("the SVG is modules, not the token in text", !svg.bytes.toString().includes("skyward-attendance"));

  const card = await raw(`${slugPath}/card`);
  expect("the readable address serves the card PDF", card.status === 200 && card.type === "application/pdf", `${card.status} ${card.type}`);
  expect("the card body is a real PDF", card.bytes.subarray(0, 5).toString() === "%PDF-");
  expect("the card file is named after the code", card.disposition.includes(`skyward-${CODE}-card.pdf`), card.disposition);
  expect("the card is not cacheable either", card.cache === "no-store", card.cache);

  // ---------------------------------------------------------------- the private address

  const fromToken = await raw(`${tokenPath}/qr`);
  expect("the private address serves the same credential", fromToken.status === 200 && fromToken.bytes.equals(reference));
  const cardFromToken = await raw(`${tokenPath}/card`);
  expect("and the same card", cardFromToken.status === 200 && cardFromToken.bytes.subarray(0, 5).toString() === "%PDF-");

  // ---------------------------------------------------------------- what the page itself says

  const page = await fetch(`${BASE}${slugPath}`);
  const html = await page.text();
  expect("the page offers the code", html.includes("QR code (PNG)"));
  expect("the page offers the card", html.includes("Profile card (PDF)"));
  expect("the page says what the file really is", html.includes("live attendance credential"));
  expect("the page leaks no payload", !html.includes("skyward-attendance"));
  expect("the page leaks no token", token.length > 0 && !html.includes(token));

  // ---------------------------------------------------------------- revocation reaches every copy

  await revokeQrCredential(probeId, admin.id);

  for (const [entrance, path] of [
    ["readable", `${slugPath}/qr`],
    ["readable", `${slugPath}/card`],
    ["private", `${tokenPath}/qr`],
    ["private", `${tokenPath}/card`],
  ]) {
    const after = await raw(path);
    expect(`revoking stops the ${entrance} ${path.endsWith("card") ? "card" : "code"}`, after.status === 307 && after.bytes.byteLength === 0, String(after.status));
  }

  const barePage = await fetch(`${BASE}${slugPath}`);
  expect("a credential-less profile offers no download", !(await barePage.text()).includes("QR code (PNG)"));

  const reissued = await issueQrCredential(probeId, admin.id);
  const second = await getQrCredentialView(probeId);
  expect("issuing again reopens the downloads", reissued !== null && second.state === "live");
  expect("the new code is a different secret", second.payload !== payload);
  expect("the file that went out before is refused by the scanner", (await resolveScannedToken(payload)).kind === "revoked");
  expect("and the address now serves the new one", (await raw(`${slugPath}/qr`)).bytes.equals(await qrPng(second.payload!)));

  // ---------------------------------------------------------------- a closed page serves no files

  await profiles.unpublishProfile(probeId);
  expect("unpublishing closes the code", (await raw(`${slugPath}/qr`)).status === 307);
  expect("unpublishing closes the card", (await raw(`${slugPath}/card`)).status === 307);

  const nowhere = await raw("/employee/qa-no-such-person/qr");
  expect("an unknown address is redirected, not answered", nowhere.status === 307 && nowhere.bytes.byteLength === 0, String(nowhere.status));
  const badToken = await raw("/p/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN01234/card");
  expect("a mistyped token never reaches the table", badToken.status === 307);
} finally {
  await cleanup();
  console.log("probe employee removed; no public profile, slug, credential or link left behind");
}

if (problems.length > 0) {
  console.error("PUBLIC DOWNLOAD CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("PUBLIC DOWNLOAD CHECKS PASSED");
