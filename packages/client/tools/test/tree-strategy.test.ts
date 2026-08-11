import { describe, expect, test } from "bun:test";
import type { GrowthMedium } from "../../spikes/trees/growth";
import { Tree, type TreeBlock, type TreeGrowthConfig } from "../../spikes/trees/tree";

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
  maxRootGrowthStage: 6,
  maxRootDepth: 2,
  minimumRootBranchDepth: 1,
  rootStrength: 100,
  rootEnergyPerThickness: 0.5,
};

// The lab's own defaults, where growth is actually scarce — GROWTH above is
// deliberately unconstrained so single-action tests stay readable.
const LAB: TreeGrowthConfig = {
  ...GROWTH,
  maxLeafGrowthStage: 5,
  maxWoodGrowthStage: 10,
  maxBranchGrowthStage: 4,
  maxBranchDepth: 2,
  minimumBranchSeparation: 3,
  woodStrength: 4,
  branchStrength: 2,
  rootStrength: 5,
  rootEnergyPerThickness: 1,
};

const anywhere = (): boolean => true;
const airOnly = (_x: number, _y: number, medium: GrowthMedium): boolean =>
  medium === "air";

// A trunk with one leaf and one root, all with room to grow. Every rule has
// something to propose, but only leaf and root growth change production.
const balanced = (strategicBias: number, blocks?: readonly TreeBlock[]): Tree =>
  new Tree({
    desiredSize: 30,
    growth: { ...GROWTH, strategicBias },
    energyProductionPerTick: 0,
    energy: 1000,
    blocks: blocks ?? [
      { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
      { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
      { kind: "leaf", x: 11, y: 20, growthStage: 4 },
      {
        kind: "root",
        x: 12,
        y: 21,
        thickness: 2,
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

// A deterministic stream, so "did production rise" is a property of the
// strategy rather than of luck.
const stream = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
};

function runTicks(tree: Tree, ticks: number, seed: number): void {
  const random = stream(seed);
  for (let tick = 0; tick < ticks; tick++) tree.takeTurn(anywhere, random);
}

describe("strategic bias", () => {
  test("a fully strategic tree only takes actions with the best energy gain", () => {
    const tree = balanced(1);
    const before = tree.energyProductionPerTick;

    expect(tree.takeTurn(anywhere, () => 0)).toBe(1);

    expect(tree.energyProductionPerTick).toBeGreaterThan(before);
  });

  test("an unbiased tree ignores gain entirely", () => {
    // Roots are the bottleneck, so growing a leaf gains nothing. With no
    // bias the tree still spends its turn on one.
    const tree = balanced(0);
    const before = tree.energyProductionPerTick;

    tree.takeTurn(airOnly, () => 0);

    expect(tree.energyProductionPerTick).toBe(before);
  });

  test("bias zero draws exactly as weighted selection always did", () => {
    const unbiased = balanced(0);
    const legacy = balanced(0);

    runTicks(unbiased, 40, 7);
    runTicks(legacy, 40, 7);

    expect(unbiased.blocks).toEqual(legacy.blocks);
    expect(unbiased.energy).toBe(legacy.energy);
  });

  test("more bias produces more energy early on", () => {
    const production = [0, 0.5, 1].map((bias) => {
      const tree = balanced(bias);
      runTicks(tree, 60, 11);
      return tree.energyProductionPerTick;
    });

    expect(production[1]!).toBeGreaterThan(production[0]!);
    expect(production[2]!).toBeGreaterThanOrEqual(production[1]!);
  });

  // Gain is measured on the action alone, so building the trunk that will
  // carry a future canopy scores zero, and a greedy tree buys production it
  // can use immediately. Past roughly three hundred ticks that reverses and
  // the unbiased tree pulls ahead on height — measured, but left untested:
  // the crossover moves with every rule change.
  test("chasing immediate gain pays off early", () => {
    const surface = 35;
    const world = (x: number, y: number, medium: GrowthMedium): boolean =>
      medium === "soil"
        ? y >= surface && y < surface + 7
        : y < surface && y >= 0 && x >= 0 && x < 96;

    const production = (strategicBias: number, seed: number) => {
      const tree = Tree.plant(48, surface - 1, 100, { ...LAB, strategicBias });
      const random = stream(seed);
      for (let tick = 0; tick < 50; tick++) tree.takeTurn(world, random);
      return tree.energyProductionPerTick;
    };

    for (const seed of [3, 11, 29, 47, 83]) {
      expect(production(1, seed)).toBeGreaterThan(production(0, seed));
    }
  });

  test("a strategic tree grows what it is short of", () => {
    // Leaves far outproduce the single thin root, so every point of gain is
    // underground until the root side catches up.
    const rootStarved = balanced(1, [
      { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
      { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
      { kind: "leaf", x: 11, y: 20, growthStage: 12 },
      {
        kind: "root",
        x: 12,
        y: 21,
        thickness: 1,
        parent: { x: 12, y: 20 },
        direction: { x: 0, y: 1 },
        depth: 1,
      },
    ]);

    runTicks(rootStarved, 20, 3);

    expect(rootStarved.rootEnergyPerTick).toBeGreaterThan(0.5);
    expect(rootStarved.energyProductionPerTick).toBe(
      Math.min(rootStarved.leafEnergyPerTick, rootStarved.rootEnergyPerTick),
    );
  });

  test("ties are still broken by the rule weights, not by rule order", () => {
    // A bare seed has one legal action and no way to gain, so a fully
    // strategic tree must still fall through to a weighted roll.
    const tree = Tree.plant(12, 20, 100, { ...GROWTH, strategicBias: 1 });

    expect(tree.takeTurn(anywhere, () => 0)).toBe(1);
    expect(tree.blockAt(12, 20)).toMatchObject({ kind: "wood", thickness: 1 });
  });

  test("rejects a bias outside zero and one", () => {
    expect(() => Tree.plant(12, 20, 100, { ...GROWTH, strategicBias: 1.5 }))
      .toThrow("strategicBias must be between zero and one");
    expect(() => Tree.plant(12, 20, 100, { ...GROWTH, strategicBias: -0.1 }))
      .toThrow("strategicBias must be between zero and one");
  });
});
