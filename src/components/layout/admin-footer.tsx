"use client";

import { LogOut } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { logoutAction } from "@/server/actions/auth";
import type { AdminUser } from "@/lib/auth";

export function AdminFooter({
  admin,
  collapsed = false,
  tone = "light",
}: {
  admin: AdminUser;
  /** Icon-only stack, for the collapsed desktop rail. */
  collapsed?: boolean;
  tone?: "light" | "dark";
}) {
  const dark = tone === "dark";

  const signOut = (
    <form action={logoutAction}>
      <button
        aria-label="Sign out"
        className={`size-9 rounded-[8px] transition-colors ${
          dark
            ? "text-surface/60 hover:bg-navy-hover hover:text-surface"
            : "text-ink-soft hover:bg-navy/5 hover:text-navy"
        }`}
        title="Sign out"
        type="submit"
      >
        <LogOut className="mx-auto size-4" aria-hidden />
      </button>
    </form>
  );

  if (collapsed) {
    return (
      <div
        className={`flex flex-col items-center gap-2 border-t px-2 py-4 ${
          dark ? "border-navy-soft" : "border-line"
        }`}
      >
        <Avatar name={admin.fullName} size="sm" tone={dark ? "solid" : "cyan"} />
        {signOut}
      </div>
    );
  }

  return (
    <div
      className={`flex items-center gap-3 border-t px-4 py-4 ${
        dark ? "border-navy-soft" : "border-line"
      }`}
    >
      <Avatar name={admin.fullName} size="sm" tone={dark ? "solid" : "cyan"} />
      <div className="min-w-0 flex-1 leading-tight">
        <p
          className={`truncate text-[13px] font-semibold ${dark ? "text-surface" : "text-navy"}`}
        >
          {admin.fullName}
        </p>
        <p className={`truncate text-xs ${dark ? "text-surface/55" : "text-ink-soft"}`}>
          {admin.email}
        </p>
      </div>
      {signOut}
    </div>
  );
}
