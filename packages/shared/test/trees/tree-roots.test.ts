import { describe, expect, test } from "bun:test";
import type { GrowthMedium } from "../../src/content/trees/growth";
import { Tree, type TreeGrowthConfig } from "../../src/content/trees/tree";

const GROWTH: TreeGrowthConfig = {
  maxLeafGrowthStage: 20,
  maxWoodGrowthStage: 20,
  maxBranchGrowthStage: 6,
  maxBranchDepth: 3,
  minimumBranchSeparation: 2,
  minimumCanopyHeight: 0,
  woodStrength: 100,
  branchStrength: 50,
  weightlessBranches: 1,
  leafSupportStageDifference: 3,
  strategicBias: 0,
  crownBalance: 0,
  maxRootGrowthStage: 6,
  maxRootDepth: 2,
  minimumRootBranchDepth: 1,
  rootStrength: 100,
  rootEnergyPerThickness: 0.5,
};

// The world below y=20 is soil; everything else refuses both media, so only
// root growth can act unless a test opens specific air cells.
const soilBelow = (surface: number) =>
  (_x: number, y: number, medium: GrowthMedium): boolean =>
    medium === "soil" && y > surface;

const soilCells = (...cells: [number, number][]) =>
  (x: number, y: number, medium: GrowthMedium): boolean =>
    medium === "soil" && cells.some(([cx, cy]) => cx === x && cy === y);

describe("taproots", () => {
  test("the trunk base grows a taproot into the soil below", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 2, parent: null }],
    });

    expect(tree.takeTurn(soilBelow(20), () => 0)).toBe(1);

    expect(tree.blockAt(12, 21)).toEqual({
      kind: "root",
      x: 12,
      y: 21,
      thickness: 1,
      parent: { x: 12, y: 20 },
      direction: { x: 0, y: 1 },
      depth: 1,
    });
  });

  test("a taproot cannot grow where there is no soil", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 2, parent: null }],
    });

    expect(tree.takeTurn(() => false, () => 0)).toBe(0);
    expect(tree.blockAt(12, 21)).toBeNull();
  });

  test("a root cannot attach to wood above the trunk base", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
        {
          kind: "root",
          x: 12,
          y: 18,
          thickness: 1,
          parent: { x: 12, y: 19 },
          direction: { x: 0, y: -1 },
          depth: 1,
        },
      ],
    })).toThrow("a root must face down or sideways");
  });
});

describe("root growth", () => {
  test("a young root extends in its own direction", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    });

    tree.takeTurn(soilCells([12, 22]), () => 0);

    expect(tree.blockAt(12, 22)).toEqual({
      kind: "root",
      x: 12,
      y: 22,
      thickness: 1,
      parent: { x: 12, y: 21 },
      direction: { x: 0, y: 1 },
      depth: 1,
    });
  });

  test("a down-root forks sideways one depth deeper", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
        {
          kind: "root",
          x: 12,
          y: 22,
          thickness: 1,
          parent: { x: 12, y: 21 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    });

    tree.takeTurn(soilCells([11, 22], [13, 22]), () => 0);

    expect(tree.blockAt(11, 22)).toEqual({
      kind: "root",
      x: 11,
      y: 22,
      thickness: 1,
      parent: { x: 12, y: 22 },
      direction: { x: -1, y: 0 },
      depth: 2,
    });
  });

  test("roots only fork at or below the minimum root-branch depth", () => {
    const treeAtDepth = (segments: number): Tree => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, minimumRootBranchDepth: 3 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        ...Array.from({ length: segments }, (_, index) => ({
          kind: "root" as const,
          x: 12,
          y: 21 + index,
          thickness: 1,
          parent: { x: 12, y: 20 + index },
          direction: { x: 0, y: 1 },
          depth: 1,
        })),
      ],
    });
    const plansRootAt = (tree: Tree, x: number, y: number): boolean =>
      tree.planActions(soilBelow(20)).some((group) =>
        group.actions.some(({ after }) => after.blockAt(x, y)?.kind === "root")
      );

    expect(plansRootAt(treeAtDepth(2), 11, 22)).toBe(false);
    expect(plansRootAt(treeAtDepth(3), 11, 23)).toBe(true);
  });

  test("roots do not fork past the configured depth", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, maxRootDepth: 1 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    });

    tree.takeTurn(soilCells([11, 21], [13, 21]), () => 0);

    expect(tree.blockAt(11, 21)).toBeNull();
    expect(tree.blockAt(13, 21)).toBeNull();
  });

  test("new roots keep their distance from other roots", () => {
    // The lateral fork at (11, 22) would sit directly beside the existing
    // lateral at (11, 21), matting the roots together.
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, maxLeafGrowthStage: 1 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 1 },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
        {
          kind: "root",
          x: 11,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 21 },
          direction: { x: -1, y: 0 },
          depth: 2,
        },
        {
          kind: "root",
          x: 12,
          y: 22,
          thickness: 1,
          parent: { x: 12, y: 21 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    });

    expect(tree.takeTurn(soilCells([11, 22], [13, 22]), sequence(0, 0))).toBe(1);

    expect(tree.blockAt(11, 22)).toBeNull();
    expect(tree.blockAt(13, 22)).toMatchObject({ kind: "root", direction: { x: 1, y: 0 } });
  });

  test("a root thicker than two needs root growth attached", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 2,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    });

    expect(tree.takeTurn(() => false, () => 0)).toBe(0);
    expect(tree.blockAt(12, 21)).toMatchObject({ thickness: 2 });
  });

  test("a root only carries rootStrength times its thickness", () => {
    const chain = (length: number) => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, rootStrength: 2, maxRootGrowthStage: 1 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        ...Array.from({ length }, (_, i) => ({
          kind: "root" as const,
          x: 12,
          y: 21 + i,
          thickness: 1,
          parent: { x: 12, y: 20 + i },
          direction: { x: 0, y: 1 },
          depth: 1,
        })),
      ],
    });

    // The taproot carries the two segments below it; a third exceeds 2 × 1.
    expect(() => chain(3)).not.toThrow();
    expect(() => chain(4)).toThrow("cannot draw 3 through thickness 1");

    const tree = chain(3);
    expect(tree.takeTurn(soilCells([12, 24]), () => 0)).toBe(0);
    expect(tree.blockAt(12, 24)).toBeNull();
  });

  test("a root cannot be thicker than its parent", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 3,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
        {
          kind: "root",
          x: 12,
          y: 22,
          thickness: 1,
          parent: { x: 12, y: 21 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    })).toThrow("a root cannot be thicker than its parent");
  });
});

describe("root energy", () => {
  test("production is the lesser of leaf and root capacity", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 0,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 4 },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    });

    expect(tree.leafEnergyPerSecond).toBe(1);
    expect(tree.rootEnergyPerSecond).toBe(0.5);
    expect(tree.energyProductionPerSecond).toBe(0.5);
  });

  test("a tree with no roots produces nothing from its leaves", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 0,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 4 },
      ],
    });

    expect(tree.energyProductionPerSecond).toBe(0);
  });

  test("roots beyond leaf capacity add nothing", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, rootEnergyPerThickness: 2 },
      energyProductionPerSecond: 0.5,
      energy: 0,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 1 },
        {
          kind: "root",
          x: 12,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      ],
    });

    expect(tree.energyProductionPerSecond).toBe(0.75);
  });
});

function sequence(...values: number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index];
    if (value === undefined) throw new Error("random sequence exhausted");
    index++;
    return value;
  };
}
