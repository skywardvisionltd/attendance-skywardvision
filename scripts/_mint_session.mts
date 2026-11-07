import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

const { createHmac } = await import("node:crypto");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const { writeFileSync } = await import("node:fs");

const { getDb } = await import("@/db/client");
const { admins } = await import("@/db/schema");

const [admin] = await getDb().select({ id: admins.id }).from(admins).limit(1);
if (!admin) throw new Error("no administrator in the database");

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is not set in .env.local");

// Short-lived, local-only: enough to drive the dev server over HTTP for a screen check.
const payload = { adminId: admin.id, expiresAt: Date.now() + 15 * 60 * 1000 };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
const signature = createHmac("sha256", secret).update(body).digest("base64url");

const target = join(tmpdir(), "sv_dev_session.txt");
writeFileSync(target, `sv_session=${body}.${signature}`, { mode: 0o600 });

console.log(`local session cookie written to ${target} — value never printed, expires in 15 minutes`);
