/**
 * Phase 4, Part 15: one cold request to each surface, plus the warm one behind it, against whatever
 * server `COLD_BASE` points at. The numbers land in §7 of `docs/deployment.md`.
 *
 * The public pages are only worth timing against a live link, so the script opens one for the
 * subject employee, takes its readings, and puts the branch back as it found it — closed if it was
 * closed. Nothing prints an address: paths are built in memory and only route labels, status codes
 * and durations reach the console.
 */
import { createHmac } from "node:crypto";
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env.local" });

const BASE = process.env.COLD_BASE ?? "http://localhost:3122";
// This process has no request to read a host from, so the share addresses are built on the server
// being measured. Same trick the public-page suite uses.
process.env.APP_URL ??= BASE;

const { asc, eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, directorySettings, employeePublicProfiles, employees } = await import("@/db/schema");
const profiles = await import("@/server/profiles");
const directory = await import("@/server/directory");
const { DEFAULT_PROFILE_VISIBILITY } = await import("@/server/validation");

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("no admin in the database");

const [subject] = await getDb()
  .select({ id: employees.id, name: employees.fullName })
  .from(employees)
  .where(eq(employees.status, "active"))
  .orderBy(asc(employees.createdAt))
  .limit(1);
if (!subject) throw new Error("no active employee to publish for the measurement");

const [profileBefore] = await getDb()
  .select({ status: employeePublicProfiles.status, visibility: employeePublicProfiles.visibility })
  .from(employeePublicProfiles)
  .where(eq(employeePublicProfiles.employeeId, subject.id))
  .limit(1);
const [directoryBefore] = await getDb()
  .select({ enabled: directorySettings.enabled })
  .from(directorySettings)
  .limit(1);

const body = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 1_200_000, ver: admin.ver }),
).toString("base64url");
const session = `${body}.${createHmac("sha256", process.env.AUTH_SECRET!).update(body).digest("base64url")}`;

async function hit(path: string, auth: boolean) {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, {
    headers: auth ? { cookie: `sv_session=${session}` } : {},
    redirect: "manual",
  });
  const length = (await response.arrayBuffer()).byteLength;
  return { ms: Math.round(performance.now() - started), code: response.status, kb: Math.round(length / 1024) };
}

const pathOf = (url: string) => new URL(url).pathname;

try {
  // The attendance surface is only reachable through a page that shows attendance, so every field is
  // opened for the run and put back afterwards.
  await profiles.saveProfileVisibility(subject.id, admin.id, {
    displayName: true,
    photograph: true,
    designation: true,
    department: true,
    employeeCode: true,
    email: true,
    phone: true,
    attendance: true,
  });
  const profilePathValue = pathOf((await profiles.publishProfile(subject.id)).url);
  const directoryPathValue = pathOf((await directory.enableDirectory()).url);

  const surfaces: { label: string; path: string; auth: boolean }[] = [
    { label: "/login (sign-in form)", path: "/login", auth: false },
    { label: "/api/health", path: "/api/health", auth: false },
    { label: "/p/<address that does not resolve>", path: "/p/not-a-real-address", auth: false },
    { label: "/p/<published profile>", path: profilePathValue, auth: false },
    { label: "/p/<profile>/attendance", path: `${profilePathValue}/attendance`, auth: false },
    { label: "/directory/<token>", path: directoryPathValue, auth: false },
    { label: "/dashboard (overview)", path: "/dashboard", auth: true },
    { label: "/dashboard/employees (roster)", path: "/dashboard/employees", auth: true },
    { label: "/dashboard/face-scanner", path: "/dashboard/face-scanner", auth: true },
    { label: "/dashboard/face-scanner/faces", path: "/dashboard/face-scanner/faces", auth: true },
    { label: "/dashboard/face-scanner/faces/new", path: "/dashboard/face-scanner/faces/new", auth: true },
    { label: "employee card PDF", path: `/dashboard/employees/${subject.id}/card-export`, auth: true },
    { label: "public profile PDF", path: `/dashboard/employees/${subject.id}/profile-export`, auth: true },
    { label: "attendance history CSV", path: `/dashboard/attendance/employees/${subject.id}/export?format=csv`, auth: true },
    { label: "report CSV", path: "/dashboard/reports/export?format=csv&from=2026-01-01&to=2026-12-31", auth: true },
    { label: "public attendance PDF", path: `${profilePathValue}/attendance/export`, auth: false },
  ];

  console.log(`node ${process.version} · ${BASE} · subject page opened for the run`);
  console.log("surface                                cold        warm");

  for (const surface of surfaces) {
    const cold = await hit(surface.path, surface.auth);
    const warm = await hit(surface.path, surface.auth);
    console.log(
      `${surface.label.padEnd(38)} ${String(cold.ms).padStart(5)}ms ${String(warm.ms).padStart(5)}ms  ${cold.code} ${String(cold.kb).padStart(4)}KB`,
    );
  }
} finally {
  const restore = {
    ...DEFAULT_PROFILE_VISIBILITY,
    ...(profileBefore?.visibility ?? {}),
  } as typeof DEFAULT_PROFILE_VISIBILITY;
  await profiles.saveProfileVisibility(subject.id, admin.id, restore);
  if ((profileBefore?.status ?? "draft") !== "published") {
    await profiles.revokeProfileLink(subject.id);
  }
  if (!directoryBefore?.enabled) {
    await directory.disableDirectory();
  }
  const [profileAfter] = await getDb()
    .select({ status: employeePublicProfiles.status })
    .from(employeePublicProfiles)
    .where(eq(employeePublicProfiles.employeeId, subject.id))
    .limit(1);
  const [directoryAfter] = await getDb()
    .select({ enabled: directorySettings.enabled })
    .from(directorySettings)
    .limit(1);
  console.log(
    `state handed back: profile ${profileAfter?.status ?? "absent"} (found ${profileBefore?.status ?? "absent"}), ` +
      `directory ${directoryAfter?.enabled ? "open" : "closed"} (found ${directoryBefore?.enabled ? "open" : "closed"})`,
  );
}
