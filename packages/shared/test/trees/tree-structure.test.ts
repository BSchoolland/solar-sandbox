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

describe("branch growth", () => {
  test("a thin trunk branch does not limit trunk thickness", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 10, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 8, parent: { x: 12, y: 20 } },
        { kind: "wood", x: 12, y: 18, thickness: 6, parent: { x: 12, y: 19 } },
        { kind: "wood", x: 12, y: 17, thickness: 4, parent: { x: 12, y: 18 } },
        { kind: "wood", x: 12, y: 16, thickness: 2, parent: { x: 12, y: 17 } },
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
    })).not.toThrow();
  });

  test("a side branch does not satisfy the trunk's inline child limiter", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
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

    tree.takeTurn(() => false, sequence(0, 0));

    expect(tree.blockAt(12, 20)).toMatchObject({ thickness: 2 });
  });

  test("extends forward into air", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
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

    tree.takeTurn(
      occupiable([10, 20], [9, 20], [10, 19], [10, 21]),
      sequence(0, 0),
    );

    expect(tree.blockAt(10, 20)).toEqual({
      kind: "branch",
      x: 10,
      y: 20,
      thickness: 1,
      parent: { x: 11, y: 20 },
      direction: { x: -1, y: 0 },
      depth: 1,
    });
  });

  test("pushes a leaf directly ahead while extending", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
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
        { kind: "leaf", x: 10, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(
      occupiable([9, 20], [9, 21], [10, 19], [10, 21]),
      sequence(0, 0),
    );

    expect(tree.blockAt(10, 20)).toMatchObject({
      kind: "branch",
      parent: { x: 11, y: 20 },
      direction: { x: -1, y: 0 },
      depth: 1,
    });
    expect(tree.blocks.filter((block) => block.kind === "leaf")).toHaveLength(2);
    expect(tree.blockAt(9, 20)).toEqual({
      kind: "leaf",
      x: 9,
      y: 20,
      growthStage: 1,
    });
    expect(tree.blockAt(13, 20)?.kind).toBe("leaf");
  });

  test("a branch at or below thickness three may recurse perpendicularly", () => {
    const tree = recursiveBranchCandidate(GROWTH);

    tree.takeTurn(
      occupiable([10, 19], [12, 19], [11, 18], [11, 20]),
      sequence(0, 0.25),
    );

    expect(tree.blockAt(11, 19)).toEqual({
      kind: "branch",
      x: 11,
      y: 19,
      thickness: 1,
      parent: { x: 11, y: 20 },
      direction: { x: 0, y: -1 },
      depth: 2,
    });
  });

  test("does not recurse past the configured depth", () => {
    const tree = recursiveBranchCandidate({ ...GROWTH, maxBranchDepth: 1 });

    tree.takeTurn(() => false, sequence(0, 0));

    expect(tree.blockAt(11, 19)?.kind).toBe("leaf");
  });

  test("same-facing roots must exceed their configured separation", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, minimumBranchSeparation: 2 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 3, parent: { x: 12, y: 20 } },
        { kind: "wood", x: 12, y: 18, thickness: 3, parent: { x: 12, y: 19 } },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        {
          kind: "branch",
          x: 11,
          y: 18,
          thickness: 1,
          parent: { x: 12, y: 18 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        { kind: "leaf", x: 13, y: 18, growthStage: 1 },
      ],
    })).toThrow("same-facing branch roots");
  });

  test("rejects growth that would place same-facing roots too close", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, minimumBranchSeparation: 2 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 3, parent: { x: 12, y: 20 } },
        { kind: "wood", x: 12, y: 18, thickness: 3, parent: { x: 12, y: 19 } },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        { kind: "leaf", x: 11, y: 18, growthStage: 1 },
        { kind: "leaf", x: 13, y: 18, growthStage: 1 },
      ],
    });

    tree.takeTurn(
      occupiable([10, 18], [11, 17], [11, 19]),
      sequence(0, 0),
    );

    expect(tree.blockAt(11, 18)?.kind).toBe("leaf");
  });
});

describe("branch clearance", () => {
  test("does not create a branch beside solid ground", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
        { kind: "leaf", x: 11, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(occupiable([10, 20], [11, 19]), sequence(0, 0));

    expect(tree.blockAt(11, 20)?.kind).toBe("leaf");
  });

  test("does not extend a branch beside solid ground", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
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
        { kind: "leaf", x: 10, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(occupiable([9, 20], [10, 19]), sequence(0, 0));

    expect(tree.blockAt(10, 20)?.kind).toBe("leaf");
  });

  test("does not create a branch beside non-parent wood", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 3, parent: { x: 12, y: 20 } },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 3,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        { kind: "leaf", x: 11, y: 19, growthStage: 1 },
      ],
    });

    tree.takeTurn(occupiable([10, 19], [11, 18]), sequence(0, 0));

    expect(tree.blockAt(11, 19)?.kind).toBe("leaf");
    expect(tree.blockAt(12, 20)).toMatchObject({ thickness: 4 });
  });
});

describe("branch dropping", () => {
  test("a trunk at capacity can drop a branch and everything depending on it", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, woodStrength: 2, branchStrength: 1, weightlessBranches: 0 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        {
          kind: "branch",
          x: 10,
          y: 20,
          thickness: 1,
          parent: { x: 11, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        { kind: "leaf", x: 9, y: 20, growthStage: 4 },
        { kind: "leaf", x: 8, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(() => false, sequence(0, 0));

    expect(tree.blocks).toEqual([
      { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
    ]);
    expect(tree.energy).toBe(99);
  });
});

describe("leaf shedding", () => {
  test("thickens wood while removing unsupported leaves and their dependents", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: GROWTH,
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 2, parent: { x: 12, y: 20 } },
        { kind: "leaf", x: 11, y: 20, growthStage: 4 },
        { kind: "leaf", x: 10, y: 20, growthStage: 1 },
      ],
    });

    tree.takeTurn(() => false, sequence(0, 0));

    expect(tree.blockAt(12, 20)).toMatchObject({ thickness: 4 });
    expect(tree.blocks.filter((block) => block.kind === "leaf")).toHaveLength(0);
    expect(tree.blocks.filter((block) => block.kind === "branch")).toHaveLength(0);
    expect(tree.energy).toBe(99);
  });
});

describe("structural weight", () => {
  test("branch strength must be lower than trunk strength", () => {
    expect(() => Tree.plant(
      12,
      20,
      100,
      { ...GROWTH, branchStrength: GROWTH.woodStrength },
    )).toThrow("branchStrength must be lower than woodStrength");
  });

  test("wood can carry descendant weight up to its capacity", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, woodStrength: 1, branchStrength: 0.5 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
      ],
    })).not.toThrow();
  });

  test("wood capacity includes all structural descendants", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, woodStrength: 1, branchStrength: 0.5 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
        { kind: "wood", x: 12, y: 18, thickness: 1, parent: { x: 12, y: 19 } },
      ],
    })).toThrow("cannot support 2 weight");
  });

  test("weightless branches still weigh on branch parents", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, branchStrength: 0.5 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 1,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
        {
          kind: "branch",
          x: 10,
          y: 20,
          thickness: 1,
          parent: { x: 11, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
      ],
    })).toThrow("branch at (11, 20) cannot support 1 weight");
  });

  test("branches at or below the weightless threshold weigh nothing on trunks", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, woodStrength: 0.1, branchStrength: 0.05 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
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
    })).not.toThrow();
  });

  test("branches above the threshold use their full weight on trunks", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, woodStrength: 0.5, branchStrength: 0.25 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 2, parent: null },
        {
          kind: "branch",
          x: 11,
          y: 20,
          thickness: 2,
          parent: { x: 12, y: 20 },
          direction: { x: -1, y: 0 },
          depth: 1,
        },
      ],
    })).toThrow("wood at (12, 20) cannot support 2 weight");
  });

  test("leaves add no structural weight", () => {
    expect(() => new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, woodStrength: 0.01, branchStrength: 0.005 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "leaf", x: 11, y: 20, growthStage: 20 },
      ],
    })).not.toThrow();
  });

  test("rejects growth that would exceed an ancestor's capacity", () => {
    const tree = new Tree({
      desiredSize: 30,
      growth: { ...GROWTH, woodStrength: 1, branchStrength: 0.5 },
      energyProductionPerSecond: 0,
      energy: 100,
      blocks: [
        { kind: "wood", x: 12, y: 20, thickness: 1, parent: null },
        { kind: "wood", x: 12, y: 19, thickness: 1, parent: { x: 12, y: 20 } },
      ],
    });

    tree.takeTurn((x, y) => x === 12 && y === 18, sequence(0, 0));

    expect(tree.blockAt(12, 18)).toBeNull();
    expect(tree.blockAt(12, 20)).toMatchObject({ thickness: 2 });
  });
});

function recursiveBranchCandidate(growth: TreeGrowthConfig): Tree {
  return new Tree({
    desiredSize: 30,
    growth,
    energyProductionPerSecond: 0,
    energy: 100,
    blocks: [
      { kind: "wood", x: 12, y: 20, thickness: 3, parent: null },
      {
        kind: "branch",
        x: 11,
        y: 20,
        thickness: 2,
        parent: { x: 12, y: 20 },
        direction: { x: -1, y: 0 },
        depth: 1,
      },
      {
        kind: "branch",
        x: 10,
        y: 20,
        thickness: 1,
        parent: { x: 11, y: 20 },
        direction: { x: -1, y: 0 },
        depth: 1,
      },
      { kind: "leaf", x: 13, y: 20, growthStage: 1 },
      { kind: "leaf", x: 11, y: 19, growthStage: 1 },
    ],
  });
}

function occupiable(
  ...positions: ReadonlyArray<readonly [number, number]>
): (x: number, y: number) => boolean {
  return (x, y) => positions.some(([allowedX, allowedY]) => x === allowedX && y === allowedY);
}

function sequence(...values: number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index];
    if (value === undefined) throw new Error("random sequence exhausted");
    index++;
    return value;
  };
}
