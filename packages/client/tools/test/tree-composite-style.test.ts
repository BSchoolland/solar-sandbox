import { describe, expect, test } from "bun:test";
import { composeTree, type Composite } from "../../spikes/trees/treeComposite";
import { jointRect, TEXELS, type Ink } from "../../spikes/trees/treeArt";
import { Tree, type TreeBlock, type TreeGrowthConfig } from "../../spikes/trees/tree";
import { compositeErrors } from "../../spikes/trees/treeStyle";

const GROUND = 34;
const WORLD_WIDTH = 60;
const WORLD_HEIGHT = 44;

const BASE: TreeGrowthConfig = {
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

const SPECIES: readonly [string, TreeGrowthConfig][] = [
  ["default", BASE],
  ["bushy", { ...BASE, maxBranchDepth: 3, minimumBranchSeparation: 2, strategicBias: 0.3 }],
  ["spindly", {
    ...BASE,
    maxWoodGrowthStage: 5,
    maxBranchGrowthStage: 2,
    leafSupportStageDifference: 2,
  }],
  ["deep-root", { ...BASE, maxRootDepth: 3, maxRootGrowthStage: 4, rootStrength: 8 }],
];

const randomSource = (seed: number): (() => number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

const grow = (config: TreeGrowthConfig, seed: number): Tree => {
  const tree = Tree.plant(30, GROUND - 1, 100, config);
  const random = randomSource(seed);
  for (let turn = 0; turn < 4000; turn++) {
    tree.takeTurn((x, y, material) => {
      if (x < 0 || x >= WORLD_WIDTH || y < 0 || y >= WORLD_HEIGHT) return false;
      const solid = y >= GROUND;
      return material === "soil" ? solid : !solid;
    }, random);
  }
  return tree;
};

const disconnectedJoints = (
  blocks: readonly TreeBlock[],
  composite: Composite,
): string[] => {
  const byPosition = new Map(blocks.map((block) => [`${block.x},${block.y}`, block]));
  const failures: string[] = [];
  for (const block of blocks) {
    if (block.kind !== "branch" && block.kind !== "root") continue;
    const parent = byPosition.get(`${block.parent.x},${block.parent.y}`);
    if (!parent) throw new Error(`${block.kind} parent is missing`);
    const joint = jointRect(block, parent);
    if (!joint) continue;
    const material: Ink = block.kind === "root" ? "r" : "w";
    for (let ty = joint.y0; ty < joint.y1; ty++) {
      for (let tx = joint.x0; tx < joint.x1; tx++) {
        const x = (parent.x - composite.originX) * TEXELS + tx;
        const y = (parent.y - composite.originY) * TEXELS + ty;
        const ink = composite.cells[y * composite.width + x];
        if (ink !== material && ink !== "p" && ink !== "t") {
          failures.push(`${block.kind} at (${block.x},${block.y}) stops at ${ink}`);
        }
      }
    }
  }
  return failures;
};

describe("whole-tree sprite composition", () => {
  for (const [name, config] of SPECIES) {
    for (let seed = 1; seed <= 6; seed++) {
      test(`${name} seed ${seed} has no cross-sprite defects`, () => {
        const tree = grow(config, seed);
        const composite = composeTree(tree.blocks);
        expect(compositeErrors(composite.cells, composite.width, composite.height)).toEqual([]);
        expect(disconnectedJoints(tree.blocks, composite)).toEqual([]);
      });
    }
  }
});
