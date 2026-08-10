import { describe, expect, test } from "bun:test";
import { BLOCK_SPRITE_GROUPS, ENTITY_SPRITES, isVariantOf } from "../../src/atlasManifest";
import { decodePng } from "../png";

// The seam that broke twice: art edited in the studio drifting from what the
// game reads. This asserts the shipped atlas satisfies the manifest, so a
// deleted or misnamed sprite fails here instead of at runtime.
const dir = `${import.meta.dir}/../../src/assets`;
const meta = await Bun.file(`${dir}/atlas.json`).json();
const names = Object.keys(meta.sprites as Record<string, number[]>);

describe("shipped atlas satisfies the manifest", () => {
  test("every registered block has at least one variant", () => {
    const missing = BLOCK_SPRITE_GROUPS.filter((g) => !names.some((n) => isVariantOf(n, g.name))).map((g) => g.name);
    expect(missing).toEqual([]);
  });

  test("every sprite the renderer reads by name exists", () => {
    expect(ENTITY_SPRITES.filter((n) => !names.includes(n))).toEqual([]);
  });

  test("no sprite sits outside a block group or the entity list", () => {
    const orphans = names.filter(
      (n) => !ENTITY_SPRITES.includes(n) && !BLOCK_SPRITE_GROUPS.some((g) => isVariantOf(n, g.name)),
    );
    expect(orphans).toEqual([]);
  });

  test("sprite rects lie inside the sheet and match the PNG", async () => {
    const png = decodePng(new Uint8Array(await Bun.file(`${dir}/atlas.png`).arrayBuffer()));
    expect([png.width, png.height]).toEqual([meta.width, meta.height]);
    const outside = Object.entries(meta.sprites as Record<string, number[]>)
      .filter(([, r]) => r[0]! + r[2]! > meta.width || r[1]! + r[3]! > meta.height)
      .map(([name]) => name);
    expect(outside).toEqual([]);
  });
});
