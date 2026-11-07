import Image from "next/image";

const FULL_LOGO = { src: "/SKYWARD_LOGO.svg", width: 500, height: 180 } as const;
/** Same lockup with the wordmark knocked out to white, for navy surfaces. */
const FULL_LOGO_DARK = { src: "/SKYWARD_LOGO_Dark_MODE.svg", width: 500, height: 180 } as const;
const ICON_LOGO = { src: "/SKYWARD_LOGO_ICON.svg", width: 1600, height: 1600 } as const;

/**
 * The supplied vector assets are served as-is: `unoptimized` keeps Next.js off the
 * path of re-encoding them. Height comes from `heightClass`, `w-auto` keeps the native
 * ratio, and `max-w-none` is required because Preflight's `img { max-width: 100% }`
 * collapses a shrink-to-fit wrapper — the logo would render at zero width.
 *
 * `loading="eager"` because every one of these sits in the shell header: it is in the first
 * viewport and, on the login page, it *is* the Largest Contentful Paint element. Lazy-loading it
 * would make the browser wait for a mark it needs before it can paint the page.
 */
function BrandMark({
  asset,
  alt,
  className,
  heightClass,
}: {
  asset: { src: string; width: number; height: number };
  alt: string;
  className?: string;
  heightClass: string;
}) {
  return (
    <Image
      src={asset.src}
      alt={alt}
      width={asset.width}
      height={asset.height}
      unoptimized
      loading="eager"
      className={`max-w-none w-auto shrink-0 ${heightClass} ${className ?? ""}`}
    />
  );
}

export function BrandLogo({
  heightClass = "h-9",
  className = "",
  tone = "light",
}: {
  heightClass?: string;
  className?: string;
  /** `dark` sits on a navy surface; `light` sits on white. */
  tone?: "light" | "dark";
}) {
  return (
    <BrandMark
      asset={tone === "dark" ? FULL_LOGO_DARK : FULL_LOGO}
      alt="Skyward Vision"
      heightClass={heightClass}
      className={className}
    />
  );
}

export function BrandIcon({
  heightClass = "h-8",
  className = "",
  alt = "Skyward Vision",
}: {
  heightClass?: string;
  className?: string;
  alt?: string;
}) {
  return (
    <BrandMark asset={ICON_LOGO} alt={alt} heightClass={heightClass} className={className} />
  );
}

/** The lockup used wherever the mark sits beside the product name. */
export function BrandHeader({
  variant = "light",
  compact = false,
}: {
  variant?: "light" | "dark";
  compact?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <span
        className={`flex size-11 shrink-0 items-center justify-center rounded-[10px] ${
          variant === "dark" ? "bg-surface" : "bg-surface ring-1 ring-line"
        }`}
      >
        <BrandIcon heightClass="h-7" />
      </span>
      {!compact && (
        <span className="flex min-w-0 flex-col leading-tight">
          <span
            className={`truncate text-sm font-semibold ${
              variant === "dark" ? "text-surface" : "text-navy"
            }`}
          >
            Skyward Vision
          </span>
          <span
            className={`truncate text-xs ${variant === "dark" ? "text-surface/60" : "text-ink-soft"}`}
          >
            Attendance Portal
          </span>
        </span>
      )}
    </div>
  );
}
