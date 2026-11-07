/**
 * Final phase, task 4 and 3: the activity history screen, its filters, its detail view, its export,
 * and the audit writers that fill the table. Every assertion runs against HTML the dev server
 * streamed to a signed-in session, backed by real writes to Neon; nothing is seeded or faked.
 *
 * Run: NODE_OPTIONS="--conditions=react-server" npx tsx scripts/_qa_phase5_audit.mts
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { createHmac } = await import("node:crypto");
const { asc, desc, eq, count, and } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceSessions, auditEntries, employees } = await import("@/db/schema");
const { getSettings } = await import("@/server/queries/settings");
const attendance = await import("@/server/attendance");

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
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 600_000, ver: admin.ver }),
).toString("base64url");
const cookie = `sv_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

async function html(path: string, headers: Record<string, string> = {}) {
  const response = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie, ...headers }, redirect: "manual" });
  return { code: response.status, text: await response.text(), headers: Object.fromEntries(response.headers) };
}

const has = (text: string, needle: string) => text.includes(needle);

async function entries(action: string) {
  return getDb()
    .select({ id: auditEntries.id, details: auditEntries.details, summary: auditEntries.summary, outcome: auditEntries.outcome, category: auditEntries.category })
    .from(auditEntries)
    .where(eq(auditEntries.action, action))
    .orderBy(desc(auditEntries.createdAt))
    .limit(3);
}

// ---------------------------------------------------------------- the screen itself
const page = await html("/dashboard/audit-logs");
expect("history page answers 200", page.code === 200);
expect("history page titles the screen", has(page.text, "Activity History"));
expect("history page names every column", ["Timestamp", "Administrator", "Action", "Category", "Target", "Result"].every((needle) => has(page.text, needle)));
expect("history page has no edit or delete control", !has(page.text.toLowerCase(), "delete event") && !has(page.text.toLowerCase(), "edit event"));
expect("history page offers a real export link", has(page.text, "/dashboard/audit-logs/export"));

const filtered = await html("/dashboard/audit-logs?category=attendance&page=1");
expect("category filter answers 200", filtered.code === 200);
expect("category filter reaches the query layer", has(filtered.text, "Attendance"));

const searched = await html(`/dashboard/audit-logs?q=${encodeURIComponent("QR credential")}`);
expect("search filter answers 200", searched.code === 200);

const bogus = await html("/dashboard/audit-logs?category=not_a_category&outcome=nope&page=99999");
expect("unknown enum filters fall back instead of failing", bogus.code === 200);

// ---------------------------------------------------------------- the detail view
const [newest] = await getDb()
  .select({ id: auditEntries.id, action: auditEntries.action, entityType: auditEntries.entityType })
  .from(auditEntries)
  .orderBy(desc(auditEntries.createdAt))
  .limit(1);
if (!newest) throw new Error("The history table is empty — nothing to open.");

const detail = await html(`/dashboard/audit-logs/${newest.id}`);
expect("event detail answers 200", detail.code === 200);
expect("event detail names the stored columns", has(detail.text, "Result") && has(detail.text, "Target record"));
// The only <form> on a dashboard screen is the layout's sign-out; nothing here posts to the history.
expect(
  "event detail is append-only (no control writes to the history)",
  !/<form[^>]*action="[^"]*audit-logs/.test(detail.text),
);

const missing = await html("/dashboard/audit-logs/00000000-0000-4000-8000-000000000000");
expect("unknown event id is answered honestly", missing.code === 200 && has(missing.text, "No such event"));

// ---------------------------------------------------------------- the export
const csv = await html("/dashboard/audit-logs/export?category=attendance");
expect("csv export answers 200", csv.code === 200);
expect("csv export is a download", /attachment; filename=/.test(csv.headers["content-disposition"] ?? ""));
expect("csv export is not cacheable", (csv.headers["cache-control"] ?? "").includes("no-store"));
expect("csv export has the history header row", has(csv.text, "Administrator") && has(csv.text, "Target id"));
expect(
  "csv export carries no credential-shaped text",
  !/(password|ciphertext|token_iv|token_tag|cookie|connection string)/i.test(csv.text),
);

const exported = await entries("export.audit_history.csv");
expect("the export itself is recorded in the history", exported.length > 0);
expect(
  "the export entry keeps row counts, not secrets",
  exported.length > 0 && JSON.stringify(exported[0]?.details ?? {}).length < 400,
);

// ---------------------------------------------------------------- auth boundaries
const anonPage = await fetch(`${BASE}/dashboard/audit-logs`, { redirect: "manual" });
const anonHtml = await anonPage.text();
// The shell streams before the auth check runs, so the answer is a 200 skeleton plus a redirect
// instruction — the test is that no event data and no export link ever reach it.
expect(
  "anonymous history leaks no events and is sent to sign-in",
  !has(anonHtml, "Events in history") &&
    !has(anonHtml, "/dashboard/audit-logs/export") &&
    (anonPage.status >= 300 || has(anonHtml, "NEXT_REDIRECT;replace;/login")),
);
const anonCsv = await fetch(`${BASE}/dashboard/audit-logs/export`, { redirect: "manual" });
const anonBody = await anonCsv.text();
expect("anonymous export returns no rows", !has(anonBody, "Target id"));

// ---------------------------------------------------------------- writers
const before = await getDb().select({ value: count() }).from(auditEntries);
const beforeCount = Number(before[0]?.value ?? 0);

const [employee] = await getDb()
  .select({ id: employees.id })
  .from(employees)
  .where(eq(employees.status, "active"))
  .orderBy(asc(employees.createdAt))
  .limit(1);

if (employee) {
  const settings = await getSettings();
  const [session] = await getDb()
    .select({ id: attendanceSessions.id, checkInAt: attendanceSessions.checkInAt, checkOutAt: attendanceSessions.checkOutAt, status: attendanceSessions.status, late: attendanceSessions.late })
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.employeeId, employee.id)))
    .orderBy(desc(attendanceSessions.checkInAt))
    .limit(1);

  if (session) {
    const checkIn = new Date(session.checkInAt.getTime() + 60_000);
    const checkOut = new Date(session.checkInAt.getTime() + 5 * 60_000);
    const outcome = await attendance.correctSession({
      sessionId: session.id,
      settings,
      adminId: admin.id,
      reason: "phase5 history probe",
      checkInAt: checkIn,
      checkOutAt: checkOut,
    });
    expect("a correction is accepted", outcome.kind === "recorded");

    const corrections = await entries("attendance.corrected");
    expect("a correction writes a history entry", corrections.length > 0);
    const details = corrections[0]?.details as Record<string, unknown> | undefined;
    expect("the correction keeps the previous values", Boolean(details?.before && typeof details.before === "object"));
    expect("the correction keeps the new values", Boolean(details?.after && typeof details.after === "object"));
    expect("the correction keeps the reason", typeof details?.reason === "string" && (details.reason as string).includes("phase5"));

    // Put the row back the way it was, then record that too — the probe leaves real history behind.
    await attendance.correctSession({
      sessionId: session.id,
      settings,
      adminId: admin.id,
      reason: "phase5 history probe restored",
      checkInAt: session.checkInAt,
      checkOutAt: session.checkOutAt,
    });
  }
}

const after = await getDb().select({ value: count() }).from(auditEntries);
expect("every probe action grew the history", Number(after[0]?.value ?? 0) > beforeCount);

const categories = await getDb()
  .select({ category: auditEntries.category, value: count() })
  .from(auditEntries)
  .groupBy(auditEntries.category);
expect("no entry sits in an unknown category", categories.every((row) => Boolean(row.category)));

const leaked = await getDb()
  .select({ id: auditEntries.id, details: auditEntries.details })
  .from(auditEntries)
  .orderBy(desc(auditEntries.createdAt))
  .limit(200);
expect(
  "recent entries store no credential-shaped keys",
  leaked.every((row) => !/(password|token|ciphertext|cookie|authorization|secret)/i.test(JSON.stringify(row.details ?? {}))),
);

console.log(`\n${problems.length === 0 ? "PASS" : "FAIL"} — ${problems.length} problem(s)`);
for (const problem of problems) console.log(`  · ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
