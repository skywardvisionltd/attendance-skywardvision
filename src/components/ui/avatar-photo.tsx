"use client";

import { useState } from "react";
import {
  AvatarInitials,
  frameClass,
  type AvatarSize,
  type AvatarTone,
} from "@/components/ui/avatar-frame";

/**
 * `photo_url` is an admin-typed address, so it is routinely wrong: offline host, deleted file,
 * hotlink protection. When the fetch fails the initials avatar takes its place, and editing the
 * address in the form re-tries immediately — the roster never shows an empty circle.
 */
export function AvatarPhoto({
  src,
  name,
  size,
  tone,
  className = "",
}: {
  src: string;
  name: string;
  size: AvatarSize;
  tone: AvatarTone;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (failedSrc === src) {
    return <AvatarInitials className={className} name={name} size={size} tone={tone} />;
  }

  return (
    <span className={frameClass(size, tone, className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- photo_url is an arbitrary
          external address, so there is nothing for the Next.js optimizer to fetch. */}
      <img
        alt={`${name} photo`}
        className="size-full object-cover"
        onError={() => setFailedSrc(src)}
        src={src}
      />
    </span>
  );
}
