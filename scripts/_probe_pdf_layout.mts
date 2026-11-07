/**
 * Reads the text placements out of the Phase 4 PDFs — position, size and words in draw order — so a
 * layout can be checked on paper without a rasteriser. Temporary.
 */
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const WINANSI_HIGH: Record<number, string> = {
  0x91: "\u2018", 0x92: "\u2019", 0x93: "\u201c", 0x94: "\u201d",
  0x95: "\u2022", 0x96: "\u2013", 0x97: "\u2014", 0x99: "\u2122",
  0xa0: " ", 0xa9: "\u00a9", 0xae: "\u00ae", 0xb0: "\u00b0", 0xd7: "\u00d7",
};

function decodeHex(hex: string): string {
  let text = "";
  for (const pair of hex.match(/.{2}/g) ?? []) {
    const code = Number.parseInt(pair, 16);
    text += WINANSI_HIGH[code] ?? String.fromCharCode(code);
  }
  return text;
}

function decodeLiteral(raw: string): string {
  return raw.replace(/\\(\d{1,3}|.)/g, (all, token: string) => {
    if (/^\d+$/.test(token)) {
      const code = Number.parseInt(token, 10);
      return WINANSI_HIGH[code] ?? String.fromCharCode(code);
    }
    return token;
  });
}

function streams(bytes: Buffer): string[] {
  const file = bytes.toString("latin1");
  const ends = [...file.matchAll(/endstream/g)].map((match) => match.index);
  const out: string[] = [];

  for (const match of file.matchAll(/(?<!end)stream\r?\n/g)) {
    const start = match.index + match[0].length;
    for (const stop of ends.filter((offset) => offset > start)) {
      const chunk = Buffer.from(file.slice(start, stop).replace(/\r?\n$/, ""), "latin1");
      try {
        out.push(inflateSync(chunk).toString("latin1"));
        break;
      } catch {
        // wrong end offset, or an image rather than a content stream — try the next one
      }
    }
  }
  return out;
}

type Placed = { x: number; top: number; size: number; text: string };

function placements(content: string, pageHeight: number): Placed[] {
  const placed: Placed[] = [];
  let x = 0;
  let y = 0;
  let size = 0;

  const tokens = content.matchAll(
    /\/(\w+)\s+([\d.]+)\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|<([0-9A-Fa-f\s]+)>\s*Tj|\(((?:\\.|[^\\()])*)\)\s*Tj|\[([^\]]*)\]\s*TJ/g,
  );

  for (const token of tokens) {
    const [, font, fontSize, a, , , , tx, ty, hexRun, literalRun, arrayRun] = token;

    if (font !== undefined) {
      size = Number(fontSize);
      continue;
    }
    if (a !== undefined) {
      x = Number(tx);
      y = Number(ty);
      continue;
    }

    const emit = (text: string) => {
      if (text.trim() === "") return;
      placed.push({ x: Number(x.toFixed(2)), top: Number((pageHeight - y).toFixed(2)), size, text });
    };

    if (hexRun !== undefined) emit(decodeHex(hexRun.replace(/\s+/g, "")));
    else if (literalRun !== undefined) emit(decodeLiteral(literalRun));
    else if (arrayRun !== undefined) {
      let line = "";
      for (const part of arrayRun.matchAll(/<([0-9A-Fa-f\s]+)>|\(((?:\\.|[^\\()])*)\)/g)) {
        line += part[1] !== undefined ? decodeHex(part[1].replace(/\s+/g, "")) : decodeLiteral(part[2]!);
      }
      emit(line);
    }
  }

  return placed.sort((one, two) => one.top - two.top || one.x - two.x);
}

for (const [name, height] of [
  ["card.pdf", 242.7],
  ["profile-internal.pdf", 841.89],
  ["profile-public.pdf", 841.89],
  ["attendance.pdf", 841.89],
] as const) {
  const bytes = readFileSync(`C:/Users/muham/AppData/Local/Temp/sv_docs/${name}`);
  const box = bytes.toString("latin1").match(/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\]/);
  const width = Number(box?.[1] ?? 0);
  const realHeight = Number(box?.[2] ?? height);

  console.log(`\n=== ${name}  ${width} x ${realHeight}`);
  for (const content of streams(bytes)) {
    for (const item of placements(content, realHeight)) {
      const outside = item.x < 0 || item.x > width || item.top < 0 || item.top > realHeight;
      console.log(
        `${outside ? "!!" : "  "} base=${String(item.top).padStart(7)} x=${String(item.x).padStart(7)} ${String(item.size).padStart(5)}  ${JSON.stringify(item.text)}`,
      );
    }
  }
}
