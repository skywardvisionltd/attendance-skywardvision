/**
 * PART 13's filter row proved over HTTP: the status filter and the search must decide which rows
 * come back, while the summary card keeps telling the company-wide truth.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { asc, eq } = await import("drizzle-orm");
const { createHmac } = await import("node:crypto");
const { getDb } = await import("@/db/client");
const { admins, departments, employees } = await import("@/db/schema");

const BASE = process.env.PROBE_BASE_URL ?? "http://localhost:3111";
const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is not set in .env.local");

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

const esc = (value: string) => value.replaceAll("&", "&amp;");

/**
 * The streamed page repeats every label and number inside the React flight payload in
 * `<script>` blocks, so any assertion about a figure has to read the visible markup only.
 */
const view = (html: string) =>
  html
    .replaceAll(/<script[\s\S]*?<\/script>/g, " ")
    .replaceAll(/<!-- -->/g, "");

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
const body = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 600_000, ver: admin.ver }),
).toString("base64url");
const cookie = `sv_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

async function page(query: string) {
  const response = await fetch(`${BASE}/dashboard/departments${query}`, { headers: { Cookie: cookie } });
  return { code: response.status, text: view(await response.text()) };
}

function statValue(html: string, label: string) {
  const pattern = new RegExp(`${label}<\\/[^>]+><[^>]+>(\\d+)`).exec(html);
  return pattern ? Number(pattern[1]) : NaN;
}

const all = await getDb()
  .select({ id: departments.id, name: departments.name })
  .from(departments)
  .orderBy(asc(departments.name));
const staffRows = await getDb().select({ id: employees.id, dept: employees.departmentId }).from(employees);
const populated = all.find((dept) => staffRows.some((row) => row.dept === dept.id));
if (!populated || all.length < 2) throw new Error("two departments and one with employees are required");

const other = all.find((dept) => dept.id !== populated.id)!;

const unfiltered = await page("");
expect("the plain list shows every department", all.every((dept) => unfiltered.text.includes(esc(dept.name))));
expect("the summary card counts all of them", statValue(unfiltered.text, "Departments") === all.length);

const active = await page("?status=active");
expect("the active filter keeps active departments", active.text.includes(esc(populated.name)));
expect("the active filter hides the empty state", !active.text.includes("No matching departments"));

const inactive = await page("?status=inactive");
expect("the inactive filter empties the list", inactive.text.includes("No matching departments"));
expect("and offers a way back", inactive.text.includes("Clear the filters"));
expect("the summary card still counts all departments", statValue(inactive.text, "Departments") === all.length);

const searched = await page(`?q=${encodeURIComponent(populated.name)}`);
expect("search finds the department", searched.text.includes(esc(populated.name)));
expect("search drops the others", !searched.text.includes(esc(other.name)));
expect("search reports one match", searched.text.includes("1 match"));
expect("search reports the employees in view", /\d+ employees? in view/.test(searched.text));

const wildcards = await page("?q=%25");
expect("a percent sign in the search matches nothing", wildcards.text.includes("No matching departments"));

const bogus = await page("?status=nonsense");
expect("an unknown status is read as all", all.every((dept) => bogus.text.includes(esc(dept.name))));

await getDb().update(departments).set({ active: false }).where(eq(departments.id, populated.id));
try {
  const flippedInactive = await page("?status=inactive");
  const flippedActive = await page("?status=active");
  expect("a deactivated department appears under the inactive filter", flippedInactive.text.includes(esc(populated.name)));
  expect("and disappears from the active one", !flippedActive.text.includes(esc(populated.name)));
  expect(
    "the card moves it from active to inactive",
    statValue(flippedActive.text, "Active") === all.length - 1 && statValue(flippedActive.text, "Inactive") === 1,
  );
  expect("assigned employees are still counted", statValue(flippedActive.text, "Employees assigned") > 0);
} finally {
  await getDb().update(departments).set({ active: true }).where(eq(departments.id, populated.id));
}

const restored = await getDb()
  .select({ id: departments.id, name: departments.name, active: departments.active })
  .from(departments)
  .orderBy(asc(departments.name));
expect("every department is active again", restored.every((dept) => dept.active));
expect("and the set is unchanged", JSON.stringify(restored.map((row) => row.id)) === JSON.stringify(all.map((row) => row.id)));

const staffAfter = await getDb().select({ id: employees.id, dept: employees.departmentId }).from(employees);
expect("no employee lost a department during the probe", JSON.stringify(staffAfter) === JSON.stringify(staffRows));

if (problems.length > 0) {
  console.error("DEPARTMENT FILTER CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("DEPARTMENT FILTER CHECKS PASSED");
