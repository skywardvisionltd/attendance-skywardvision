import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
const { sql } = await import("drizzle-orm");
const { executeRows } = await import("@/db/client");
const rows = await executeRows<{ code: string; live: number; total: number }>(sql`
  select "employee_code" as code,
    (select count(*)::int from "qr_credentials" c where c.employee_id = e.id and c.revoked_at is null) as live,
    (select count(*)::int from "qr_credentials" c where c.employee_id = e.id) as total
  from "employees" e order by 1`);
console.log(rows);
