import { describe, expect, test } from "bun:test";
import { Tree, type TreeGrowthConfig } from "../../spikes/trees/tree";
import { TreeOccupancy } from "../../spikes/trees/treeOccupancy";

const growth: TreeGrowthConfig = {
  maxLeafGrowthStage: 5,
  maxWoodGrowthStage: 10,
  maxBranchGrowthStage: 4,
  maxBranchDepth: 2,
  minimumBranchSeparation: 3,
  minimumCanopyHeight: 1,
  woodStrength: 4,
  branchStrength: 2,
  weightlessBranches: 1,
  leafSupportStageDifference: 3,
  maxRootGrowthStage: 6,
  maxRootDepth: 2,
  minimumRootBranchDepth: 2,
  rootStrength: 5,
  rootEnergyPerThickness: 1,
  strategicBias: 0.6,
  crownBalance: 0,
};

describe("tree occupancy", () => {
  test("tracks added trees and committed changes", () => {
    const tree = Tree.plant(10, 20, 100, growth);
    const occupancy = new TreeOccupancy();
    occupancy.add(tree);

    expect(occupancy.treeAt(10, 20)).toBe(tree);
    occupancy.apply(tree, [{
      kind: "set",
      block: { kind: "wood", x: 10, y: 19, thickness: 1, parent: { x: 10, y: 20 } },
    }]);
    expect(occupancy.treeAt(10, 19)).toBe(tree);

    occupancy.apply(tree, [{ kind: "remove", x: 10, y: 19 }]);
    expect(occupancy.treeAt(10, 19)).toBeNull();
  });

  test("rejects overlaps and changes to positions a tree does not own", () => {
    const first = Tree.plant(10, 20, 100, growth);
    const second = Tree.plant(11, 20, 100, growth);
    const occupancy = new TreeOccupancy();
    occupancy.add(first);
    occupancy.add(second);

    expect(occupancy.occupiedByOther(first, 11, 20)).toBe(true);
    expect(() => occupancy.apply(first, [{
      kind: "set",
      block: { kind: "leaf", x: 11, y: 20, growthStage: 1 },
    }])).toThrow("tree growth overlaps another tree at (11, 20)");
    expect(() => occupancy.apply(first, [{ kind: "remove", x: 12, y: 20 }]))
      .toThrow("tree does not own removed position (12, 20)");
  });
});
