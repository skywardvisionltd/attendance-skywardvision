import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import type { SQL } from "drizzle-orm";
import * as schema from "./schema";

export type Database = NeonHttpDatabase<typeof schema>;

let cached: Database | undefined;

export function getDb(): Database {
  if (cached) return cached;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Expected it in .env.local, provided by `neon init`.",
    );
  }

  cached = drizzle(neon(connectionString), { schema });
  return cached;
}

/**
 * Rows from a hand-composed statement. The HTTP driver gives every call its own implicit
 * transaction, so a write that must be atomic — revoke and reissue, or close one session and
 * append its event — is written as a single data-modifying `WITH` chain and run through this.
 */
export async function executeRows<T>(query: SQL): Promise<T[]> {
  const result = await getDb().execute(query);
  const rows = (result as { rows?: T[] } | undefined)?.rows;
  return Array.isArray(rows) ? rows : [];
}

export type SqlStatement = { text: string; params?: unknown[] };

let rawClient: ReturnType<typeof neon> | undefined;

/**
 * The HTTP driver opens an implicit transaction per call, so a delete that spans several tables is
 * not atomic through `getDb()`. Multi-statement writes go through the raw client's transaction
 * endpoint instead: one request, one Postgres transaction, all-or-nothing.
 */
function getRawClient() {
  if (rawClient) return rawClient;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Expected it in .env.local, provided by `neon init`.",
    );
  }
  rawClient = neon(connectionString);
  return rawClient;
}

/**
 * Run `statements` as a single transaction. Table names and fixed SQL are interpolated by the
 * caller from constants only; every value that comes from a request is a `$n` parameter.
 */
export async function runInTransaction(statements: SqlStatement[]): Promise<void> {
  const client = getRawClient();
  await client.transaction(
    statements.map((statement) =>
      statement.params?.length
        ? client.query(statement.text, statement.params)
        : client.query(statement.text, []),
    ),
  );
}

export { schema };
