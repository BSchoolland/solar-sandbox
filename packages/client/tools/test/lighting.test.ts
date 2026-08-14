import { describe, expect, test } from "bun:test";
import { createWorld, DEFAULT_PLANET } from "@game/shared";
import { TREE_KIND, type TreeBlock, type TreeState } from "@game/shared/trees";
import { createLightmap } from "../../src/render/lighting";
import { worldLightMaterials } from "../../src/render/lightMaterials";
import { TREE_RENDER_KIND } from "../../src/content/trees/treeRender";

const COLUMNS = 5;
const WINDOW_TOP = -2;

function treeBlockSkyAccess(block: TreeBlock): { block: number; below: number } {
  const world = createWorld({ ...DEFAULT_PLANET, columns: COLUMNS, rows: 3 });
  const tree: TreeState = {
    id: 1,
    kind: TREE_KIND,
    speciesId: 0,
    anchorU: 2,
    anchorV: -1,
    blocks: [block],
  };
  world.objects = [tree];
  const lighting = TREE_RENDER_KIND.lighting(world.config);
  lighting.sync(world.objects);
  const lightmap = createLightmap(
    world.config,
    COLUMNS,
    5,
    worldLightMaterials(world, [lighting]),
  );
  lightmap.compute(0, WINDOW_TOP, []);

  const alphaAt = (u: number, v: number): number => {
    const row = v - WINDOW_TOP;
    return lightmap.out[(row * COLUMNS + u) * 4 + 3]! / 255;
  };
  return { block: alphaAt(2, -1), below: alphaAt(2, 0) };
}

describe("tree lighting", () => {
  test("wood and foliage transmit different amounts of skylight", () => {
    const wood = treeBlockSkyAccess({
      kind: "wood",
      x: 0,
      y: 0,
      thickness: 1,
      parent: null,
    });
    const foliage = treeBlockSkyAccess({
      kind: "leaf",
      x: 0,
      y: 0,
      growthStage: 1,
    });

    expect(wood.block).toBeGreaterThan(foliage.block);
    expect(foliage.block).toBeGreaterThan(0.4);
    expect(wood.block).toBeLessThan(1);
    expect(wood.below).toBeGreaterThan(0.4);
    expect(foliage.below).toBeGreaterThan(0.4);
  });
});
