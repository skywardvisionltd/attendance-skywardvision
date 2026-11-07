import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL!);
const rows = await sql`select
  (select count(*) from share_tokens)::int as tokens,
  (select count(*) from employee_public_profiles)::int as profiles,
  (select count(*) from directory_settings)::int as directory_rows,
  (select count(*) from employees)::int as employees,
  (select count(*) from attendance_sessions)::int as sessions`;
console.log(rows[0]);
