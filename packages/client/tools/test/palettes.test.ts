import { describe, expect, test } from "bun:test";
import { BUILT_IN, nearest, offPaletteCount, parseHexPalette, type Palette } from "../studio/src/palettes";

const PAL: Palette = {
  name: "tiny",
  colors: [
    { r: 0, g: 0, b: 0, a: 255 },
    { r: 255, g: 255, b: 255, a: 255 },
    { r: 255, g: 0, b: 0, a: 255 },
  ],
};

describe("palette parsing", () => {
  test("reads Lospec .hex, tolerating # prefixes, blank lines and comments", () => {
    const p = parseHexPalette("test", "#1a1c2c\n\nb13e53\n; a comment\nFFCD75\n");
    expect(p.colors).toEqual([
      { r: 26, g: 28, b: 44, a: 255 },
      { r: 177, g: 62, b: 83, a: 255 },
      { r: 255, g: 205, b: 117, a: 255 },
    ]);
  });

  test("rejects malformed lines and empty files", () => {
    expect(() => parseHexPalette("t", "not-a-color")).toThrow("bad palette line");
    expect(() => parseHexPalette("t", "\n\n")).toThrow("no colors");
  });

  test("built-ins are well formed", () => {
    expect(BUILT_IN.length).toBeGreaterThan(0);
    for (const p of BUILT_IN) {
      expect(p.colors.length).toBeGreaterThan(0);
      for (const c of p.colors) {
        for (const ch of [c.r, c.g, c.b]) expect(ch).toBeGreaterThanOrEqual(0), expect(ch).toBeLessThanOrEqual(255);
        expect(c.a).toBe(255);
      }
    }
  });
});

describe("snapping", () => {
  test("picks the closest swatch and preserves alpha", () => {
    expect(nearest(PAL, { r: 250, g: 10, b: 10, a: 128 })).toEqual({ r: 255, g: 0, b: 0, a: 128 });
    expect(nearest(PAL, { r: 20, g: 20, b: 20, a: 255 })).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    expect(nearest(PAL, { r: 240, g: 240, b: 240, a: 255 })).toEqual({ r: 255, g: 255, b: 255, a: 255 });
  });

  test("an exact palette color snaps to itself", () => {
    for (const c of PAL.colors) expect(nearest(PAL, c)).toEqual(c);
  });
});

describe("off-palette detection", () => {
  const pixels = (colors: [number, number, number, number][]) =>
    new Uint8Array(colors.flat());

  test("counts distinct illegal colors, ignoring fully transparent pixels", () => {
    expect(offPaletteCount(PAL, pixels([[255, 0, 0, 255], [0, 0, 0, 255]]))).toBe(0);
    expect(offPaletteCount(PAL, pixels([[7, 7, 7, 255], [8, 8, 8, 255]]))).toBe(2);
    // same illegal color twice counts once
    expect(offPaletteCount(PAL, pixels([[7, 7, 7, 255], [7, 7, 7, 255]]))).toBe(1);
    // transparent pixels are not art
    expect(offPaletteCount(PAL, pixels([[9, 9, 9, 0]]))).toBe(0);
  });
});
