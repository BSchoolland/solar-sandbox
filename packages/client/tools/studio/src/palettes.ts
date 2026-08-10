import type { Color } from "./state";

export interface Palette {
  name: string;
  colors: Color[];
}

// Two 16-color starters so the studio is useful with no downloads. Anything
// else comes in via Lospec .hex import, which is authoritative — if a built-in
// swatch looks off against the source, re-import it.
const BUILT_IN_HEX: Record<string, string[]> = {
  "pico-8": [
    "000000", "1d2b53", "7e2553", "008751", "ab5236", "5f574f", "c2c3c7", "fff1e8",
    "ff004d", "ffa300", "ffec27", "00e436", "29adff", "83769c", "ff77a8", "ffccaa",
  ],
  "sweetie-16": [
    "1a1c2c", "5d275d", "b13e53", "ef7d57", "ffcd75", "a7f070", "38b764", "257179",
    "29366f", "3b5dc9", "41a6f6", "73eff7", "f4f4f4", "94b0c2", "566c86", "333c57",
  ],
};

// the project's own palette; selected on first run when nothing is remembered
export const DEFAULT_PALETTE = "solar-32";

const hexToColor = (hex: string): Color => {
  const n = parseInt(hex, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 };
};

export const BUILT_IN: Palette[] = Object.entries(BUILT_IN_HEX).map(([name, hexes]) => ({
  name,
  colors: hexes.map(hexToColor),
}));

// Lospec .hex format: one 6-digit hex per line, optional leading #.
export function parseHexPalette(name: string, text: string): Palette {
  const colors = text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^#/, ""))
    .filter((line) => line.length > 0 && !line.startsWith(";"))
    .map((line) => {
      if (!/^[0-9a-f]{6}$/i.test(line)) throw new Error(`bad palette line: ${line}`);
      return hexToColor(line);
    });
  if (colors.length === 0) throw new Error("palette file has no colors");
  return { name, colors };
}

// Weighted RGB distance — a cheap stand-in for perceptual distance that is
// good enough to pick the intended swatch when eyedropping off-palette art.
const distance = (a: Color, b: Color): number => {
  const dr = a.r - b.r, dg = a.g - b.g, db = a.b - b.b;
  return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
};

export function nearest(palette: Palette, c: Color): Color {
  let best = palette.colors[0]!;
  let bestD = Infinity;
  for (const p of palette.colors) {
    const d = distance(p, c);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return { ...best, a: c.a };
}

export function offPaletteCount(palette: Palette, data: Uint8Array): number {
  const seen = new Set<number>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    if (seen.has(key)) continue;
    seen.add(key);
  }
  const legal = new Set(palette.colors.map((c) => (c.r << 16) | (c.g << 8) | c.b));
  let count = 0;
  for (const key of seen) if (!legal.has(key)) count++;
  return count;
}
