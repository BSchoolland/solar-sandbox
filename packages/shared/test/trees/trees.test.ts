import { describe, expect, test } from "bun:test";
import {
  DEFAULT_PLANET,
  generatePlanetState,
  hashWorld,
  topSolidRowAt,
} from "../../src";
import {
  asTree,
  DEFAULT_TREE_SPECIES,
  Tree,
  TreeOccupancy,
  TREE_KIND,
  applyTreeBlockChanges,
  attemptTreeGrowth,
  TREE,
  type TreeBlock,
  type TreeState,
} from "../../src/content/trees";

const seedling = (anchorU = 0): TreeState => ({
  id: 1,
  speciesId: DEFAULT_TREE_SPECIES.id,
  anchorU,
  anchorV: -1,
  blocks: [{ kind: "seed", x: 0, y: 0 }],
});

describe("tree world state", () => {
  test("shared block changes preserve planner materialization order", () => {
    const blocks: TreeBlock[] = [
      { kind: "wood", x: 0, y: 0, thickness: 1, parent: null },
      { kind: "leaf", x: 0, y: -1, growthStage: 1 },
    ];
    const tree = new Tree({
      desiredSize: 1,
      energyProductionPerSecond: 0,
      energy: 100,
      age: 0,
      growth: DEFAULT_TREE_SPECIES.growth,
      blocks,
    });
    const extension = tree.planActions(() => true)
      .flatMap((group) => group.actions)
      .find((planned) => planned.action.name === "extend trunk");
    if (!extension) throw new Error("expected a trunk extension");

    expect(applyTreeBlockChanges(blocks, extension.action.changes)).toEqual(
      extension.after.blocks,
    );
  });

  test("occupancy wraps world columns while tree blocks stay anchor-relative", () => {
    const tree: TreeState = {
      ...seedling(DEFAULT_PLANET.columns - 1),
      blocks: [
        { kind: "wood", x: 0, y: 0, thickness: 1, parent: null },
        {
          kind: "branch",
          x: 1,
          y: 0,
          thickness: 1,
          parent: { x: 0, y: 0 },
          direction: { x: 1, y: 0 },
          depth: 1,
        },
      ],
    };
    const occupancy = new TreeOccupancy(DEFAULT_PLANET.columns, [tree]);

    expect(occupancy.blockAt(0, -1)?.treeId).toBe(tree.id);
    expect(occupancy.blockAt(DEFAULT_PLANET.columns, -1)?.treeId).toBe(tree.id);
  });

  test("occupancy applies and removes wrapped block changes", () => {
    const tree = seedling(7);
    const occupancy = new TreeOccupancy(8, [tree]);
    const leaf: TreeBlock = { kind: "leaf", x: 1, y: -1, growthStage: 1 };

    occupancy.apply(tree, [{ kind: "set", block: leaf }]);
    expect(occupancy.blockAt(0, -2)).toEqual({ treeId: tree.id, block: leaf });
    expect(occupancy.occupiedByOther(tree.id, 0, -2)).toBe(false);
    expect(occupancy.occupiedByOther(2, 0, -2)).toBe(true);

    occupancy.apply(tree, [{ kind: "remove", x: 1, y: -1 }]);
    expect(occupancy.blockAt(0, -2)).toBeNull();
    expect(() => occupancy.apply(tree, [{ kind: "remove", x: 1, y: -1 }]))
      .toThrow("does not own removed position");
  });

  test("occupancy rejects overlap and removal by another tree", () => {
    const first = seedling(7);
    const second = { ...seedling(0), id: 2 };
    const occupancy = new TreeOccupancy(8, [first, second]);
    const overlap: TreeBlock = { kind: "leaf", x: 1, y: 0, growthStage: 1 };

    expect(() => occupancy.apply(first, [{ kind: "set", block: overlap }]))
      .toThrow("overlaps tree 2");
    expect(() => occupancy.apply(first, [{ kind: "remove", x: 1, y: 0 }]))
      .toThrow("does not own removed position");
  });

  test("growth attempts persist random state and are reproducible", () => {
    const tree = seedling();
    const simulation = {
      treeId: tree.id,
      energy: 10,
      attempts: 0,
      rngState: 123,
      lastAttemptTick: 0,
    };
    const first = attemptTreeGrowth(
      tree,
      simulation,
      DEFAULT_TREE_SPECIES,
      2,
      () => true,
    );
    const second = attemptTreeGrowth(
      tree,
      simulation,
      DEFAULT_TREE_SPECIES,
      2,
      () => true,
    );

    expect(first).toEqual(second);
    expect(first.simulation.rngState).not.toBe(simulation.rngState);
  });
});

describe("tree world generation", () => {
  test("builds the same mature, scheduled forest from the same planet seed", () => {
    const first = generatePlanetState(DEFAULT_PLANET);
    const second = generatePlanetState(DEFAULT_PLANET);

    const trees = first.world.objects.map(asTree);
    expect(trees.length).toBeGreaterThan(0);
    expect(trees.every((tree) => tree.blocks.length > 1)).toBe(true);
    expect(first.simulations).toEqual(second.simulations);
    expect(trees).toEqual(second.world.objects.map(asTree));
    expect([...first.world.scheduled]).toEqual([...second.world.scheduled]);
    expect(hashWorld(first.world)).toBe(hashWorld(second.world));
  });

  test("anchors seeds on the surface and schedules trees by object id", () => {
    const { world } = generatePlanetState(DEFAULT_PLANET);
    const scheduled = [...world.scheduled.values()].flat();

    const trees = world.objects.map(asTree);
    for (const tree of trees) {
      expect(tree.anchorV).toBe(topSolidRowAt(world, tree.anchorU) - 1);
    }
    expect(scheduled.map((due) => due.target)).toEqual(
      trees.map((tree) => ({ type: "object", objectId: tree.id })),
    );
  });

  test("keeps generated anchors separated across the wrap seam", () => {
    const { world } = generatePlanetState(DEFAULT_PLANET);
    const anchors = world.objects.map((object) => asTree(object).anchorU);
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        const direct = Math.abs(anchors[i]! - anchors[j]!);
        const wrapped = Math.min(direct, world.config.columns - direct);
        expect(wrapped).toBeGreaterThanOrEqual(TREE.minimumSpacing);
      }
    }
  });
});
