import "server-only";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { admins } from "@/db/schema";
import { verifyPassword } from "@/lib/password";
import { createSession, destroySession, readSession } from "@/lib/session";

export type AdminUser = {
  id: string;
  username: string;
  fullName: string;
  email: string;
};

function toAdminUser(row: {
  id: string;
  username: string;
  fullName: string;
  email: string;
}): AdminUser {
  return { id: row.id, username: row.username, fullName: row.fullName, email: row.email };
}

export async function getAdmin(): Promise<AdminUser | null> {
  const session = await readSession();
  if (!session) return null;

  const [row] = await getDb()
    .select({
      id: admins.id,
      username: admins.username,
      fullName: admins.fullName,
      email: admins.email,
      sessionVersion: admins.sessionVersion,
    })
    .from(admins)
    .where(eq(admins.id, session.adminId))
    .limit(1);

  if (!row) return null;
  // A cookie sealed before a credential change is dead, whoever presents it.
  if (session.ver !== row.sessionVersion) return null;

  return toAdminUser(row);
}

export async function requireAdmin(): Promise<AdminUser> {
  const admin = await getAdmin();
  if (!admin) redirect("/login");
  return admin;
}

export async function signIn(email: string, password: string): Promise<AdminUser | null> {
  const [row] = await getDb()
    .select()
    .from(admins)
    .where(eq(admins.email, email.trim().toLowerCase()))
    .limit(1);

  if (!row) return null;
  if (!(await verifyPassword(password, row.passwordHash))) return null;

  await createSession(row.id, row.sessionVersion);

  await getDb()
    .update(admins)
    .set({ lastLoginAt: new Date() })
    .where(eq(admins.id, row.id));

  return toAdminUser(row);
}

export async function signOut(): Promise<void> {
  await destroySession();
}
