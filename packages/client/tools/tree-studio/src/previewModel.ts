import {
  Tree,
  crownMassBalance,
  applyTreeBlockChanges,
  attemptTreeGrowth,
  TREE_KIND,
  TREE_RNG_SALT,
  type GrowthMedium,
  type TreeBlock,
  type TreeGrowthAttempt,
  type TreeSimulationState,
  type TreeSpecies,
  type TreeState,
} from "@game/shared/trees";
import { hash2 } from "@game/shared";

export interface PreviewFrame {
  age: number;
  tree: TreeState;
  simulation: TreeSimulationState;
  action: TreeGrowthAttempt["action"];
}

export interface PreviewMetrics {
  width: number;
  height: number;
  blockCount: number;
  leaves: number;
  roots: number;
  wood: number;
  branches: number;
  deepestRoot: number;
  energy: number;
  growthChance: number;
  leafEnergy: number;
  rootEnergy: number;
  limitingSide: "foliage" | "roots" | "balanced";
  crownBalance: number;
  crownMoment: number;
  lastGrowthAge: number | null;
  histogram: ReadonlyMap<string, number>;
}

const flatGround = (_x: number, y: number, medium: GrowthMedium): boolean =>
  medium === "air" ? y <= 0 : y > 0;

export class PreviewTimeline {
  readonly frames: PreviewFrame[];
  private histogram = new Map<string, number>();
  private lastGrowthAge: number | null = null;

  constructor(readonly species: TreeSpecies, readonly seed: number) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
      throw new Error("preview seed must be a uint32");
    }
    const tree: TreeState = {
      id: 1, kind: TREE_KIND, speciesId: species.id, anchorU: 0, anchorV: 0,
      blocks: [{ kind: "seed", x: 0, y: 0 }],
    };
    const simulation: TreeSimulationState = {
      treeId: tree.id, energy: species.startingEnergy, attempts: 0,
      rngState: hash2(seed ^ TREE_RNG_SALT, tree.anchorU), lastAttemptTick: 0,
    };
    this.frames = [{ age: 0, tree, simulation, action: null }];
  }

  growTo(age: number): PreviewFrame {
    if (!Number.isInteger(age) || age < 0) throw new Error("preview age must be a non-negative integer");
    while (this.frames.length <= age) this.step();
    return this.frames[age]!;
  }

  metrics(age: number): PreviewMetrics {
    const frame = this.growTo(age);
    const blocks = frame.tree.blocks;
    const xs = blocks.map((block) => block.x);
    const ys = blocks.map((block) => block.y);
    const tree = new Tree({
      desiredSize: 1, energyProductionPerSecond: 0,
      energy: frame.simulation.energy, age: frame.simulation.attempts,
      growth: this.species.growth, habits: this.species.habits, blocks,
    });
    const leafEnergy = tree.leafEnergyPerSecond;
    const rootEnergy = tree.rootEnergyPerSecond;
    const balance = crownMassBalance({ blocks });
    return {
      width: Math.max(...xs) - Math.min(...xs) + 1,
      height: Math.max(...ys) - Math.min(...ys) + 1,
      blockCount: blocks.length,
      leaves: blocks.filter((block) => block.kind === "leaf").length,
      roots: blocks.filter((block) => block.kind === "root").length,
      wood: blocks.filter((block) => block.kind === "wood").length,
      branches: blocks.filter((block) => block.kind === "branch").length,
      deepestRoot: Math.max(0, ...blocks.filter(isRoot).map((block) => block.y)),
      energy: frame.simulation.energy,
      growthChance: tree.growthChance,
      leafEnergy,
      rootEnergy,
      limitingSide: leafEnergy === rootEnergy ? "balanced" : leafEnergy < rootEnergy ? "foliage" : "roots",
      crownBalance: balance.score,
      crownMoment: balance.signedMoment,
      lastGrowthAge: this.lastGrowthAge,
      histogram: new Map(this.histogram),
    };
  }

  private step(): void {
    const previous = this.frames[this.frames.length - 1]!;
    const result = attemptTreeGrowth(
      previous.tree, previous.simulation, this.species,
      this.species.attemptIntervalSeconds, flatGround,
    );
    const tree = result.action ? {
      ...previous.tree,
      blocks: applyTreeBlockChanges(previous.tree.blocks, result.action.changes),
    } : previous.tree;
    if (result.action) {
      this.lastGrowthAge = result.simulation.attempts;
      this.histogram.set(result.action.name, (this.histogram.get(result.action.name) ?? 0) + 1);
    }
    this.frames.push({ age: result.simulation.attempts, tree, simulation: result.simulation, action: result.action });
  }
}

const isRoot = (block: TreeBlock): block is Extract<TreeBlock, { kind: "root" }> => block.kind === "root";

export function buildPreviewTimeline(species: TreeSpecies, seed: number, age: number): PreviewTimeline {
  const timeline = new PreviewTimeline(species, seed);
  timeline.growTo(age);
  return timeline;
}
