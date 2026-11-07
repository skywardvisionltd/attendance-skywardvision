/**
 * Final phase, task 8: a read-only integrity review of the live Neon data. Every question is one
 * aggregate against the real tables — nothing is written, nothing is seeded, and a nonzero answer is
 * printed as a problem rather than quietly accepted.
 *
 * Run: NODE_OPTIONS="--conditions=react-server" npx tsx scripts/_qa_db_integrity.mts
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");

const db = getDb();
const problems: string[] = [];

async function ask(label: string, query: ReturnType<typeof sql>, explain: string) {
  try {
    const rows = await db.execute(query);
    const list = Array.isArray(rows) ? rows : (rows as { rows?: unknown[] }).rows ?? [];
    const value = Number((list[0] as Record<string, unknown>)?.n ?? 0);
    console.log(`${value === 0 ? "ok  " : "FAIL"}  ${label} — ${value}`);
    if (value !== 0) problems.push(`${label}: ${value} (${explain})`);
  } catch (error) {
    // A question that cannot be asked is a failed review, not a silent pass.
    console.log(`FAIL  ${label} — query error`);
    problems.push(`${label}: ${(error as Error).message.split("\n")[0]} (${explain})`);
  }
}

console.log("Integrity review against the live database (read-only)\n");

await ask(
  "attendance duration matches check-out minus check-in",
  sql`select count(*)::int as n from "attendance_sessions"
      where "check_out_at" is not null
        and "duration_seconds" is distinct from
            greatest(0, floor(extract(epoch from ("check_out_at" - "check_in_at")))::int)`,
  "a completed day whose stored seconds disagree with its own timestamps",
);

await ask(
  "no negative or over-long durations",
  sql`select count(*)::int as n from "attendance_sessions"
      where "duration_seconds" is not null
        and ("duration_seconds" < 0 or "duration_seconds" > 86400)`,
  "a session claiming less than zero or more than a full day of work",
);

await ask(
  "check-out never precedes check-in",
  sql`select count(*)::int as n from "attendance_sessions"
      where "check_out_at" is not null and "check_out_at" < "check_in_at"`,
  "an impossible time range",
);

await ask(
  "open sessions have no check-out",
  sql`select count(*)::int as n from "attendance_sessions"
      where ("status" = 'open' and "check_out_at" is not null)
         or ("status" = 'complete' and "check_out_at" is null)`,
  "a status that contradicts its own timestamps",
);

await ask(
  "one live QR credential per employee",
  sql`select count(*)::int as n from (
        select "employee_id" from "qr_credentials"
        where "revoked_at" is null group by "employee_id" having count(*) > 1
      ) as "dupes"`,
  "two credentials an admin could not tell apart",
);

await ask(
  "no two public pages share one live link",
  sql`select count(*)::int as n from (
        select "active_token_id" from "employee_public_profiles"
        where "active_token_id" is not null
        group by "active_token_id" having count(*) > 1
      ) as "shared"`,
  "one token answering for two employees, which would show one page inside another",
);

await ask(
  "every active link row is referenced by at most one page",
  sql`select count(*)::int as n from "share_tokens" as "t"
      where "t"."revoked_at" is null
        and (select count(*) from "employee_public_profiles" as "p" where "p"."active_token_id" = "t"."id")
          + (select count(*) from "directory_settings" as "d" where "d"."active_token_id" = "t"."id") > 1`,
  "a live token that more than one surface points at",
);

await ask(
  "the directory keeps exactly one settings row",
  sql`select (count(*) - 1)::int as n from "directory_settings"`,
  "more than one switch for the whole company",
);

await ask(
  "the company keeps exactly one settings row",
  sql`select (count(*) - 1)::int as n from "company_settings"`,
  "settings that could disagree with each other",
);

await ask(
  "every share token hash is unique",
  sql`select count(*)::int as n from (
        select "token_hash" from "share_tokens" group by "token_hash" having count(*) > 1
      ) as "dupes"`,
  "two rows a lookup could not tell apart",
);

await ask(
  "one attendance session per employee per work date",
  sql`select count(*)::int as n from (
        select "employee_id", "work_date" from "attendance_sessions"
        group by "employee_id", "work_date" having count(*) > 1
      ) as "dupes"`,
  "the duplicate the unique index is supposed to make impossible",
);

await ask(
  "every session belongs to an existing employee",
  sql`select count(*)::int as n from "attendance_sessions" as "s"
      left join "employees" as "e" on "e"."id" = "s"."employee_id"
      where "e"."id" is null`,
  "a cascade that left a row behind",
);

await ask(
  "every audit entry sits in a known category with a result",
  sql`select count(*)::int as n from "audit_entries"
      where "category" is null or "outcome" is null or "action" is null`,
  "a history row the filters on the activity screen cannot describe",
);

await ask(
  "no audit entry stores a credential key in its metadata",
  sql`select count(*)::int as n from "audit_entries"
      where "details" ? 'password' or "details" ? 'token' or "details" ? 'cookie'
         or "details" ? 'authorization' or "details" ? 'secret'
         or "details" ? 'ciphertext' or "details" ? 'connection_string'`,
  "a secret-shaped key that the writer should have dropped",
);

await ask(
  "every attendance event points at a session or an employee it can name",
  sql`select count(*)::int as n from "attendance_events" as "ev"
      where ("ev"."session_id" is not null and not exists
              (select 1 from "attendance_sessions" as "s" where "s"."id" = "ev"."session_id"))
         or not exists (select 1 from "employees" as "e" where "e"."id" = "ev"."employee_id")`,
  "an event that no longer describes anything real",
);

await ask(
  "every corrected session keeps the event that proves the original",
  sql`select count(*)::int as n from "attendance_sessions" as "s"
      where "s"."corrected_at" is not null
        and not exists (select 1 from "attendance_events" as "ev" where "ev"."session_id" = "s"."id")`,
  "a correction with no history behind it",
);

await ask(
  "work date is the company-timezone day of the check-in instant",
  sql`select count(*)::int as n from "attendance_sessions" as "s"
      where "s"."work_date" <> (
        ("s"."check_in_at" at time zone (
          select "timezone" from "company_settings" where "id" = 1
        ))::date
      )
        and "s"."corrected_at" is null`,
  "a session filed under the wrong day for the company clock",
);

await ask(
  "no orphan public profile points at a missing employee",
  sql`select count(*)::int as n from "employee_public_profiles" as "p"
      where not exists (select 1 from "employees" as "e" where "e"."id" = "p"."employee_id")`,
  "a published page nobody owns",
);

await ask(
  "no listed profile belongs to a retired employee",
  sql`select count(*)::int as n from "employee_public_profiles" as "p"
      join "employees" as "e" on "e"."id" = "p"."employee_id"
      where "p"."directory_listing" and "p"."status" = 'published' and "e"."status" <> 'active'`,
  "a directory card that should have disappeared when the employee was deactivated",
);

console.log(`\n${problems.length === 0 ? "PASS" : "FAIL"} — ${problems.length} problem(s)`);
for (const problem of problems) console.log(`  · ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
