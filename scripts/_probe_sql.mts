import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const { sql } = await import("drizzle-orm");
const { executeRows, getDb } = await import("@/db/client");

const [emp] = await executeRows<{ id: string; employee_code: string }>(
  sql`SELECT "id", "employee_code" FROM "employees" ORDER BY "employee_code" LIMIT 1`,
);
console.log("employee", emp);

const day = "2020-01-06";
await getDb().execute(sql`DELETE FROM "attendance_sessions" WHERE "work_date" = ${day}::date`);

const out = await executeRows<Record<string, unknown>>(sql`
  WITH "existing" AS (
    SELECT "id", "status" FROM "attendance_sessions"
    WHERE "employee_id" = ${emp.id}::uuid AND "work_date" = ${day}::date
  ), "created" AS (
    INSERT INTO "attendance_sessions" (
      "employee_id", "work_date", "status", "late", "source", "check_in_at", "check_in_admin_id"
    )
    SELECT ${emp.id}::uuid, ${day}::date, 'open', false, 'manual', now(),
      (SELECT "id" FROM "admins" LIMIT 1)
    WHERE NOT EXISTS (SELECT 1 FROM "existing")
    ON CONFLICT ("employee_id", "work_date") DO NOTHING
    RETURNING "id", "employee_id", "work_date", "status", "late", "check_in_at", "check_out_at", "duration_seconds"
  ),
  "outcome" AS (
    SELECT CASE WHEN EXISTS (SELECT 1 FROM "created") THEN 'recorded' ELSE 'not_recorded' END AS "result",
           "c"."id" AS "session_id", "c"."employee_id", "c"."work_date", "c"."status",
           "c"."check_in_at", "e"."employee_code"
    FROM "created" AS "c"
    JOIN "employees" AS "e" ON "e"."id" = "c"."employee_id"
  )
  SELECT * FROM "outcome"
`);
console.log("statement rows:", JSON.stringify(out, null, 2));

const stored = await executeRows<Record<string, unknown>>(sql`
  SELECT "id", "work_date", "status", "check_in_at" FROM "attendance_sessions" WHERE "work_date" = ${day}::date
`);
console.log("stored after:", stored);

await getDb().execute(sql`DELETE FROM "attendance_events" WHERE "session_id" IN (SELECT "id" FROM "attendance_sessions" WHERE "work_date" = ${day}::date)`);
await getDb().execute(sql`DELETE FROM "audit_entries" WHERE "entity_id" IN (SELECT "id" FROM "attendance_sessions" WHERE "work_date" = ${day}::date)`);
await getDb().execute(sql`DELETE FROM "attendance_sessions" WHERE "work_date" = ${day}::date`);
console.log("cleaned");
