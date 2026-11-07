/**
 * Proves the session-version rule over real HTTP.
 *
 * A fixture administrator is created, signed in with a sealed cookie, and then its password is
 * rotated through the same code the account page calls. The cookie that was working must stop
 * working, while a cookie re-sealed on the new version must keep working — which is exactly the
 * pair of promises PART 11 makes: other sessions die, the current one is safely refreshed.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { createHmac } = await import("node:crypto");
const { eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, auditEntries } = await import("@/db/schema");
const { hashPassword } = await import("@/lib/password");
const { changePassword } = await import("@/server/account");

const BASE = process.env.PROBE_BASE_URL ?? "http://localhost:3111";
const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is not set in .env.local");
const key: string = secret;

const problems: string[] = [];
const check = (label: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
};

function seal(adminId: string, ver: number): string {
  const body = Buffer.from(JSON.stringify({ adminId, expiresAt: Date.now() + 600_000, ver })).toString(
    "base64url",
  );
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

async function page(cookie?: string): Promise<{ code: number; body: string }> {
  const response = await fetch(`${BASE}/dashboard/settings/account`, {
    headers: cookie ? { Cookie: `sv_session=${cookie}` } : undefined,
    redirect: "manual",
  });
  return { code: response.status, body: await response.text() };
}

/**
 * These segments stream, so a signed-out admin is not always an HTTP redirect: what must never
 * happen is the page revealing account data. The form heading and the username are the markers.
 */
const reveals = (body: string) => body.includes("Account profile") || body.includes(`value="${fixture.username}"`);

const suffix = Math.random().toString(36).slice(2, 8);
const existing = await getDb().select({ id: admins.id }).from(admins);
const [fixture] = await getDb()
  .insert(admins)
  .values({
    email: `qa-session-${suffix}@skywardvision.local`,
    fullName: "QA Session Fixture",
    passwordHash: await hashPassword("probe-initial-1"),
    username: `qa-session-${suffix}`,
  })
  .returning({ id: admins.id, username: admins.username });

try {
  const cookie = seal(fixture.id, 0);

  const signedIn = await page(cookie);
  check("fixture session opens the account page", signedIn.code === 200 && reveals(signedIn.body));
  check("and shows its own details", signedIn.body.includes(`value="${fixture.username}"`));

  const anonymous = await page();
  check("the same page is closed without a session", !reveals(anonymous.body));

  const rotated = await changePassword(fixture.id, {
    confirmPassword: "probe-rotated-2",
    currentPassword: "probe-initial-1",
    newPassword: "probe-rotated-2",
  });
  check("password rotation accepted", rotated.ok === true);

  const stale = await page(cookie);
  check("the pre-rotation cookie reveals nothing", !reveals(stale.body));

  const fresh = await page(seal(fixture.id, 1));
  check("a cookie re-sealed on the new version works", fresh.code === 200 && reveals(fresh.body));

  const wrongVer = await page(seal(fixture.id, 7));
  check("a cookie claiming another version reveals nothing", !reveals(wrongVer.body));

  const [row] = await getDb()
    .select({ v: admins.sessionVersion })
    .from(admins)
    .where(eq(admins.id, fixture.id))
    .limit(1);
  check("stored version moved to 1", row.v === 1);

  // The Phase 2 cookie shape had no version field at all; it must not outlive a credential change.
  const legacyBody = Buffer.from(
    JSON.stringify({ adminId: fixture.id, expiresAt: Date.now() + 600_000 }),
  ).toString("base64url");
  const legacy = `${legacyBody}.${createHmac("sha256", key).update(legacyBody).digest("base64url")}`;
  check("a version-less cookie reveals nothing once credentials rotated", !reveals((await page(legacy)).body));
} finally {
  await getDb().delete(auditEntries).where(eq(auditEntries.entityId, fixture.id));
  await getDb().delete(admins).where(eq(admins.id, fixture.id));
  const left = await getDb().select({ id: admins.id }).from(admins);
  check("fixture removed", left.length === existing.length);
  check(
    "pre-existing admins still present",
    existing.every((row) => left.some((seen) => seen.id === row.id)),
  );
}

if (problems.length > 0) {
  console.error("SESSION CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("SESSION CHECKS PASSED");
