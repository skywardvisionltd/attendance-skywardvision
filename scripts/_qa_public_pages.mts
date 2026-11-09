/**
 * Phase 4, task 3: the three public share surfaces, exercised against the real Neon database and
 * HTML the dev server actually streamed. Nothing here prints a share token — the paths are built in
 * memory and only status codes and field names reach the console.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

// The scripts process has no request headers, so share URLs are built from the probe server.
process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.PROBE_BASE_URL ?? process.env.APP_URL;

const { asc, eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceSessions, employeePublicProfiles, employees } = await import("@/db/schema");
const profiles = await import("@/server/profiles");
const directory = await import("@/server/directory");
const shareLinks = await import("@/server/share-links");
const { capturePublicState, restorePublicState } = await import("./_qa_state");
const { getSettings } = await import("@/server/queries");
const { companyDayOf } = await import("@/lib/time");
const { readAttendanceSummary, readPublicProfile } = await import("@/server/public-profile");
const { activeEmployeeSlug } = await import("@/server/slugs");

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Every closed public surface shares one heading, so the specific reason lives in the detail.
const CLOSED = "This link no longer opens";

async function html(path: string) {
  const response = await fetch(`${BASE}${path}`);
  const text = await response.text();
  // The dev server can hand back a prerendered shell alongside the streamed body, so the status
  // code alone does not tell the story: the sentence the visitor actually reads decides it.
  const clue =
    /This link no longer opens|Nothing lives at this address|password protected|This employee profile is not published/.exec(
      text.replace(/<script[\s\S]*?<\/script>/g, ""),
    )?.[0];
  return { code: response.status, text, clue: clue ?? "" };
}

const pathOf = (url: string) => new URL(url).pathname;

// ---------------------------------------------------------------- arrange

const [admin] = await getDb().select({ id: admins.id }).from(admins).orderBy(asc(admins.createdAt)).limit(1);
if (!admin) throw new Error("No admin in the database — run npm run admin:create first.");

const staff = await getDb()
  .select({
    id: employees.id,
    name: employees.fullName,
    code: employees.employeeCode,
    email: employees.email,
    phone: employees.phone,
    designation: employees.designation,
    status: employees.status,
    sessions: attendanceSessions.id,
  })
  .from(employees)
  .leftJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id));

// The directory only lists active people, so the subject has to be one for the checks to mean anything.
const listed = staff.filter((row) => row.status === "active");
const subjectRow = listed.find((row) => row.sessions !== null) ?? listed[0];
if (!subjectRow) throw new Error("No active employee to publish — nothing to check.");

const subject = {
  id: subjectRow.id,
  name: subjectRow.name,
  code: subjectRow.code,
  email: subjectRow.email,
  phone: subjectRow.phone,
};
console.log(`subject: ${subject.name}${subjectRow.sessions ? " (has attendance)" : " (no attendance)"}`);

const subjectState = await capturePublicState(subject.id);
let gateState: Awaited<ReturnType<typeof capturePublicState>> | null = null;

const subjectSlug = await activeEmployeeSlug(subject.id);
const readablePath = subjectSlug ? `/employee/${subjectSlug}` : null;
expect("the subject has a readable address", readablePath !== null);

await profiles.saveProfileVisibility(subject.id, admin.id, {
  displayName: true,
  photograph: true,
  designation: true,
  department: true,
  employeeCode: true,
  email: false,
  phone: false,
  attendance: true,
});
await profiles.setDirectoryListing(subject.id, admin.id, true);

const published = await profiles.publishProfile(subject.id);
const profilePath = pathOf(published.url);

// A directory password left set by an administrator would gate every listing check below, so the run
// opens the directory it is about to read. `restorePublicState` puts the stored hash back.
await directory.setDirectoryPassword(admin.id, null);

const directoryLink = await directory.enableDirectory();
const directoryPath = pathOf(directoryLink.url);

// ---------------------------------------------------------------- profile page

const page = await html(profilePath);
expect("profile link renders 200", page.code === 200);
expect("profile page names the employee", page.text.includes(esc(subject.name)));
expect("profile page shows the approved employee code", page.text.includes(esc(subject.code)));
expect("approved attendance offers the summary", page.text.includes("Show attendance"));
expect("profile page asks search engines to stay away", page.text.includes('<meta name="robots" content="noindex, nofollow"'));
expect("profile page leaks no email", !subject.email || !page.text.includes(esc(subject.email)));
expect("profile page leaks no phone", !subject.phone || !page.text.includes(esc(subject.phone)));
expect("profile page carries no password field", !page.text.includes('type="password"'));

// ---------------------------------------------------------------- summary page

const summaryPath = `${profilePath}/attendance`;
const summaryPage = await html(summaryPath);
const companyToday = companyDayOf((await getSettings()).timezone, new Date());
const serverSummary = await readAttendanceSummary(subject.id, "month", companyToday);

expect("summary page renders 200", summaryPage.code === 200);
expect("summary page is headed as an attendance summary", summaryPage.text.includes("Attendance summary"));
expect("summary page names every period control", ["This month", "Last 90 days", "Last 12 months", "Everything recorded"].every((label) => summaryPage.text.includes(label)));
expect("summary page states it shows no clock times", summaryPage.text.includes("never shows when someone arrived"));
expect("summary page shows the same present-day count the query returns", summaryPage.text.includes(`>${serverSummary.presentDays}<`));
expect("summary page leaks no timestamps", !/\b\d{2}:\d{2}\b/.test(summaryPage.text.replace(/<script[\s\S]*?<\/script>/g, "")));

for (const period of ["month", "quarter", "year", "all"]) {
  const view = await html(`${summaryPath}?period=${period}`);
  expect(`summary accepts period=${period}`, view.code === 200 && view.text.includes("Attendance summary"));
}

const garbage = await html(`${summaryPath}?period=yesterday`);
expect("an unrecognised period falls back to this month", garbage.code === 200 && garbage.text.includes("This month"));

// ---------------------------------------------------------------- directory page

const listPath = directoryPath;
const list = await html(listPath);
const entries = await directory.listDirectoryEntries();

expect("directory link renders 200", list.code === 200);
expect("directory page is headed as a directory", list.text.includes("Employee directory"));
expect("directory page lists the approved person", list.text.includes(esc(subject.name)));
expect("directory count matches the query", list.text.includes(`Showing ${entries.length}`));
expect("directory cards point at profile pages", list.text.includes('href="/employee/'));
expect("directory page asks search engines to stay away", list.text.includes('<meta name="robots" content="noindex, nofollow"'));
expect("directory page shows the approved employee code", list.text.includes(esc(subject.code)));

const departments = await directory.directoryDepartments();
const search = await html(`${listPath}?q=${encodeURIComponent(subject.name.split(" ")[0] ?? subject.name)}`);
expect("directory search keeps a matching person", search.code === 200 && search.text.includes(esc(subject.name)));

const miss = await html(`${listPath}?q=zzqx-not-a-person`);
expect("directory search with no hits says so", miss.code === 200 && miss.text.includes("No matching people"));

const departmentHit = departments[0];
if (departmentHit) {
  const filtered = await html(`${listPath}?department=${departmentHit.id}`);
  expect("department filter narrows the list", filtered.code === 200 && filtered.text.includes(esc(departmentHit.name)));
}

const longSearch = await html(`${listPath}?q=${"x".repeat(300)}`);
expect("an over-long search is treated as no search", longSearch.code === 200);

// ---------------------------------------------------------------- gates

const gateProfile = staff.find((row) => row.id !== subject.id);
if (gateProfile) {
  gateState = await capturePublicState(gateProfile.id);
  await profiles.setProfilePassword(gateProfile.id, admin.id, "probe-share-password");
  await profiles.saveProfileVisibility(gateProfile.id, admin.id, {
    displayName: true,
    photograph: true,
    designation: true,
    department: true,
    employeeCode: true,
    email: false,
    phone: false,
    attendance: false,
  });
  const gated = await profiles.publishProfile(gateProfile.id);
  const gatedPath = pathOf(gated.url);

  const locked = await html(gatedPath);
  expect("a password-protected profile renders its gate", locked.code === 200 && locked.text.includes("This profile is password protected"));
  expect("the gate asks for a password", locked.text.includes('type="password"'));
  expect("the gate does not leak the employee's name", !locked.text.includes(esc(gateProfile.name)));

  const [gatedRow] = await getDb()
    .select({ tokenId: employeePublicProfiles.activeTokenId })
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, gateProfile.id))
    .limit(1);

  const reference = shareLinks.parseShareReference(
    shareLinks.shareReference("profile", gatedRow?.tokenId ?? ""),
  );
  expect("the reference round-trips through the parser", reference !== null);

  if (reference) {
    const wrong = await shareLinks.verifySharePassword(reference, "not-it");
    const right = await shareLinks.verifySharePassword(reference, "probe-share-password");
    expect("a wrong password opens nothing", wrong === null);
    expect("the right password opens the profile path", right?.path === gatedPath);

    await profiles.setProfilePassword(gateProfile.id, admin.id, "a-different-password");
    const stale = await shareLinks.verifySharePassword(reference, "probe-share-password");
    expect("the old password stops working once it is changed", stale === null);

    await profiles.setProfilePassword(gateProfile.id, admin.id, null);
    const unguarded = await html(gatedPath);
    expect("removing the password reopens the page", unguarded.code === 200 && !unguarded.text.includes("password protected"));
  }
}

// ---------------------------------------------------------------- readable address

if (readablePath) {
  const readable = await html(readablePath);
  expect("the readable address renders the published person", readable.code === 200 && readable.text.includes(esc(subject.name)));
  expect("the readable address shows the approved employee code", readable.text.includes(esc(subject.code)));
  expect("the readable address leaks no email", !subject.email || !readable.text.includes(esc(subject.email)));
  expect("the readable address leaks no phone", !subject.phone || !readable.text.includes(esc(subject.phone)));

  // The readable path is a second entrance to the same gate, not a way around it: once the profile
  // has a password the slug shows the dialog and none of the person, and the one password opens both.
  await profiles.setProfilePassword(subject.id, admin.id, "probe-share-password");
  const gatedReadable = await html(readablePath);
  expect(
    "a password-protected readable address shows the gate instead of the profile",
    gatedReadable.clue === "password protected" &&
      gatedReadable.text.includes("This profile is password protected") &&
      !gatedReadable.text.includes(esc(subject.name)),
  );
  expect("the readable gate offers a password field", gatedReadable.text.includes('type="password"'));

  const [subjectLink] = await getDb()
    .select({ tokenId: employeePublicProfiles.activeTokenId })
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, subject.id))
    .limit(1);

  const readableRef = shareLinks.parseShareReference(
    shareLinks.shareReference("profile", subjectLink?.tokenId ?? "", "readable"),
  );
  expect("the readable reference round-trips through the parser", readableRef !== null);

  if (readableRef) {
    const opened = await shareLinks.verifySharePassword(readableRef, "probe-share-password");
    expect(
      "the readable gate lands on the readable address, not the private link",
      opened?.path === readablePath,
    );
    expect(
      "the readable gate refuses a wrong password",
      (await shareLinks.verifySharePassword(readableRef, "not-it")) === null,
    );
  }

  await profiles.setProfilePassword(subject.id, admin.id, null);
  expect("removing the gate reopens the readable address", (await html(readablePath)).clue === "");
}

// ---------------------------------------------------------------- closing and rotating

const beforeRotation = profilePath;
const regenerated = await profiles.regenerateProfileLink(subject.id);
const rotatedPath = pathOf(regenerated.url);

expect("regeneration leaves the profile published", regenerated.status === "published");

const retired = await html(beforeRotation);
expect("the old profile address stops resolving", retired.clue === CLOSED);

const rotated = await html(rotatedPath);
expect("the new profile address resolves", rotated.code === 200 && rotated.clue === "");

if (readablePath) {
  // The rotation's confirm sheet tells the admin the readable address is untouched, so the claim is
  // measured here instead of assumed: a different token behind the same slug still opens the page.
  expect(
    "rotating the private link leaves the readable address opening",
    (await html(readablePath)).clue === "",
  );
}

await profiles.unpublishProfile(subject.id);
expect("unpublishing closes the page", (await html(rotatedPath)).clue === CLOSED);
if (readablePath) {
  expect("unpublishing closes the readable address", (await html(readablePath)).clue === CLOSED);
}

await profiles.publishProfile(subject.id);
expect("re-publishing opens it again", (await html(rotatedPath)).clue === "");
if (readablePath) {
  expect("re-publishing reopens the readable address", (await html(readablePath)).clue === "");
}

await profiles.revokeProfileLink(subject.id);
expect("revoking the link closes the page", (await html(rotatedPath)).clue === CLOSED);
if (readablePath) {
  expect("revoking closes the readable address", (await html(readablePath)).clue === CLOSED);
}

await directory.disableDirectory();
expect("closing the directory stops its link", (await html(pathOf(directoryLink.url))).clue === CLOSED);

const freshDirectory = await directory.enableDirectory();
expect("re-enabling keeps the stored address", pathOf(freshDirectory.url) === directoryPath);
expect("the directory address resolves again", (await html(pathOf(freshDirectory.url))).clue === "");

const bogus = await html("/p/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN01234");
expect("a mistyped address says so instead of querying", bogus.clue === CLOSED);
expect("a mistyped address never reaches the token table", !bogus.text.includes("share_tokens"));

// ---------------------------------------------------------------- DTO honesty

const [profileRow] = await getDb()
  .select({ id: employeePublicProfiles.id })
  .from(employeePublicProfiles)
  .where(eq(employeePublicProfiles.employeeId, subject.id))
  .limit(1);

const view = await readPublicProfile(profileRow?.id ?? "");
expect(
  "the public DTO hides unapproved contact details",
  view !== null && view.email === null && view.phone === null,
);
expect("the public DTO reports an approved employee code", view?.employeeCode === subject.code);
expect("the DTO does report the employee id its own summary needs", view?.employeeId === subject.id);

// ---------------------------------------------------------------- leave no QA residue

// Both people and the directory switch were borrowed, not created, so they go back exactly as
// they were found. A link this run revoked cannot come back — that is revocation working, not a
// bug — and the helper reports any address it had to mint instead of implying nothing moved.
const notes = await restorePublicState(subjectState, admin.id);
if (gateState) notes.push(...(await restorePublicState(gateState, admin.id)));
for (const note of notes) console.log(`  note: ${note}`);
console.log("public surfaces restored to their pre-run state");

if (problems.length > 0) {
  console.error("PUBLIC PAGE CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("PUBLIC PAGE CHECKS PASSED");
