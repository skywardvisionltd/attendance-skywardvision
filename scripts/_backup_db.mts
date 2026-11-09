/**
 * A pre-migration snapshot of the whole branch: every table, every row, to one JSON file under
 * `.qa/backups/` (git-ignored). Run it before `npm run db:migrate` and before any bulk operation.
 *
 * The file contains what the database contains — password hashes, sealed credential material, every
 * employee record — so treat it like the connection string it is a copy of: keep it on the operator's
 * machine or in the company's storage, never in the repository and never in chat. Console output is
 * deliberately limited to row counts.
 *
 * Restore is not a script. The supported route back is a Neon branch restore or point-in-time
 * recovery, both described in `docs/deployment.md`; this file is for reading a state and for
 * comparing row counts before and after a migration, not for replaying one.
 */
import { config as loadEnv } from "dotenv";
import { mkdir, writeFile } from "node:fs/promises";

loadEnv({ path: ".env.local" });

const { neon } = await import("@neondatabase/serverless");
const sql = neon(process.env.DATABASE_URL!);

const tables = [
  "admins",
  "company_settings",
  "departments",
  "employees",
  "attendance_sessions",
  "attendance_events",
  "qr_credentials",
  "share_tokens",
  "employee_public_profiles",
  "employee_slugs",
  "directory_settings",
];

const dump: Record<string, unknown> = {};
for (const table of tables) {
  // Quoted because these are our own fixed names, and a bare identifier in a `FROM` is not a value.
  dump[table] = await sql.query(`select * from "${table}"`);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const branch = process.env.NEON_BRANCH ?? "branch";
const file = `.qa/backups/${branch}-${stamp}.json`;

await mkdir(".qa/backups", { recursive: true });
await writeFile(file, JSON.stringify({ takenAt: new Date().toISOString(), branch, tables: dump }, null, 2));

console.log(`backed up to ${file}`);
console.log(tables.map((t) => `${t}=${(dump[t] as unknown[]).length}`).join(" "));
