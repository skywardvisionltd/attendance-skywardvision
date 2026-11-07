import dotenv from "dotenv";
import { eq, or } from "drizzle-orm";
import { getDb } from "@/db/client";
import { admins } from "@/db/schema";
import { hashPassword } from "@/lib/password";

dotenv.config({ path: ".env.local", override: true });

async function main() {
  const [email, password, name, usernameArg] = process.argv.slice(2);

  if (!email || !password || !name) {
    console.error(
      "Usage: npm run admin:create -- <email> <password> <full name> [username]\nPassword must be at least 10 characters.",
    );
    process.exit(1);
  }

  if (password.length < 10) {
    console.error("Password must be at least 10 characters.");
    process.exit(1);
  }

  const normalizedEmail = email.trim().toLowerCase();
  const username = (usernameArg ?? normalizedEmail.split("@")[0]).trim().toLowerCase();

  const existing = await getDb()
    .select({ id: admins.id })
    .from(admins)
    .where(or(eq(admins.email, normalizedEmail), eq(admins.username, username)))
    .limit(1);

  if (existing.length > 0) {
    console.error(`An admin already uses ${normalizedEmail} or the username ${username}.`);
    process.exit(1);
  }

  const [created] = await getDb()
    .insert(admins)
    .values({
      username,
      email: normalizedEmail,
      passwordHash: await hashPassword(password),
      fullName: name.trim(),
    })
    .returning({ id: admins.id });

  console.log(`Created admin ${username} <${normalizedEmail}> (${created.id}). Sign in at /login.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
