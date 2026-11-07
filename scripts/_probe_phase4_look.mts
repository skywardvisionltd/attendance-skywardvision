/** Renders the Phase 4 documents over HTTP so a person can look at the files themselves. */
import { config as loadEnv } from "dotenv";
import { writeFileSync } from "node:fs";
import { createHmac } from "node:crypto";

loadEnv({ path: ".env.local" });

const { eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceSessions, employees } = await import("@/db/schema");
const profiles = await import("@/server/profiles");
const { DEFAULT_PROFILE_VISIBILITY } = await import("@/server/validation");

process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;
const out = "C:/Users/muham/AppData/Local/Temp/sv_docs";

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is missing");

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .limit(1);
const body = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 900_000, ver: admin.ver }),
).toString("base64url");
const cookie = `sv_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;

const [subject] = await getDb()
  .select({ id: employees.id, name: employees.fullName })
  .from(employees)
  .innerJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id))
  .where(eq(employees.status, "active"));
console.log(`subject ${subject.name}`);

await profiles.saveProfileDetails(subject.id, admin.id, {
  biography:
    "Keeps the front desk running, signs for parcels nobody else will claim, and remembers every birthday in the building.",
  links: [{ label: "Portfolio", url: "https://example.com/basam" }],
  skills: ["Reception", "Scheduling", "Records"],
});
await profiles.saveProfileVisibility(subject.id, admin.id, {
  ...DEFAULT_PROFILE_VISIBILITY,
  attendance: true,
});
const published = await profiles.publishProfile(subject.id, admin.id);
await profiles.setCardProfileQr(subject.id, admin.id, true);

const token = new URL(published.url).pathname.split("/").pop();

const routes: Array<[string, string]> = [
  ["card.pdf", `/dashboard/employees/${subject.id}/card-export`],
  ["profile-internal.pdf", `/dashboard/employees/${subject.id}/profile-export?scope=internal`],
  ["profile-public.pdf", `/dashboard/employees/${subject.id}/profile-export?scope=public`],
  ["attendance.pdf", `/p/${token}/attendance/export?period=year`],
];

for (const [name, path] of routes) {
  const response = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie }, redirect: "manual" });
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFileSync(`${out}/${name}`, bytes);
  console.log(`${name} ${response.status} ${bytes.length} bytes`);
}

await profiles.setCardProfileQr(subject.id, admin.id, false);
await profiles.unpublishProfile(subject.id, admin.id);
await profiles.saveProfileDetails(subject.id, admin.id, { biography: null, skills: [], links: [] });
await profiles.saveProfileVisibility(subject.id, admin.id, DEFAULT_PROFILE_VISIBILITY);
