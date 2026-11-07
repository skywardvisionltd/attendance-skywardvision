import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";

loadEnv({ path: ".env.local" });

const { getDb } = await import("@/db/client");
const { employees, employeePublicProfiles, directorySettings } = await import("@/db/schema");

const profiles = await getDb()
  .select({
    employee: employees.fullName,
    employeeStatus: employees.status,
    state: employeePublicProfiles.status,
    listing: employeePublicProfiles.directoryListing,
    cardQr: employeePublicProfiles.cardProfileQr,
    biography: employeePublicProfiles.biography,
    skills: employeePublicProfiles.skills,
    links: employeePublicProfiles.links,
    visibility: employeePublicProfiles.visibility,
    password: employeePublicProfiles.passwordHash,
  })
  .from(employeePublicProfiles)
  .innerJoin(employees, eq(employees.id, employeePublicProfiles.employeeId))
  .orderBy(employees.fullName);

for (const row of profiles) {
  console.log(
    `${row.employee} · ${row.employeeStatus} · ${row.state} · listed=${String(row.listing)} · ` +
      `cardQr=${String(row.cardQr)} · pw=${row.password ? "set" : "none"} · ` +
      `bio="${(row.biography ?? "").slice(0, 58)}" · skills=${JSON.stringify(row.skills)} · ` +
      `links=${JSON.stringify(row.links)} · vis=${JSON.stringify(row.visibility)}`,
  );
}

const dir = await getDb().select().from(directorySettings);
for (const row of dir) {
  console.log(
    `directory: enabled=${String(row.enabled)} pw=${row.passwordHash ? "set" : "none"} ` +
      `desc="${(row.description ?? "").slice(0, 58)}"`,
  );
}
