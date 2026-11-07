import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { eq, sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { auditEntries, employees } = await import("@/db/schema");
const {
  ensureQrCredential,
  getQrCredentialView,
  issueQrCredential,
  listEmployeesWithoutCredential,
  resolveScannedToken,
  revokeQrCredential,
} = await import("@/server/qr");

const CODE = "ZZ-QR-SELFTEST";

/** Cascade removes the credentials; the audit rows are matched on the employee id in details. */
async function cleanup(probeId?: string) {
  if (probeId) {
    await getDb().delete(auditEntries).where(sql`${auditEntries.details} ->> 'employeeId' = ${probeId}`);
  }
  await getDb().delete(employees).where(eq(employees.employeeCode, CODE));
}

const [admin] = await getDb()
  .select({ id: sql`"id"`.as("id") })
  .from(sql`"admins"`)
  .limit(1);
if (!admin) throw new Error("No admin in the database.");
const adminId = admin.id as string;

await cleanup();

const [probe] = await getDb()
  .insert(employees)
  .values({ employeeCode: CODE, fullName: "QR Selftest Probe" })
  .returning({ id: employees.id });

const probeId = probe.id;
console.log("probe employee:", probeId);

const before = await listEmployeesWithoutCredential();
const problems: string[] = [];
function expect(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}

console.log("roster says probe needs a code:", before.some((e) => e.id === probeId));
expect("a credential-less employee is offered the one-click issue", before.some((e) => e.id === probeId));

const issued = await ensureQrCredential(probeId, adminId);
expect("the first issue creates a credential", issued !== null);
expect(
  "ensuring again is a no-op, not a second credential",
  (await ensureQrCredential(probeId, adminId)) === null,
);

let view = await getQrCredentialView(probeId);
expect("the panel reports one live credential", view.state === "live" && view.totalIssued === 1, JSON.stringify({ state: view.state, total: view.totalIssued }));
const payloadOne = view.payload!;
// 43 characters is a 256-bit token; 32 was the length cards printed before that raise.
expect("the payload is the prefix plus a base64url credential", /^skyward-attendance:v1:[A-Za-z0-9_-]{32,43}$/.test(payloadOne), payloadOne.slice(-6));
expect("a live credential resolves to this employee", (await resolveScannedToken(payloadOne)).kind === "valid");

await issueQrCredential(probeId, adminId);
view = await getQrCredentialView(probeId);
const payloadTwo = view.payload!;
expect("regenerating keeps the employee live with two issued in total", view.state === "live" && view.totalIssued === 2, JSON.stringify({ state: view.state, total: view.totalIssued }));
expect("the old token is revoked, not silently valid", (await resolveScannedToken(payloadOne)).kind === "revoked");
expect("the new token works", (await resolveScannedToken(payloadTwo)).kind === "valid");
expect("the panel can still say when the previous card was retired", view.lastRetiredAt instanceof Date);
expect("a regenerated pair is two different secrets", payloadOne !== payloadTwo);

await revokeQrCredential(probeId, adminId);
view = await getQrCredentialView(probeId);
expect("revoking leaves no live credential to show", view.state === "none" && view.payload === null, String(view.state));
expect("a revoked token stays revoked", (await resolveScannedToken(payloadTwo)).kind === "revoked");
expect("something that is not our payload is refused before it is queried", (await resolveScannedToken("https://example.com/")).kind === "malformed");

const audits = await getDb()
  .select({ action: auditEntries.action, n: sql`count(*)`.as("n") })
  .from(auditEntries)
  .where(sql`${auditEntries.details} ->> 'employeeId' = ${probeId}`)
  .groupBy(auditEntries.action);
console.log("audit actions:", audits.map((a) => `${a.action} x${a.n}`).join(", ") || "none");
const auditActions = new Set(audits.map((a) => a.action));
expect("issuing, regenerating and revoking are all in the history", ["qr.issued", "qr.regenerated", "qr.revoked"].every((action) => auditActions.has(action)));

await cleanup(probeId);

const leftovers = await getDb()
  .select({ n: sql`count(*)`.as("n") })
  .from(auditEntries)
  .where(sql`${auditEntries.details} ->> 'employeeId' = ${probeId}`);
const creds = await getDb()
  .select({ n: sql`count(*)`.as("n") })
  .from(sql`"qr_credentials"`)
  .where(sql`"employee_id" = ${probeId}`);
console.log("leftover audit rows:", leftovers[0]!.n, "leftover credentials:", creds[0]!.n);
expect("the fixture leaves no audit rows behind", Number(leftovers[0]!.n) === 0);
expect("the fixture leaves no credentials behind", Number(creds[0]!.n) === 0);

console.log(`\n${problems.length === 0 ? "QR CREDENTIAL CHECKS PASSED" : `QR CREDENTIAL CHECKS FAILED — ${problems.length} problem(s)`}`);
for (const problem of problems) console.log(`  · ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
