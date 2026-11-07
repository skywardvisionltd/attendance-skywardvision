import { NextResponse } from "next/server";
import { connection } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { logCritical } from "@/server/log";

/**
 * The one page an operator may call without a session: it answers whether this process is up and
 * whether Neon answers, and nothing else. No version, no table counts, no hostnames, no error text
 * from the driver — a database that will not answer is reported as `unreachable` and the detail
 * stays in the process log, where the deployment's own collector can pick it up.
 */
export async function GET(): Promise<Response> {
  // A health probe that could be served from a build-time cache would be worse than none at all.
  await connection();

  let database: "ok" | "unreachable" = "ok";

  try {
    await getDb().execute(sql`select 1`);
  } catch {
    database = "unreachable";
    logCritical("health.database_unreachable", { probe: "select 1" });
  }

  return NextResponse.json(
    { status: database === "ok" ? "ok" : "degraded", database },
    {
      status: database === "ok" ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
