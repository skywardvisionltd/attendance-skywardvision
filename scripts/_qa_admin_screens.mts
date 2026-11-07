/**
 * Phase 4, task 4: the admin side of public profiles and the public directory. Every assertion runs
 * against HTML the dev server streamed to a signed-in session, backed by real writes to Neon.
 *
 * Share addresses appear in this script only as paths handed to the browser or the fetch, never in
 * the console, and all probe state is torn down on the way out.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { createHmac } = await import("node:crypto");
const { asc, desc, eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const {
  admins,
  attendanceSessions,
  auditEntries,
  employeePublicProfiles,
  employees,
} = await import("@/db/schema");
const profiles = await import("@/server/profiles");
const directory = await import("@/server/directory");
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

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No administrator in the database.");

const body = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 600_000, ver: admin.ver }),
).toString("base64url");
const cookie = `sv_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

async function html(path: string) {
  const response = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie } });
  return { code: response.status, text: await response.text() };
}

const has = (page: string | { text: string }, needle: string) =>
  (typeof page === "string" ? page : page.text).includes(needle);
const countOf = (text: string, needle: string) => text.split(needle).length - 1;

/**
 * One roster row's markup, found by the employee's name. Badges are checked inside it because other
 * employees may hold their own public or listed state.
 */
function rowOf(page: { text: string }, name: string) {
  return page.text.split(/<tr\b/).slice(1).find((row) => row.includes(esc(name))) ?? "";
}

/** The value of a readonly share field, kept in memory so it can be compared without printing. */
function shareFieldValue(markup: string, prefix: string) {
  const matches = [...markup.matchAll(/value="([^"]*)"/g)].map((match) => match[1]);
  return matches.find((value) => value.startsWith(`${BASE}${prefix}`)) ?? null;
}

// ---------------------------------------------------------------- arrange

const staff = await getDb()
  .select({
    id: employees.id,
    name: employees.fullName,
    code: employees.employeeCode,
    status: employees.status,
    session: attendanceSessions.id,
  })
  .from(employees)
  .leftJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id));
const subjectRow = staff.find((row) => row.status === "active" && row.session !== null)
  ?? staff.find((row) => row.status === "active");
if (!subjectRow) throw new Error("No active employee to manage.");

const subject = { id: subjectRow.id, name: subjectRow.name, code: subjectRow.code };
console.log(`subject: ${subject.name}`);

const biography = "Admin-screen probe biography: keeps the roster honest.";
const skills = ["Roster checks", "Share links"];
const link = { label: "Website", url: "https://example.com/probe" };

await profiles.saveProfileDetails(subject.id, admin.id, { biography, skills, links: [link] });
await profiles.saveProfileVisibility(subject.id, admin.id, {
  ...DEFAULT_PROFILE_VISIBILITY,
  attendance: true,
});
await profiles.setDirectoryListing(subject.id, admin.id, true);
await profiles.setProfilePassword(subject.id, admin.id, "probe-password-1");
const published = await profiles.publishProfile(subject.id, admin.id);
const directoryLink = await directory.enableDirectory(admin.id);

// ---------------------------------------------------------------- roster

const roster = await html("/dashboard/public-profiles");
expect("roster answers 200", roster.code === 200);
expect("roster names the subject", has(roster, esc(subject.name)));
expect("roster shows the employee code", has(roster, subject.code));
expect("roster lists the nav entry", has(roster, "Public profiles"));
expect("roster marks it public", has(rowOf(roster, subject.name), ">Public<"));
expect("roster marks the listing", has(rowOf(roster, subject.name), ">Listed<"));
expect("roster flags the password", has(rowOf(roster, subject.name), ">Password<"));
expect("roster offers the status filter", has(roster, "All statuses"));
expect("roster counts profiles", has(roster, "Profiles on file"));
expect("roster links to directory settings", has(roster, "/dashboard/directory"));

const rosterUrl = shareFieldValue(rowOf(roster, subject.name), "/p/");
expect("roster carries the live address in a readonly field", rosterUrl === published.url);
expect("roster does not leak the link password", !roster.text.includes("probe-password-1"));

const filteredDraft = await html("/dashboard/public-profiles?status=draft");
expect(
  "a published profile is dropped by the draft filter",
  filteredDraft.code === 200 && !has(filteredDraft, esc(subject.name)),
);
const filteredPublished = await html("/dashboard/public-profiles?status=published");
expect("the published filter keeps it", has(filteredPublished, esc(subject.name)));
const searched = await html(`/dashboard/public-profiles?q=${encodeURIComponent(subject.code)}`);
expect("search by employee code finds the row", has(searched, esc(subject.name)));
const searchedMiss = await html("/dashboard/public-profiles?q=zzzz-no-such-person");
expect("search with no match empties the table", !has(searchedMiss, esc(subject.name)));
expect("and says so", has(searchedMiss, "No matching profiles"));

// ---------------------------------------------------------------- employee detail section

const detail = await html(`/dashboard/employees/${subject.id}`);
expect("employee page answers 200", detail.code === 200);
expect("employee page gained the section", has(detail, "Public profile"));
expect("employee page gained the anchor", has(detail, 'href="#public-profile"'));
expect("section shows the share heading", has(detail, "Share link"));
expect("section carries the address", shareFieldValue(detail.text, "/p/") === published.url);
expect("section holds the biography", has(detail, esc(biography)));
expect("section holds a skill", has(detail, esc(skills[0])));
expect("section holds the link label", has(detail, esc(link.label)));
expect("visibility form offers attendance", has(detail, "Attendance summary"));
expect("password card is present", has(detail, "Link password"));
expect("password state is reported", has(detail, "password protected"));
expect("audience card is present", has(detail, "Where the profile goes"));
expect("publish button became unpublish", has(detail, "Unpublish"));
expect("no raw QR credential token is embedded", !/-----BEGIN/.test(detail.text));

// ---------------------------------------------------------------- directory screen

const directoryPage = await html("/dashboard/directory");
expect("directory screen answers 200", directoryPage.code === 200);
expect("directory screen names itself", has(directoryPage, "Public directory"));
expect("directory screen is open", has(directoryPage, ">Open<"));
expect("directory carries its address", shareFieldValue(directoryPage.text, "/directory/") === directoryLink.url);
expect("directory reports the listed count", has(directoryPage, "People listed"));
expect("directory has an introduction form", has(directoryPage, "Introduction"));
expect("directory has a password form", has(directoryPage, "Link password"));
expect("directory links back to the roster", has(directoryPage, "/dashboard/public-profiles"));

const [listedCount] = await getDb()
  .select({ value: employeePublicProfiles.id })
  .from(employeePublicProfiles)
  .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
  .where(eq(employeePublicProfiles.directoryListing, true));
expect("at least one listing exists", listedCount !== undefined);

await directory.saveDirectoryDescription(admin.id, "Probe introduction for the directory screen.");
const described = await html("/dashboard/directory");
expect(
  "saved description reaches the form",
  has(described, esc("Probe introduction for the directory screen.")),
);

// ---------------------------------------------------------------- public side stays honest

// The link still carries its password, so a stranger — even one holding an admin cookie — meets the
// gate first, and none of the approved text arrives alongside it.
const lockedProfile = await html(`${new URL(published.url).pathname}?probe=1`);
expect("password-protected profile still answers", lockedProfile.code === 200);
expect("and shows the gate", has(lockedProfile, "This profile is password protected"));
expect("the session cookie does not unlock a share gate", !lockedProfile.text.includes(esc(biography)));

// With the password removed the same address opens the real page.
await profiles.setProfilePassword(subject.id, admin.id, null);
const publicProfile = await html(new URL(published.url).pathname);
expect("published profile opens", publicProfile.code === 200);
expect("published profile shows the name", has(publicProfile, esc(subject.name)));
expect("published profile shows the approved biography", has(publicProfile, esc(biography)));
expect("published profile offers the attendance button", has(publicProfile, "Show attendance"));

const summary = await html(`${new URL(published.url).pathname}/attendance`);
expect("attendance summary opens", summary.code === 200);
expect("summary gives the approved totals", has(summary, "Days present"));

await directory.setDirectoryPassword(admin.id, "probe-directory-1");
const gatedDirectory = await html(new URL(directoryLink.url).pathname);
expect("password-protected directory shows the gate", has(gatedDirectory, "This directory is password protected"));
expect("the gate hides every listing", !has(gatedDirectory, esc(subject.name)));
expect("and the admin screen reports it", has(await html("/dashboard/directory"), "Required"));

await directory.setDirectoryPassword(admin.id, null);
const openDirectory = await html(new URL(directoryLink.url).pathname);
expect("an open directory lists the person", has(openDirectory, esc(subject.name)));
expect("and hands out the profile address", countOf(openDirectory.text, "/p/") >= 1);

// ---------------------------------------------------------------- unpublish, revoke, close

await profiles.unpublishProfile(subject.id, admin.id);
const unpublished = await html("/dashboard/public-profiles");
expect("unpublished row leaves the public state", !has(rowOf(unpublished, subject.name), ">Public<"));
expect("unpublished row reads as a draft", has(rowOf(unpublished, subject.name), ">Draft<"));
expect("the address is still on file after unpublish", shareFieldValue(rowOf(unpublished, subject.name), "/p/") === published.url);
const afterUnpublish = await html(new URL(published.url).pathname);
expect("and the public page is closed", !afterUnpublish.text.includes(esc(biography)));

await profiles.revokeProfileLink(subject.id, admin.id);
const revoked = await html("/dashboard/public-profiles");
expect("revoked row is marked", has(rowOf(revoked, subject.name), ">Revoked<"));
expect("revoking removes the address from the roster", shareFieldValue(rowOf(revoked, subject.name), "/p/") === null);
expect("and says there is no link", has(rowOf(revoked, subject.name), "No link yet"));

await directory.disableDirectory(admin.id);
const closed = await html("/dashboard/directory");
expect("closing the directory is reported", has(closed, ">Closed<"));

// ---------------------------------------------------------------- audit trail

const audit = await getDb()
  .select({ action: auditEntries.action, summary: auditEntries.summary })
  .from(auditEntries)
  .orderBy(desc(auditEntries.createdAt))
  .limit(60);

const actions = new Set(audit.map((entry) => entry.action));
for (const action of [
  "profile.updated",
  "profile.visibility_changed",
  "profile.password_changed",
  "profile.published",
  "profile.unpublished",
  "profile.link_revoked",
  "directory.listing_enabled",
  "directory.enabled",
  "directory.description_updated",
  "directory.password_changed",
  "directory.disabled",
]) {
  expect(`audit trail records ${action}`, actions.has(action));
}

expect(
  "no audit row carries a password",
  !auditEntriesHasSecret(audit.map((entry) => entry.summary)),
);

function auditEntriesHasSecret(summaries: string[]) {
  return summaries.some((summary) => summary.includes("probe-password-1") || summary.includes("probe-directory-1"));
}

// ---------------------------------------------------------------- teardown

await directory.setDirectoryPassword(admin.id, null);
await profiles.setProfilePassword(subject.id, admin.id, null);
await profiles.setDirectoryListing(subject.id, admin.id, false);
await profiles.setCardProfileQr(subject.id, admin.id, false);
await profiles.saveProfileDetails(subject.id, admin.id, { biography: null, skills: [], links: [] });
await profiles.saveProfileVisibility(subject.id, admin.id, DEFAULT_PROFILE_VISIBILITY);
await directory.saveDirectoryDescription(admin.id, null);
await directory.disableDirectory(admin.id);

const [leftRow] = await getDb()
  .select({ status: employeePublicProfiles.status, token: employeePublicProfiles.activeTokenId })
  .from(employeePublicProfiles)
  .where(eq(employeePublicProfiles.employeeId, subject.id))
  .limit(1);
expect(
  "teardown leaves no live link",
  leftRow !== undefined && leftRow.token === null && leftRow.status !== "published",
);

console.log("");
if (problems.length > 0) {
  console.log(`ADMIN SCREEN CHECKS FAILED (${problems.length}):`);
  for (const problem of problems) console.log(` - ${problem}`);
  process.exit(1);
}
console.log("ADMIN SCREEN CHECKS PASSED");
