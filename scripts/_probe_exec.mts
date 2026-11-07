import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { getDb } from "../src/db/client";
import { sql } from "drizzle-orm";
const db = getDb();
const probe = await db.execute(sql`select id, employee_code from employees where employee_code = ${"SV-001"} limit 1`);
console.log("typeof", typeof probe, "isarray", Array.isArray(probe));
console.log(JSON.stringify(probe));
const cte = await db.execute(sql`
  WITH r AS (
    UPDATE qr_credentials SET revoked_at = revoked_at
    WHERE employee_id IN (select id from employees where employee_code = ${"SV-001"}) AND revoked_at IS NULL
    RETURNING id
  )
  SELECT count(*)::int AS n FROM r`);
console.log(JSON.stringify(cte));
