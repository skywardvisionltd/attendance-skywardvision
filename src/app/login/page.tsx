import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { count } from "drizzle-orm";
import { getDb } from "@/db/client";
import { admins } from "@/db/schema";
import { BrandLogo } from "@/components/brand/brand";
import { LoginForm } from "@/components/login-form";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Sign in — Skyward Vision" };

async function AdminSetupNotice() {
  await connection();
  const [row] = await getDb().select({ n: count() }).from(admins);

  if ((row?.n ?? 0) > 0) return null;

  return (
    <p className="rounded-[8px] border border-cyan/25 bg-cyan-tint px-3.5 py-2.5 text-xs leading-relaxed text-navy">
      No admin account exists in this database yet. Create the first one with
      <code className="ml-1 rounded bg-surface px-1.5 py-0.5 font-mono text-[11px]">
        npm run admin:create -- &lt;email&gt; &lt;password&gt; &lt;name&gt;
      </code>
    </p>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10 sm:px-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-start gap-4">
          <BrandLogo heightClass="h-10" />
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold tracking-tight text-navy sm:text-2xl">
              Attendance portal
            </h1>
            <p className="text-sm text-ink-soft">
              Admin sign-in for the employee roster and attendance records.
            </p>
          </div>
        </div>

        <Card>
          <LoginForm />
          <div className="mt-4 flex flex-col gap-3">
            <Suspense fallback={null}>
              <AdminSetupNotice />
            </Suspense>
            <p className="text-xs leading-relaxed text-ink-faint">
              Employees do not get login accounts — records are created and maintained here by the
              admin.
            </p>
          </div>
        </Card>
      </div>
    </main>
  );
}
