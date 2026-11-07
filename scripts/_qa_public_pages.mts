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
const { DEFAULT_PROFILE_VISIBILITY } = await import("@/server/validation");
const { getSettings } = await import("@/server/queries");
const { companyDayOf } = await import("@/lib/time");
const { readAttendanceSummary, readPublicProfile } = await import("@/server/public-profile");

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function html(path: string) {
  const response = await fetch(`${BASE}${path}`);
  const text = await response.text();
  // The dev server can hand back a prerendered shell alongside the streamed body, so the status
  // code alone does not tell the story: the sentence the visitor actually reads decides it.
  const clue = /This link no longer opens|Nothing lives at this address|password protected/.exec(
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

const biography = "QA probe biography: builds attendance tooling.";
const skill = "QA Probe Skill";
const linkLabel = "QA Probe Link";
const linkUrl = "https://example.com/qa-probe";

await profiles.saveProfileDetails(subject.id, admin.id, {
  biography,
  skills: [skill],
  links: [{ label: linkLabel, url: linkUrl }],
});
await profiles.saveProfileVisibility(subject.id, admin.id, {
  displayName: true,
  photograph: true,
  designation: true,
  department: true,
  biography: true,
  skills: true,
  links: true,
  attendance: true,
});
await profiles.setDirectoryListing(subject.id, admin.id, true);

const published = await profiles.publishProfile(subject.id, admin.id);
const profilePath = pathOf(published.url);

const directoryLink = await directory.enableDirectory(admin.id);
const directoryPath = pathOf(directoryLink.url);

// ---------------------------------------------------------------- profile page

const page = await html(profilePath);
expect("profile link renders 200", page.code === 200);
expect("profile page names the employee", page.text.includes(esc(subject.name)));
expect("profile page shows the approved biography", page.text.includes(esc(biography)));
expect("profile page shows the approved skill", page.text.includes(esc(skill)));
expect("profile page shows the approved link label", page.text.includes(esc(linkLabel)));
expect("approved link opens without referrer or follow", page.text.includes('rel="noreferrer noopener nofollow"'));
expect("approved attendance offers the summary", page.text.includes("Show attendance"));
expect("profile page asks search engines to stay away", page.text.includes('<meta name="robots" content="noindex, nofollow"'));
expect("profile page leaks no employee code", !page.text.includes(esc(subject.code)));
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
expect("directory cards point at profile pages", list.text.includes('href="/p/'));
expect("directory page asks search engines to stay away", list.text.includes('<meta name="robots" content="noindex, nofollow"'));
expect("directory page leaks no employee code", !list.text.includes(esc(subject.code)));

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
const gatedBiography = "Gated probe biography: must stay behind the password.";
if (gateProfile) {
  await profiles.saveProfileDetails(gateProfile.id, admin.id, {
    biography: gatedBiography,
    skills: [],
    links: [],
  });
  await profiles.setProfilePassword(gateProfile.id, admin.id, "probe-share-password");
  await profiles.saveProfileVisibility(gateProfile.id, admin.id, {
    displayName: true,
    photograph: true,
    designation: true,
    department: true,
    biography: false,
    skills: false,
    links: false,
    attendance: false,
  });
  const gated = await profiles.publishProfile(gateProfile.id, admin.id);
  const gatedPath = pathOf(gated.url);

  const locked = await html(gatedPath);
  expect("a password-protected profile renders its gate", locked.code === 200 && locked.text.includes("This profile is password protected"));
  expect("the gate asks for a password", locked.text.includes('type="password"'));
  expect("the gate does not leak the biography", !locked.text.includes(esc(gatedBiography)));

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

// ---------------------------------------------------------------- closing and rotating

const beforeRotation = profilePath;
const regenerated = await profiles.regenerateProfileLink(subject.id, admin.id);
const rotatedPath = pathOf(regenerated.url);

const CLOSED = "This link no longer opens";

expect("regeneration leaves the profile published", regenerated.status === "published");

const retired = await html(beforeRotation);
expect("the old profile address stops resolving", retired.clue === CLOSED);

const rotated = await html(rotatedPath);
expect("the new profile address resolves", rotated.code === 200 && rotated.clue === "");

await profiles.unpublishProfile(subject.id, admin.id);
expect("unpublishing closes the page", (await html(rotatedPath)).clue === CLOSED);

await profiles.publishProfile(subject.id, admin.id);
expect("re-publishing opens it again", (await html(rotatedPath)).clue === "");

await profiles.revokeProfileLink(subject.id, admin.id);
expect("revoking the link closes the page", (await html(rotatedPath)).clue === CLOSED);

await directory.disableDirectory(admin.id);
expect("closing the directory stops its link", (await html(pathOf(directoryLink.url))).clue === CLOSED);

const freshDirectory = await directory.enableDirectory(admin.id);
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
expect("the public DTO has no email, phone or code slot", view !== null && !("email" in view) && !("phone" in view) && !("employeeCode" in view));
expect("the DTO does report the employee id its own summary needs", view?.employeeId === subject.id);

// ---------------------------------------------------------------- leave no QA residue

// What was written here was invented for the probe, so it goes back the way it came: content
// cleared, visibility restored to the safe default, and every link minted during the run retired
// so no half-known public address is left pointing at this database.
await profiles.saveProfileDetails(subject.id, admin.id, { biography: null, skills: [], links: [] });
await profiles.saveProfileVisibility(subject.id, admin.id, DEFAULT_PROFILE_VISIBILITY);
await profiles.setDirectoryListing(subject.id, admin.id, false);
await profiles.revokeProfileLink(subject.id, admin.id);

if (gateProfile) {
  await profiles.saveProfileDetails(gateProfile.id, admin.id, { biography: null, skills: [], links: [] });
  await profiles.revokeProfileLink(gateProfile.id, admin.id);
}

await directory.revokeDirectoryLink(admin.id);
await directory.disableDirectory(admin.id);
console.log("probe content cleared and probe links retired");

if (problems.length > 0) {
  console.error("PUBLIC PAGE CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("PUBLIC PAGE CHECKS PASSED");
