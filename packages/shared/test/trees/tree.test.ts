import { describe, expect, test } from "bun:test";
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

const plant = (x: number, y: number, energy: number): Tree =>
  Tree.plant(x, y, energy, GROWTH);

describe("Tree planting", () => {
  test("a planted tree is one seed with starting energy and no income", () => {
    const tree = plant(12, 20, 75);

    expect(tree.blocks).toEqual([{ kind: "seed", x: 12, y: 20 }]);
    expect(tree.energy).toBe(75);
    expect(tree.energyProductionPerSecond).toBe(0);
  });

  test("owns copies of its blocks", () => {
    const seed = { kind: "seed" as const, x: 12, y: 20 };
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 10,
      blocks: [seed],
    });

    seed.x = 99;

    expect(tree.hasBlock(12, 20)).toBe(true);
    expect(tree.blocks).toEqual([{ kind: "seed", x: 12, y: 20 }]);
  });
  test("rejects duplicate block positions", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 10,
      blocks: [
        { kind: "seed", x: 12, y: 20 },
        { kind: "seed", x: 12, y: 20 },
      ],
    })).toThrow("duplicate block position (12, 20)");
  });
});

describe("energy-driven growth", () => {
  test("uses a square-root growth chance", () => {
    expect(plant(0, 0, 1).growthChance).toBeCloseTo(0.1);
    expect(plant(0, 0, 10).growthChance).toBeCloseTo(Math.sqrt(10) / 10);
    expect(plant(0, 0, 100).growthChance).toBe(1);
  });

  test("one energy gives a ten-percent chance to act", () => {
    const succeeds = plant(0, 0, 1);
    const fails = plant(0, 0, 1);

    expect(succeeds.takeTurn(() => true, sequence(0.099, 0))).toBe(1);
    expect(succeeds.energy).toBe(0);
    expect(fails.takeTurn(() => true, sequence(0.1))).toBe(0);
    expect(fails.energy).toBe(1);
  });

  test("takes at most one action per tick", () => {
    const tree = plant(12, 20, 100);

    expect(tree.takeTurn(() => true, () => 0)).toBe(1);
    expect(tree.energy).toBe(99);
    expect(tree.size).toBe(1);
  });
});

describe("temporary growth", () => {
  test("the first action replaces the seed with size-one wood", () => {
    const tree = plant(12, 20, 100);

    tree.takeTurn(() => true, () => 0);

    expect(tree.blocks).toEqual([
      { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
    ]);
    expect(tree.blockAt(12, 19)).toBeNull();
  });

  test("new wood grows only in the cell directly above", () => {
    const tree = plant(12, 20, 100);

    tree.takeTurn(() => true, () => 0);
    tree.takeTurn(() => true, () => 0);

    expect(tree.blockAt(12, 19)).toMatchObject({
      kind: "wood",
      thickness: 1,
      parent: { x: 12, y: 20 },
    });
    expect(tree.blocks.every((block) => block.x === 12)).toBe(true);
  });

  test("an unsupported wood tip treats empty space above it as thickness zero", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 1, parent: null }],
    });

    expect(tree.takeTurn(() => false, () => 0)).toBe(1);
    expect(tree.blockAt(12, 20)).toMatchObject({ kind: "wood", thickness: 2 });
    expect(tree.takeTurn(() => false, () => 0)).toBe(0);
  });

  test("wood with a real child can grow beyond thickness two", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
      ],
    });

    tree.takeTurn(() => false, () => 0);

    expect(tree.blockAt(12, 20)).toMatchObject({ kind: "wood", thickness: 3 });
  });

  test("does not spend energy when no growth action fits", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 2, parent: null }],
    });

    expect(tree.takeTurn(() => false, () => 0)).toBe(0);
    expect(tree.energy).toBe(100);
  });

  test("wood remains the same thickness or one or two smaller than its parent", () => {
    const tree = plant(12, 60, 500);
    let state = 7;
    const random = () => {
      state = (state * 16807) % 2147483647;
      return (state - 1) / 2147483646;
    };

    for (let tick = 0; tick < 100; tick++) {
      tree.takeTurn((x, y) => x >= 0 && y >= 0, random);
    }

    for (const block of tree.blocks) {
      if (block.kind !== "wood" || !block.parent) continue;
      const parent = tree.blockAt(block.parent.x, block.parent.y);
      expect(parent?.kind).toBe("wood");
      if (parent?.kind !== "wood") continue;
      expect(parent.thickness - block.thickness).toBeGreaterThanOrEqual(0);
      expect(parent.thickness - block.thickness).toBeLessThanOrEqual(2);
    }
  });
});

describe("growth configuration", () => {
  test("copies the configuration when planted", () => {
    const growth: TreeGrowthConfig = {
      maxLeafGrowthStage: 5,
      maxWoodGrowthStage: 8,
      maxBranchGrowthStage: 4,
      maxBranchDepth: 2,
      minimumBranchSeparation: 3,
      minimumCanopyHeight: 2,
      woodStrength: 4,
      branchStrength: 2,
      weightlessBranches: 1,
      leafSupportStageDifference: 3,
      strategicBias: 0.5,
      crownBalance: 0,
      maxRootGrowthStage: 5,
      maxRootDepth: 3,
      minimumRootBranchDepth: 2,
      rootStrength: 4,
      rootEnergyPerThickness: 0.25,
    };
    const tree = Tree.plant(12, 20, 100, growth);

    growth.maxWoodGrowthStage = 99;

    expect(tree.growth).toEqual({
      maxLeafGrowthStage: 5,
      maxWoodGrowthStage: 8,
      maxBranchGrowthStage: 4,
      maxBranchDepth: 2,
      minimumBranchSeparation: 3,
      minimumCanopyHeight: 2,
      woodStrength: 4,
      branchStrength: 2,
      weightlessBranches: 1,
      leafSupportStageDifference: 3,
      strategicBias: 0.5,
      crownBalance: 0,
      maxRootGrowthStage: 5,
      maxRootDepth: 3,
      minimumRootBranchDepth: 2,
      rootStrength: 4,
      rootEnergyPerThickness: 0.25,
    });
  });

  test("requires non-negative canopy and root-branch minima", () => {
    expect(() => Tree.plant(12, 20, 100, {
      ...GROWTH,
      minimumCanopyHeight: -1,
    })).toThrow("minimumCanopyHeight cannot be negative");
    expect(() => Tree.plant(12, 20, 100, {
      ...GROWTH,
      minimumRootBranchDepth: -1,
    })).toThrow("minimumRootBranchDepth cannot be negative");
  });

  test("only plans leaves at or above the minimum canopy height", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, minimumCanopyHeight: 1 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 1, parent: null }],
    });

    const actions = tree.planActions(() => true).flatMap((group) => group.actions);

    expect(actions.some(({ after }) => after.blockAt(11, 20)?.kind === "leaf")).toBe(false);
    expect(actions.some(({ after }) => after.blockAt(12, 19)?.kind === "leaf")).toBe(true);
  });

  test("does not extend a branch below the minimum canopy height", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, minimumCanopyHeight: 2 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
        { kind: "wood", x: 12, y: 18, thickness: 1, parent: { x: 12, y: 19 } },
        { kind: "wood", x: 12, y: 17, thickness: 1, parent: { x: 12, y: 18 } },
        {
          kind: "branch",
          x: 11,
          y: 17,
          thickness: 1,
          parent: { x: 12, y: 17 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        {
          kind: "branch",
          x: 11,
          y: 18,
          thickness: 1,
          parent: { x: 11, y: 17 },
          direction: { x: 0, y: 1 },
          depth: 2,
        },
      ],
    });

    const actions = tree.planActions(() => true).flatMap((group) => group.actions);

    expect(actions.some(({ after }) => after.blockAt(11, 19)?.kind === "branch")).toBe(false);
  });

  test("stops leaves at their configured maximum stage", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, maxLeafGrowthStage: 2 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 2 },
      ],
    });

    tree.takeTurn(() => false, () => 0);

    expect(tree.blockAt(11, 20)).toMatchObject({ kind: "leaf", growthStage: 2 });
  });

  test("stops wood at its configured maximum stage", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, maxWoodGrowthStage: 1 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 1, parent: null }],
    });

    tree.takeTurn(() => false, () => 0);

    expect(tree.blockAt(12, 20)).toMatchObject({ kind: "wood", thickness: 1 });
  });

  test("uses the configured stage difference for leaf propagation", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, leafSupportStageDifference: 2 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 22, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 21, thickness: 2, parent: { x: 12, y: 22 } },
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: { x: 12, y: 21 } },
        { kind: "leaf", x: 11, y: 20, growthStage: 3 },
      ],
    });

    tree.takeTurn((x, y) => x === 11 && (y === 21 || y === 22), sequence(0, 0.999));

    expect(tree.blockAt(11, 21)).toMatchObject({ kind: "leaf", growthStage: 1 });
  });
});

describe("leaves", () => {
  test("places stage-one leaves beside size-three wood", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
      ],
    });

    tree.takeTurn((x, y) => x === 11 && (y === 20 || y === 21), sequence(0, 0.999));

    expect(tree.blockAt(11, 20)).toEqual({ kind: "leaf", x: 11, y: 20, growthStage: 1 });
  });

  test("does not place leaves below wood or beside wood thicker than three", () => {
    const below = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 2, parent: null }],
    });
    const thick = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 4, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 2, parent: { x: 12, y: 20 } },
      ],
    });

    below.takeTurn((x, y, medium) => medium === "air" && x === 12 && y === 21, () => 0);
    thick.takeTurn((x, y) => x === 11 && y === 20, () => 0);

    expect(below.blockAt(12, 21)).toBeNull();
    expect(thick.blockAt(11, 20)).toBeNull();
  });

  test("a stage-four leaf can place a stage-one leaf in any cardinal direction", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 22, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 21, thickness: 2, parent: { x: 12, y: 22 } },
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: { x: 12, y: 21 } },
        { kind: "leaf", x: 11, y: 20, growthStage: 4 },
      ],
    });

    tree.takeTurn((x, y) => x === 11 && (y === 21 || y === 22), sequence(0, 0.999));

    expect(tree.blockAt(11, 21)).toEqual({ kind: "leaf", x: 11, y: 21, growthStage: 1 });
  });

  test("a leaf only two stages older cannot place a new leaf", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 3 },
      ],
    });

    tree.takeTurn((x, y) => x === 11 && y === 21, () => 0);

    expect(tree.blockAt(11, 21)).toBeNull();
  });

  test("growing a leaf one stage costs one energy", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, maxRootGrowthStage: 1 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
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

    tree.takeTurn(() => false, sequence(0, 0.999));

    expect(tree.blockAt(11, 20)).toMatchObject({ kind: "leaf", growthStage: 2 });
    expect(tree.energy).toBe(99.25);
  });

  test("each leaf stage produces one quarter energy per tick when roots keep up", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0.5,
      energy: 0,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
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
      ],
    });

    expect(tree.energyProductionPerSecond).toBe(1.5);
    tree.takeTurn(() => false, sequence(0.999));
    expect(tree.energy).toBe(1.5);
  });

  test("an alternate leaf chain can keep leaves valid when their wood becomes too thick", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 2, parent: { x: 12, y: 20 } },
        { kind: "leaf", x: 11, y: 19, growthStage: 7 },
        { kind: "leaf", x: 11, y: 20, growthStage: 4 },
        { kind: "leaf", x: 10, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(() => false, sequence(0, 0));

    expect(tree.blockAt(12, 20)).toMatchObject({ kind: "wood", thickness: 4 });
  });

  test("wood pushes a leaf ahead when growing into it", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [{ kind: "wood", x: 12, y: 20, thickness: 1, parent: null }],
    });

    tree.takeTurn(
      (x, y) => x === 12 && (y === 19 || y === 20),
      sequence(0, 0.999),
    );
    expect(tree.blockAt(12, 19)?.kind).toBe("leaf");

    tree.takeTurn((x, y) => x === 12 && (y === 18 || y === 19), () => 0);

    expect(tree.blockAt(12, 19)).toMatchObject({
      kind: "wood",
      thickness: 1,
      parent: { x: 12, y: 20 },
    });
    expect(tree.blockAt(12, 18)).toEqual({
      kind: "leaf",
      x: 12,
      y: 18,
      growthStage: 1,
    });
    expect(tree.blocks.filter((block) => block.kind === "leaf")).toHaveLength(1);
    expect(tree.energy).toBe(98);
  });
  test("does not overwrite a leaf when it cannot be pushed", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "leaf", x: 12, y: 19, growthStage: 1 },
      ],
    });

    tree.takeTurn(() => false, sequence(0, 0));

    expect(tree.blockAt(12, 19)?.kind).toBe("leaf");
    expect(tree.blockAt(12, 20)).toMatchObject({ thickness: 2 });
  });

  test("a pushed leaf crushes the leaf it is shoved into", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "leaf", x: 12, y: 19, growthStage: 4 },
        { kind: "leaf", x: 12, y: 18, growthStage: 1 },
      ],
    });

    tree.takeTurn(() => false, () => 0);

    expect(tree.blockAt(12, 19)).toMatchObject({ kind: "wood", thickness: 1 });
    expect(tree.blockAt(12, 18)).toEqual({
      kind: "leaf",
      x: 12,
      y: 18,
      growthStage: 4,
    });
    expect(tree.blocks.filter((block) => block.kind === "leaf")).toHaveLength(1);
  });

  test("no leaf grows in the cell resting on foreign ground", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
      ],
    });

    // (11, 20) is open air, but (11, 21) beneath it is not the tree's.
    tree.takeTurn((x, y) => x === 11 && y === 20, sequence(0, 0.999));

    expect(tree.blockAt(11, 20)).toBeNull();
  });

  test("a root in the soil does not let a leaf grow on the ground", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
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
          x: 11,
          y: 21,
          thickness: 1,
          parent: { x: 12, y: 21 },
          direction: { x: -1, y: 0 },
          depth: 2,
        },
      ],
    });

    tree.takeTurn((x, y) => x === 11 && y === 20, sequence(0, 0.999));

    expect(tree.blockAt(11, 20)).toBeNull();
  });

  test("a leaf may rest on the tree's own wood", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
      ],
    });

    // (11, 19) sits directly on the tree's own branch at (11, 20).
    tree.takeTurn(
      (x, y) => (x === 11 && y === 19) || (x === 11 && y === 20),
      sequence(0, 0.999),
    );

    expect(tree.blockAt(11, 19)).toMatchObject({ kind: "leaf", growthStage: 1 });
  });
});

describe("branches", () => {
  test("leaf support lets a trunk thicken from two to three", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(() => false, () => 0);

    expect(tree.blockAt(12, 20)).toMatchObject({ kind: "wood", thickness: 3 });
    expect(tree.blockAt(11, 20)?.kind).toBe("leaf");
  });

  test("a branch cannot replace a leaf resting on foreign ground", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(
      (x, y) => (x === 10 && y === 20) || (x === 11 && y === 19),
      () => 0,
    );

    expect(tree.blockAt(11, 20)?.kind).toBe("leaf");
  });

  test("a root in the soil does not let a branch grow on the ground", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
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
      ],
    });

    tree.takeTurn(
      (x, y) => (x === 10 && y === 20) || (x === 11 && y === 19),
      () => 0,
    );

    expect(tree.blockAt(11, 20)?.kind).toBe("leaf");
  });

  test("a thickness-one trunk may replace a side leaf with a branch", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(
      (x, y) =>
        (x === 10 && y === 20) ||
        (x === 11 && y === 19) ||
        (x === 11 && y === 21),
      () => 0,
    );

    expect(tree.blockAt(11, 20)).toEqual({
      kind: "branch",
      x: 11,
      y: 20,
      thickness: 1,
      parent: { x: 12, y: 20 },
      direction: { x: -1, y: 0 },
      depth: 1,
    });
  });

  test("branches stop at the configured branch maximum", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, maxWoodGrowthStage: 3, maxBranchGrowthStage: 2 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        { kind: "leaf", x: 13, y: 20, growthStage: 1 },
      ],
    });

    for (let tick = 0; tick < 10; tick++) tree.takeTurn(() => false, () => 0);

    expect(tree.blockAt(11, 20)).toMatchObject({ kind: "branch", thickness: 2 });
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
