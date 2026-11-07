import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { neon } from "@neondatabase/serverless";
const url = process.env.DATABASE_URL!;
const sql = neon(url);
const tables = ["admins","company_settings","departments","employees","qr_credentials","attendance_events"];
for (const t of tables) {
  const r = await sql.query(`select count(*)::int as n from ${t}`);
  console.log(t, r[0]?.n);
}
const emp = await sql.query(`select employee_code, full_name, status, department_id, (photo_url is not null) as has_photo from employees order by employee_code limit 30`);
console.log(JSON.stringify(emp));
const adm = await sql.query(`select id, email, full_name, last_login_at from admins`);
console.log(JSON.stringify(adm));
const cs = await sql.query(`select id, company_name, timezone, standard_check_in, standard_check_out, late_grace_minutes, working_days, public_directory_enabled from company_settings`);
console.log(JSON.stringify(cs));
const dept = await sql.query(`select id, name, active from departments order by name`);
console.log(JSON.stringify(dept));
const evt = await sql.query(`select type, occurred_at, employee_id from attendance_events order by occurred_at desc limit 10`);
console.log(JSON.stringify(evt));
