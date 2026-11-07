/**
 * Exercises the admin account rules against the real Neon database.
 *
 * Everything happens on throwaway fixture rows: the live administrator keeps its password,
 * email and session version untouched, so this can run without signing anyone out.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { randomBytes } = await import("node:crypto");
const { eq, inArray, sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, auditEntries } = await import("@/db/schema");
const { hashPassword, verifyPassword } = await import("@/lib/password");
const { changePassword, readAccountProfile, updateAccount } = await import("@/server/account");
const { passwordChangeSchema } = await import("@/server/validation");

const suffix = randomBytes(4).toString("hex");
const FIRST = {
  username: `qa-acct-a-${suffix}`,
  email: `qa-acct-a-${suffix}@skywardvision.local`,
  fullName: "QA Account Fixture A",
  password: "fixture-initial-1",
};
const SECOND = {
  username: `qa-acct-b-${suffix}`,
  email: `qa-acct-b-${suffix}@skywardvision.local`,
  fullName: "QA Account Fixture B",
  password: "fixture-initial-2",
};

const problems: string[] = [];
const check = (label: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
};

const countAdmins = async () => (await getDb().select({ id: admins.id }).from(admins)).length;

const versionOf = async (id: string) => {
  const [row] = await getDb()
    .select({ v: admins.sessionVersion })
    .from(admins)
    .where(eq(admins.id, id))
    .limit(1);
  return row.v;
};

const errorKeys = (result: Awaited<ReturnType<typeof updateAccount>>) =>
  result.ok ? [] : Object.keys(result.errors);

const baseline = await countAdmins();
const before = await getDb().select({ id: admins.id, v: admins.sessionVersion }).from(admins);

const [first] = await getDb()
  .insert(admins)
  .values({
    email: FIRST.email,
    fullName: FIRST.fullName,
    passwordHash: await hashPassword(FIRST.password),
    username: FIRST.username,
  })
  .returning({ id: admins.id });

const [second] = await getDb()
  .insert(admins)
  .values({
    email: SECOND.email,
    fullName: SECOND.fullName,
    passwordHash: await hashPassword(SECOND.password),
    username: SECOND.username,
  })
  .returning({ id: admins.id });

try {
  check("two fixture admins created", (await countAdmins()) === baseline + 2);

  const profile = await readAccountProfile(first.id);
  check(
    "fixture profile reads back",
    profile?.username === FIRST.username && profile?.email === FIRST.email,
  );
  check("fixture starts at session version 0", (await versionOf(first.id)) === 0);

  const wrong = await updateAccount(first.id, "not-the-password", {
    email: FIRST.email,
    fullName: FIRST.fullName,
    username: FIRST.username,
  });
  check("wrong current password blocks the save", errorKeys(wrong).includes("currentPassword"));
  check("blocked save left the version alone", (await versionOf(first.id)) === 0);
  check("blocked save created no admin", (await countAdmins()) === baseline + 2);

  const renamed = await updateAccount(first.id, FIRST.password, {
    email: FIRST.email,
    fullName: "QA Account Fixture Aa",
    username: `qa-acct-renamed-${suffix}`,
  });
  check("correct password saves the profile", renamed.ok === true);
  check("save bumps the session version", (await versionOf(first.id)) === 1);

  const moved = await readAccountProfile(first.id);
  check(
    "profile really moved",
    moved?.username === `qa-acct-renamed-${suffix}` && moved?.fullName === "QA Account Fixture Aa",
  );

  const clash = await updateAccount(first.id, FIRST.password, {
    email: SECOND.email,
    fullName: "QA Account Fixture Aa",
    username: `qa-acct-renamed-${suffix}`,
  });
  check("an email held by another admin is refused", errorKeys(clash).includes("email"));
  check(
    "refused save left the email untouched",
    (await readAccountProfile(first.id))?.email === FIRST.email,
  );
  check("refused save created no admin", (await countAdmins()) === baseline + 2);

  const same = await changePassword(first.id, {
    confirmPassword: FIRST.password,
    currentPassword: FIRST.password,
    newPassword: FIRST.password,
  });
  check("re-using the same password is refused", errorKeys(same).includes("newPassword"));

  const changed = await changePassword(first.id, {
    confirmPassword: "fixture-rotated-9",
    currentPassword: FIRST.password,
    newPassword: "fixture-rotated-9",
  });
  check("password change is accepted", changed.ok === true);
  check("password change bumps the session version", (await versionOf(first.id)) === 2);

  const [stored] = await getDb()
    .select({ hash: admins.passwordHash })
    .from(admins)
    .where(eq(admins.id, first.id))
    .limit(1);

  check("new password verifies", await verifyPassword("fixture-rotated-9", stored.hash));
  check("old password no longer verifies", !(await verifyPassword(FIRST.password, stored.hash)));
  check("stored hash is not the password", !stored.hash.includes("fixture-rotated-9"));

  check(
    "a 3-character password fails validation",
    !passwordChangeSchema.safeParse({
      confirmPassword: "123",
      currentPassword: "fixture-rotated-9",
      newPassword: "123",
    }).success,
  );

  check(
    "mismatched confirmation fails validation",
    !passwordChangeSchema.safeParse({
      confirmPassword: "fixture-rotated-9",
      currentPassword: "fixture-rotated-9",
      newPassword: "something-else-10",
    }).success,
  );

  const dupe = await getDb().execute(sql`
    INSERT INTO "admins" ("username", "email", "password_hash", "full_name")
    VALUES (${"qa-acct-dupe-" + suffix}, ${SECOND.email}, ${"x"}, ${"QA Duplicate"})
    ON CONFLICT DO NOTHING
    RETURNING "id"
  `);
  check("duplicate login email blocked at the database", (dupe as { rows: unknown[] }).rows.length === 0);

  const audits = await getDb()
    .select({
      action: auditEntries.action,
      summary: auditEntries.summary,
      details: auditEntries.details,
    })
    .from(auditEntries)
    .where(inArray(auditEntries.entityId, [first.id, second.id]));

  check(
    "account changes are audited",
    audits.length === 2 &&
      audits.some((row) => row.action === "account.updated") &&
      audits.some((row) => row.action === "account.password_changed"),
  );
  const written = JSON.stringify(audits);
  check(
    "no password material in the audit trail",
    !written.includes("fixture-rotated-9") && !written.includes(FIRST.password),
  );
} finally {
  await getDb().delete(auditEntries).where(inArray(auditEntries.entityId, [first.id, second.id]));
  await getDb().delete(admins).where(inArray(admins.id, [first.id, second.id]));
  check("fixtures removed, live admins untouched", (await countAdmins()) === baseline);
  const after = await getDb().select({ id: admins.id, v: admins.sessionVersion }).from(admins);
  check(
    "every pre-existing admin is unchanged",
    before.every((row) => after.find((seen) => seen.id === row.id)?.v === row.v),
  );
}

if (problems.length > 0) {
  console.error("ACCOUNT CHECKS FAILED:", problems);
  process.exit(1);
}
console.log("ACCOUNT CHECKS PASSED");
