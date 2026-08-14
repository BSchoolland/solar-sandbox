import { describe, expect, test } from "bun:test";
import { DEFAULT_TREE_SPECIES } from "@game/shared/trees";
import { compositeInk, composeTree } from "../../src/content/trees/treeComposite";
import { INK, treeInk } from "../../src/content/trees/treeArt";

describe("tree species palette", () => {
  test("the migrated default palette preserves every ink color", () => {
    expect(treeInk(DEFAULT_TREE_SPECIES.colors)).toEqual(INK);
  });

  test("palette changes recolor a composite without changing its structure", () => {
    const composite = composeTree([
      { kind: "wood", x: 0, y: 0, thickness: 1, parent: null },
      { kind: "leaf", x: 0, y: -1, growthStage: 1 },
    ]);
    const recolored = {
      ...DEFAULT_TREE_SPECIES.colors,
      bark: "#010203",
      canopy: "#040506",
    };

    expect(compositeInk(composite, recolored)).not.toEqual(compositeInk(composite));
    expect(composite.cells).toHaveLength(composite.width * composite.height);
    expect(compositeInk(composite, recolored)).toHaveLength(composite.cells.length);
  });
});
