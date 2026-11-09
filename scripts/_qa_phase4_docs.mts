/**
 * Phase 4, task 5: the printed artefacts. Card, profile and public attendance PDFs are fetched over
 * HTTP from the dev server, unpacked, and read as text — so every assertion below is about bytes a
 * person can actually hand to somebody else.
 *
 * Share addresses never appear in the console. The teardown at the end puts the probe employee back
 * exactly as the harness found them.
 */
import { config as loadEnv } from "dotenv";
import { inflateRawSync, inflateSync, unzipSync } from "node:zlib";

loadEnv({ path: ".env.local" });

const { createHmac } = await import("node:crypto");
const { asc, eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceSessions, employees } = await import("@/db/schema");
const profiles = await import("@/server/profiles");
const { DEFAULT_PROFILE_VISIBILITY } = await import("@/server/validation");

process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is missing from .env.local");

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No administrator in the database.");

const body = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 900_000, ver: admin.ver }),
).toString("base64url");
const cookie = `sv_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

type Reply = { code: number; type: string; disposition: string; location: string; bytes: Buffer; text: string };

async function get(path: string, signed = true): Promise<Reply> {
  const response = await fetch(`${BASE}${path}`, {
    headers: signed ? { Cookie: cookie } : {},
    redirect: "manual",
  });
  const buffer = Buffer.from(await response.arrayBuffer());

  return {
    code: response.status,
    type: response.headers.get("content-type") ?? "",
    disposition: response.headers.get("content-disposition") ?? "",
    location: response.headers.get("location") ?? "",
    bytes: buffer,
    text: pdfText(buffer),
  };
}

/**
 * pdfkit compresses each content stream, and shows text as `(literal) Tj`, `<hex> Tj` or
 * `[(a)<4142>…] TJ`, so a PDF's words are only visible after inflating and decoding them. This
 * collects that text — enough to prove what a printed page says without a PDF reader.
 */
function pdfText(buffer: Buffer): string {
  if (!buffer.subarray(0, 5).toString("latin1").includes("%PDF-")) return "";

  // Reading as latin1 keeps every byte addressable, so offsets line up with the buffer itself.
  const pdf = buffer.toString("latin1");
  const ends = [...pdf.matchAll(/endstream/g)].map((match) => match.index);
  const runs: string[] = [];

  for (const match of pdf.matchAll(/(?<!end)stream\r?\n/g)) {
    const content = inflate(pdf, match.index + match[0].length, ends);
    if (content === null) continue;

    for (const [, literal, hex, array] of content.matchAll(
      /\(((?:\\.|[^\\()])*)\)\s*Tj|<([0-9A-Fa-f]+)>\s*Tj|\[([^\]]*)\]\s*TJ/g,
    )) {
      if (literal !== undefined) runs.push(unescape(literal));
      else if (hex !== undefined) runs.push(Buffer.from(hex, "hex").toString("latin1"));
      else if (array !== undefined) {
        const parts: string[] = [];
        for (const [, piece, pieceHex] of array.matchAll(/\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f]+)>/g)) {
          parts.push(piece !== undefined ? unescape(piece) : Buffer.from(pieceHex!, "hex").toString("latin1"));
        }
        runs.push(parts.join(""));
      }
    }
  }

  return runs.join("\n");
}

function unescape(literal: string): string {
  return literal.replace(/\\([()\\])/g, "$1");
}

/**
 * Walk the candidate stream ends in order and return the first that inflates. A compressed body can
 * contain the literal bytes `endstream`, so the earliest offset is not always the real one; an
 * object that inflates as nothing is a stream with no text in it, and returns null either way.
 */
function inflate(pdf: string, start: number, ends: number[]): string | null {
  for (const stop of ends.filter((offset) => offset > start)) {
    const bytes = Buffer.from(pdf.slice(start, stop).replace(/\r?\n$/, ""), "latin1");
    for (const unzip of [inflateSync, inflateRawSync, unzipSync]) {
      try {
        return unzip(bytes).toString("latin1");
      } catch {
        // Wrong offset, wrong wrapper, or an image rather than text — try the next one.
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------- arrange

const staff = await getDb()
  .select({
    id: employees.id,
    name: employees.fullName,
    code: employees.employeeCode,
    email: employees.email,
    phone: employees.phone,
    status: employees.status,
    session: attendanceSessions.id,
  })
  .from(employees)
  .leftJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id));

const subjectRow =
  staff.find((row) => row.status === "active" && row.session !== null) ??
  staff.find((row) => row.status === "active");
if (!subjectRow) throw new Error("No active employee to print.");

const subject = subjectRow;
console.log(`subject: ${subject.name}`);

await profiles.saveProfileVisibility(subject.id, admin.id, {
  ...DEFAULT_PROFILE_VISIBILITY,
  attendance: true,
});
const published = await profiles.publishProfile(subject.id);

const token = new URL(published.url).pathname.split("/").pop() ?? "";

// ---------------------------------------------------------------- the card

// This suite borrows a live employee rather than a fixture, so the card-profile switch is set to the
// state the section below expects instead of being assumed from whatever an earlier run or the admin
// screen left behind; the original value is put back at teardown.
const cardQrWasOn = (await profiles.peekProfileAdminView(subject.id))?.cardProfileQr === true;
await profiles.setCardProfileQr(subject.id, admin.id, false);

const card = await get(`/dashboard/employees/${subject.id}/card-export`);
expect("card export answers a PDF", card.code === 200 && card.type.startsWith("application/pdf"));
expect("card arrives as an attachment", /filename="skyward-[^"]*card\.pdf"/.test(card.disposition));
expect("card is a real file", card.bytes.length > 4_000);
expect("card names the employee", card.text.includes(subject.name));
expect("card carries the employee code", card.text.includes(subject.code));
expect("card leaves the employment status to the admin record", !/ACTIVE|INACTIVE/.test(card.text));
expect("card prints the field labels whole", card.text.includes("DESIGNATION") && card.text.includes("DEPARTMENT"));
expect("card is a single page", (card.bytes.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length === 1);

const cardTrim = card.bytes.toString("latin1").match(/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\]/);
expect(
  "card is sized like a CR80 sheet",
  Boolean(cardTrim) && Math.abs(Number(cardTrim![1]) - 153.1) < 0.5 && Math.abs(Number(cardTrim![2]) - 242.7) < 0.5,
);

expect(
  "card never prints the share address",
  !card.text.includes(token) && !card.text.includes("/p/"),
);

const unsigned = await get(`/dashboard/employees/${subject.id}/card-export`, false);
expect("a signed-out card request does not answer a PDF", unsigned.code !== 200);

// ---------------------------------------------------------------- profile documents

const internal = await get(`/dashboard/employees/${subject.id}/profile-export?scope=internal`);
expect("internal profile document answers a PDF", internal.code === 200 && internal.type.startsWith("application/pdf"));
expect("internal document names the employee", internal.text.includes(subject.name));
expect("internal document is labelled internal", internal.text.includes("Internal record"));
expect("internal document carries the employee code", internal.text.includes(subject.code));
expect("internal document stamps one generation time", /Generated \d\d \w\w\w \d{4}, \d\d:\d\d\b/.test(internal.text));
expect("internal document reports the public profile state", internal.text.includes("Public profile"));

if (subject.email) {
  expect("internal document carries the contact detail", internal.text.includes(subject.email));
}

const publicDoc = await get(`/dashboard/employees/${subject.id}/profile-export?scope=public`);
expect("public profile document answers a PDF", publicDoc.code === 200 && publicDoc.type.startsWith("application/pdf"));
expect("public document is labelled public", publicDoc.text.includes("Public record"));
expect("public document carries the approved employee code", publicDoc.text.includes(subject.code));

if (subject.email) {
  expect("public document hides the email", !publicDoc.text.includes(subject.email));
}
if (subject.phone) {
  expect("public document hides the phone", !publicDoc.text.includes(subject.phone));
}

const badScope = await get(`/dashboard/employees/${subject.id}/profile-export?scope=everything`);
expect("an unknown scope is refused", badScope.code === 400);

const missing = await get(`/dashboard/employees/00000000-0000-4000-8000-000000000000/profile-export`);
expect("an unknown employee answers nothing", missing.code === 404);

// ---------------------------------------------------------------- the profile code on the card

const qrFor = async (kind: string) => {
  const response = await fetch(`${BASE}/api/employees/${subject.id}/qr?format=svg&kind=${kind}`, {
    headers: { Cookie: cookie },
  });
  return { code: response.status, type: response.headers.get("content-type") ?? "", svg: await response.text() };
};

const profileQr = await qrFor("profile");
expect("profile code refuses while the switch is off", profileQr.code === 409);

await profiles.setCardProfileQr(subject.id, admin.id, true);
const onCard = await qrFor("profile");
expect("switching it on draws a profile code", onCard.code === 200 && onCard.type.includes("svg"));
expect("the code is an image, not the address", !onCard.svg.includes(BASE));

const credentialCode = await qrFor("credential");
expect("the attendance code still draws", credentialCode.code === 200);

const cardWithQr = await get(`/dashboard/employees/${subject.id}/card-export`);
expect(
  "the card grows a second code",
  cardWithQr.bytes.length > card.bytes.length + 200,
);
expect(
  "and still does not print the address",
  !cardWithQr.text.includes(token) && !cardWithQr.text.includes("/p/"),
);

// ---------------------------------------------------------------- the visitor's download

const summaryPath = `/p/${token}/attendance`;
const free = await get(`${summaryPath}/export?period=year`);
expect("visitor download answers a PDF", free.code === 200 && free.type.startsWith("application/pdf"));
expect("download is named for the employee", /filename="skyward-[^"]*attendance\.pdf"/.test(free.disposition));
expect("the PDF gives the approved figures", free.text.includes("Days present") && free.text.includes("Hours worked"));
expect("the PDF captions the period", free.text.includes("Last 12 months"));
// The generation stamp carries a clock time; nothing else on a visitor's summary may.
const noStamp = free.text
  .split("\n")
  .filter((line) => !line.startsWith("Generated "))
  .join("\n");
expect("the PDF shows no clock times", !/\b\d{1,2}:\d{2}\b/.test(noStamp));
expect("the PDF says whole days only", free.text.includes("days and hours only"));

const everything = await get(`${summaryPath}/export?period=all`);
expect("the widest period downloads too", everything.code === 200);
expect("and captions itself honestly", everything.text.includes("Everything recorded for this employee"));
expect("a visitor PDF never carries contact details", !everything.text.includes(subject.code));

await profiles.setProfilePassword(subject.id, admin.id, "probe-docs-1");
const gated = await get(`${summaryPath}/export`);
expect("a password-protected link sends the visitor back to the page", gated.code === 307);
expect("the redirect is the summary page, where the gate lives", gated.location.endsWith(summaryPath));
expect("nothing is handed out with the redirect", gated.bytes.byteLength === 0);

await profiles.setProfilePassword(subject.id, admin.id, null);
await profiles.unpublishProfile(subject.id);
const afterUnpublish = await get(`${summaryPath}/export`);
expect("a closed profile cannot be downloaded", afterUnpublish.code === 307);
expect("and is sent to the profile page", afterUnpublish.location.endsWith(`/p/${token}`));

const draftPublicDoc = await get(`/dashboard/employees/${subject.id}/profile-export?scope=public`);
expect("the public document waits for publishing", draftPublicDoc.code === 409);

// ---------------------------------------------------------------- teardown

await profiles.setCardProfileQr(subject.id, admin.id, cardQrWasOn);
await profiles.saveProfileVisibility(subject.id, admin.id, DEFAULT_PROFILE_VISIBILITY);
console.log(`card profile QR restored to ${cardQrWasOn ? "on" : "off"}`);

console.log("");
if (problems.length > 0) {
  console.log(`PHASE 4 DOCUMENT CHECKS FAILED (${problems.length}):`);
  for (const problem of problems) console.log(` - ${problem}`);
  process.exit(1);
}
console.log("PHASE 4 DOCUMENT CHECKS PASSED");
