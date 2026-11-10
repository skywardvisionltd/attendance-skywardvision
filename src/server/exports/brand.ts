import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The design tokens from `src/app/globals.css`, repeated as print-ready hexes. A PDF has no
 * stylesheet, so this is the one place the palette is written down for the document exports.
 */
export const PALETTE = {
  surface: "#FFFFFF",
  navy: "#101727",
  navySoft: "#1C2536",
  cyan: "#0196C8",
  cyanDeep: "#017BA3",
  cyanTint: "#E8F5FA",
  ink: "#333333",
  inkSoft: "#5F6B7D",
  inkFaint: "#8B95A5",
  canvas: "#F6F8FB",
  line: "#E4E8EF",
  lineSoft: "#EEF1F6",
  positive: "#1A7A52",
  caution: "#8A6414",
  negative: "#A83A32",
} as const;

/** A4 portrait in points — the size every document export other than the ID card is drawn on. */
export const A4 = { width: 595.28, height: 841.89 } as const;

/** CR80 portrait, the ISO card size an ID card is printed at (54 × 85.6 mm). */
export const CARD = { width: 153.1, height: 242.7 } as const;

/** pdfkit's built-in Helvetica covers Latin-1 plus these punctuation code points. */
const EXTRA_SAFE = new Set([
  0x20ac, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2013, 0x2014, 0x2020, 0x2021, 0x2022,
  0x2026, 0x2030, 0x2039, 0x203a, 0x2122, 0x0192, 0x02c6, 0x02dc, 0x0160, 0x0161, 0x017d, 0x017e,
  0x0152, 0x0153,
]);

function isEncodable(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || EXTRA_SAFE.has(code);
}

/** A name Helvetica cannot encode becomes "?" rather than failing the whole export. */
export function pdfText(value: string): string {
  return [...value].map((character) => (isEncodable(character) ? character : "?")).join("");
}

const logoCache = new Map<string, string | null>();

/** The three lockups the app ships: `SKYWARD_LOGO.svg` and its knocked-out and icon-only variants. */
export type LogoAsset = "SKYWARD_LOGO" | "SKYWARD_LOGO_Dark_MODE" | "SKYWARD_LOGO_ICON";

/**
 * The supplied logos declare their colours in a `<style>` block, which svg-to-pdfkit ignores
 * (it reads presentation attributes only). The classes are resolved to their own declared
 * fills before drawing, so each asset appears exactly as designed — no recolouring, no redraw.
 */
export function logoSvg(asset: LogoAsset = "SKYWARD_LOGO"): string | null {
  const cached = logoCache.get(asset);
  if (cached !== undefined) return cached;
  try {
    const raw = readFileSync(join(process.cwd(), "public", `${asset}.svg`), "utf8");
    const styleBlock = raw.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
    const fills = new Map<string, string>();

    let svg = raw;
    if (styleBlock) {
      for (const [, selector, body] of styleBlock[1].matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
        const fill = body.match(/fill:\s*([^;}]+)/i);
        if (fill) fills.set(selector, fill[1].trim());
      }
      svg = raw.replace(styleBlock[0], "");
    }

    const resolved = svg.replace(/class="([^"]+)"/g, (match, names: string) => {
      for (const name of names.split(/\s+/)) {
        const fill = fills.get(name);
        if (fill) return `fill="${fill}"`;
      }
      return match;
    });
    logoCache.set(asset, resolved);
    return resolved;
  } catch {
    logoCache.set(asset, null);
    return null;
  }
}

let logoPngCache: Buffer | null | undefined;

/**
 * ExcelJS cannot place an SVG, so the workbook gets the raster lockup lifted out of the owner's
 * own attendance template. It is the same mark as `SKYWARD_LOGO.svg`, and the same rule applies:
 * absent, the sheet is still produced and the merged band simply stays blank.
 */
export function logoPng(): Buffer | null {
  if (logoPngCache !== undefined) return logoPngCache;
  try {
    logoPngCache = readFileSync(join(process.cwd(), "public", "SKYWARD_LOGO.png"));
  } catch {
    logoPngCache = null;
  }
  return logoPngCache;
}
