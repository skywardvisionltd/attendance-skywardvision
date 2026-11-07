import Link from "next/link";
import { ArrowUpRight, UserRoundSearch } from "lucide-react";
import type { DirectoryEntry } from "@/server/directory";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";

/**
 * One listed person. A card is a link only when there is a profile page behind it that still
 * resolves, so a visitor is never sent to an address that answers "this link no longer opens".
 */
export function DirectoryCard({ entry }: { entry: DirectoryEntry }) {
  const title = entry.displayName ?? entry.designation ?? "Name not shared";
  const badges = [entry.designation, entry.department].filter(
    (label): label is string => Boolean(label) && label !== title,
  );
  const hasDetail = Boolean(entry.biography) || entry.skills.length > 0;

  const body = (
    <>
      <div className="flex min-w-0 items-start gap-3.5">
        <Avatar name={title} photoUrl={entry.photograph} size="lg" tone="cyan" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-navy">{title}</p>
          {badges.length ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {badges.map((label) => (
                <Badge key={label} tone="neutral">
                  {label}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
        {entry.profileHref ? (
          <ArrowUpRight
            className="mt-1 size-4 shrink-0 text-ink-faint transition-colors group-hover:text-cyan-deep"
            aria-hidden
          />
        ) : null}
      </div>

      {entry.profileHref ? (
        <p className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-cyan-deep">
          View profile
        </p>
      ) : (
        <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-faint">
          <UserRoundSearch className="size-3.5" aria-hidden />
          {hasDetail ? "Details on file, page not published" : "No profile page published"}
        </p>
      )}
    </>
  );

  const shell =
    "flex flex-col justify-between rounded-[12px] border border-line bg-surface p-4 text-left shadow-card transition-colors";

  return entry.profileHref ? (
    <Link className={`${shell} group hover:border-cyan/40 hover:shadow-raised`} href={entry.profileHref}>
      {body}
    </Link>
  ) : (
    <div className={shell}>{body}</div>
  );
}
