import dotenv from "dotenv";
import { neon } from "@neondatabase/serverless";
dotenv.config({ path: ".env.local", override: true });
const sql = neon(process.env.DATABASE_URL!);
const c = await sql`select (select count(*) from employee_public_profiles)::int as profiles, (select count(*) from share_tokens)::int as tokens, (select count(*) from directory_settings)::int as dirs`;
console.log('COUNTS', JSON.stringify(c[0]));
