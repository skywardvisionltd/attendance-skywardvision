import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local", override: true });

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set in .env.local");
  }

  console.log("Applying pending migrations to Neon…");
  await migrate(drizzle(neon(url)), { migrationsFolder: "./drizzle" });
  console.log("Done.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
