import { config as loadEnv } from "dotenv";
import { desc, eq } from "drizzle-orm";

loadEnv({ path: ".env.local" });

const { getDb } = await import("@/db/client");
const { auditEntries } = await import("@/db/schema");

const rows = await getDb()
  .select({
    at: auditEntries.createdAt,
    action: auditEntries.action,
    summary: auditEntries.summary,
    details: auditEntries.details,
  })
  .from(auditEntries)
  .where(eq(auditEntries.category, "public_profile"))
  .orderBy(desc(auditEntries.createdAt))
  .limit(14);

for (const row of rows) {
  console.log(
    `${row.at.toISOString()} · ${row.action} · ${row.summary} · ${JSON.stringify(row.details).slice(0, 220)}`,
  );
}
