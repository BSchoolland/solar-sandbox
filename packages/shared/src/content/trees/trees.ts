import type { WorldObject } from "../../world/objects";
import { statefulMulberry32 } from "../../util/rng";
import {
  type BlockChange,
  type GrowthAction,
  type GrowthMedium,
  positionKey,
} from "./growth";
import { Tree, type TreeBlock } from "./tree";
import type { TreeSpecies } from "./treeSpecies";

export const TREE_KIND = "tree";
export const TREE_GROWTH_TICK_KIND = 1;
export const TREE_RNG_SALT = 0x74726565;

export interface TreeState extends WorldObject {
  kind: typeof TREE_KIND;
  speciesId: number;
  anchorU: number;
  anchorV: number;
  blocks: readonly TreeBlock[];
}

export interface TreeSimulationState {
  treeId: number;
  energy: number;
  attempts: number;
  rngState: number;
  lastAttemptTick: number;
}

export function cloneTreeBlock(block: TreeBlock): TreeBlock {
  if (block.kind === "seed" || block.kind === "leaf") return { ...block };
  if (block.kind === "wood") {
    return {
      ...block,
      parent: block.parent ? { ...block.parent } : null,
    };
  }
  return {
    ...block,
    parent: { ...block.parent },
    direction: { ...block.direction },
  };
}

export function cloneTreeState(tree: TreeState): TreeState {
  return {
    ...tree,
    blocks: tree.blocks.map(cloneTreeBlock),
  };
}

export function applyTreeBlockChanges(
  blocks: readonly TreeBlock[],
  changes: readonly BlockChange<TreeBlock>[],
): readonly TreeBlock[] {
  const byPosition = new Map<number, TreeBlock>();
  for (const block of blocks) {
    const key = positionKey(block.x, block.y);
    if (byPosition.has(key)) {
      throw new Error(`duplicate tree block position (${block.x}, ${block.y})`);
    }
    byPosition.set(key, cloneTreeBlock(block));
  }

  for (const change of changes) {
    if (change.kind === "set") {
      byPosition.set(
        positionKey(change.block.x, change.block.y),
        cloneTreeBlock(change.block),
      );
      continue;
    }

    const key = positionKey(change.x, change.y);
    if (!byPosition.delete(key)) {
      throw new Error(`cannot remove absent tree block (${change.x}, ${change.y})`);
    }
  }

  return [...byPosition.values()];
}

export interface TreeGrowthAttempt {
  action: GrowthAction<TreeBlock> | null;
  simulation: TreeSimulationState;
}

export function attemptTreeGrowth(
  treeState: TreeState,
  simulation: TreeSimulationState,
  species: TreeSpecies,
  elapsedSeconds: number,
  canOccupy: (x: number, y: number, medium: GrowthMedium) => boolean,
): TreeGrowthAttempt {
  if (simulation.treeId !== treeState.id) {
    throw new Error(`tree simulation ${simulation.treeId} cannot drive tree ${treeState.id}`);
  }
  if (treeState.speciesId !== species.id) {
    throw new Error(`tree ${treeState.id} is species ${treeState.speciesId}, not ${species.id}`);
  }
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
    throw new Error("tree growth elapsed time must be finite and non-negative");
  }

  const tree = new Tree({
    desiredSize: 1,
    energyProductionPerSecond: 0,
    energy: simulation.energy,
    age: simulation.attempts,
    growth: species.growth,
    habits: species.habits,
    blocks: treeState.blocks,
  });
  tree.accrueEnergy(elapsedSeconds);
  tree.energy = Math.min(tree.energy, species.maxStoredEnergy);

  const random = statefulMulberry32(simulation.rngState);
  const action = tree.attemptGrowthAction(canOccupy, () => random.next());
  return {
    action,
    simulation: {
      ...simulation,
      energy: tree.energy,
      attempts: tree.age,
      rngState: random.state,
    },
  };
}

export interface OccupiedTreeBlock {
  treeId: number;
  block: TreeBlock;
}

export class TreeOccupancy {
  private readonly blocks = new Map<number, OccupiedTreeBlock>();

  constructor(readonly columns: number, trees: readonly TreeState[] = []) {
    if (!Number.isInteger(columns) || columns <= 0) {
      throw new Error(`invalid tree occupancy width ${columns}`);
    }
    this.rebuild(trees);
  }

  rebuild(trees: readonly TreeState[]): void {
    this.blocks.clear();
    for (const tree of trees) this.add(tree);
  }

  add(tree: TreeState): void {
    for (const block of tree.blocks) {
      const u = tree.anchorU + block.x;
      const v = tree.anchorV + block.y;
      const key = this.worldKey(u, v);
      if (this.blocks.has(key)) {
        throw new Error(`tree position (${this.wrapU(u)}, ${v}) is already occupied`);
      }
      this.blocks.set(key, { treeId: tree.id, block });
    }
  }

  blockAt(u: number, v: number): OccupiedTreeBlock | null {
    return this.blocks.get(this.worldKey(u, v)) ?? null;
  }

  occupiedByOther(treeId: number, u: number, v: number): boolean {
    const occupied = this.blockAt(u, v);
    return occupied !== null && occupied.treeId !== treeId;
  }

  apply(tree: TreeState, changes: readonly BlockChange<TreeBlock>[]): void {
    for (const change of changes) {
      const x = change.kind === "set" ? change.block.x : change.x;
      const y = change.kind === "set" ? change.block.y : change.y;
      const u = tree.anchorU + x;
      const v = tree.anchorV + y;
      const key = this.worldKey(u, v);
      const occupied = this.blocks.get(key);

      if (change.kind === "remove") {
        if (occupied?.treeId !== tree.id) {
          throw new Error(`tree ${tree.id} does not own removed position (${this.wrapU(u)}, ${v})`);
        }
        this.blocks.delete(key);
        continue;
      }

      if (occupied && occupied.treeId !== tree.id) {
        throw new Error(`tree ${tree.id} overlaps tree ${occupied.treeId} at (${this.wrapU(u)}, ${v})`);
      }
      this.blocks.set(key, { treeId: tree.id, block: change.block });
    }
  }

  private wrapU(u: number): number {
    return ((u % this.columns) + this.columns) % this.columns;
  }

  private worldKey(u: number, v: number): number {
    if (!Number.isInteger(u) || !Number.isInteger(v)) {
      throw new Error(`tree position (${u}, ${v}) must use integer coordinates`);
    }
    return positionKey(this.wrapU(u), v);
  }
}
