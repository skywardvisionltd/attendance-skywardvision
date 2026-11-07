import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL!);
console.log("admins:", JSON.stringify(await sql.query(`select id, username, email, session_version from admins order by username`)));
console.log("sessions:", JSON.stringify(await sql.query(`select s.id, e.employee_code, s.work_date, s.status, s.late, s.source, s.check_in_at, s.check_out_at, s.duration_seconds from attendance_sessions s join employees e on e.id = s.employee_id order by s.work_date`), null, 1));
console.log("events linked:", JSON.stringify(await sql.query(`select count(*) filter (where session_id is null) as unlinked, count(*) as total from attendance_events`)));
console.log("qr cols:", JSON.stringify(await sql.query(`select column_name, is_nullable, data_type from information_schema.columns where table_name='qr_credentials' order by ordinal_position`)));
console.log("indexes:", JSON.stringify(await sql.query(`select indexname from pg_indexes where tablename in ('attendance_sessions','qr_credentials','admins') order by indexname`)));
