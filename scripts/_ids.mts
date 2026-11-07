import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
const { listEmployees } = await import("@/server/queries/employees");
for (const e of await listEmployees()) console.log(e.id, e.employeeCode);
