import Link from "next/link";
import { hrefWith, type Params } from "@/components/ui/pagination";

export type RangePreset = { label: string; from: string; to: string };

/**
 * Quick ranges are plain links: the server query decides the window, so the numbers on
 * screen always match what was fetched rather than what a client-side clock thinks.
 */
export function RangePresets({
  basePath,
  params,
  presets,
  from,
  to,
}: {
  basePath: string;
  params: Params;
  presets: RangePreset[];
  from: string;
  to: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">
        Quick ranges
      </span>
      {presets.map((preset) => {
        const active = preset.from === from && preset.to === to;

        return (
          <Link
            aria-current={active ? "true" : undefined}
            className={`h-8 inline-flex items-center rounded-full border px-3 text-xs font-medium transition-colors ${
              active
                ? "border-navy bg-navy text-surface"
                : "border-line bg-surface text-ink hover:border-cyan hover:text-cyan-deep"
            }`}
            href={hrefWith(basePath, params, {
              from: preset.from,
              to: preset.to,
              page: undefined,
            })}
            key={preset.label}
          >
            {preset.label}
          </Link>
        );
      })}
    </div>
  );
}
