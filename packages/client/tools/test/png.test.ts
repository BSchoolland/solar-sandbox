import { describe, expect, test } from "bun:test";
import { decodePng, encodePng } from "../png";

describe("png codec", () => {
  test("roundtrips random RGBA exactly, including semi-transparent pixels", () => {
    const w = 23, h = 17;
    const rgba = new Uint8Array(w * h * 4);
    let seed = 42;
    for (let i = 0; i < rgba.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      rgba[i] = seed & 255;
    }
    const decoded = decodePng(encodePng(w, h, rgba));
    expect(decoded.width).toBe(w);
    expect(decoded.height).toBe(h);
    expect(decoded.rgba).toEqual(rgba);
  });

  test("decodes the shipped atlas and matches atlas.json dimensions", async () => {
    const dir = `${import.meta.dir}/../../src/assets`;
    const meta = await Bun.file(`${dir}/atlas.json`).json();
    const png = decodePng(new Uint8Array(await Bun.file(`${dir}/atlas.png`).arrayBuffer()));
    expect(png.width).toBe(meta.width);
    expect(png.height).toBe(meta.height);
  });

  test("rejects non-PNG bytes", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow("not a PNG");
  });
});
