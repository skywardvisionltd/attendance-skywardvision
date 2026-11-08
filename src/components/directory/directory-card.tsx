import Link from "next/link";
import { ArrowUpRight, UserRoundSearch } from "lucide-react";
import type { DirectoryEntry } from "@/server/directory";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";

/**
 * One listed person: photograph, name, public identifier, role and department. A card is a link
 * only when a profile page still resolves behind it, so a visitor is never sent to a dead address.
 */
export function DirectoryCard({ entry }: { entry: DirectoryEntry }) {
  const title = entry.displayName ?? "Name not shared";

  const body = (
    <>
      <div className="flex min-w-0 items-start gap-3.5">
        <Avatar name={title} photoUrl={entry.photograph} size="lg" tone="cyan" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-navy">{title}</p>
          {entry.employeeCode ? (
            <p className="numeric mt-0.5 text-xs font-medium text-cyan-deep">
              {entry.employeeCode}
            </p>
          ) : null}
          {entry.designation ? (
            <p className="mt-1.5 truncate text-sm text-ink-soft">{entry.designation}</p>
          ) : null}
        </div>
        {entry.profileHref ? (
          <ArrowUpRight
            className="mt-1 size-4 shrink-0 text-ink-faint transition-colors group-hover:text-cyan-deep"
            aria-hidden
          />
        ) : null}
      </div>

      <div className="mt-4 flex min-h-6 flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
        {entry.department ? <Badge tone="neutral">{entry.department}</Badge> : <span />}
        {entry.profileHref ? (
          <span className="text-xs font-semibold uppercase tracking-[0.08em] text-cyan-deep">
            View profile
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-xs text-ink-faint">
            <UserRoundSearch className="size-3.5" aria-hidden />
            No page published
          </span>
        )}
      </div>
    </>
  );

  const shell =
    "flex h-full flex-col justify-between rounded-[12px] border border-line bg-surface p-4 text-left shadow-card transition-colors";

  return entry.profileHref ? (
    <Link
      className={`${shell} group hover:border-cyan/40 hover:shadow-raised`}
      href={entry.profileHref}
    >
      {body}
    </Link>
  ) : (
    <div className={shell}>{body}</div>
  );
}
