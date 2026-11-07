import type { ReactNode } from "react";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAdmin } from "@/lib/auth";

async function SessionGate(): Promise<ReactNode> {
  const admin = await getAdmin();
  redirect(admin ? "/dashboard" : "/login");
}

export default function RootPage() {
  return (
    <Suspense fallback={null}>
      <SessionGate />
    </Suspense>
  );
}
