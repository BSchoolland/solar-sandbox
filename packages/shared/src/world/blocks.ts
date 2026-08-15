import type { WorldState } from "./world";

// Flyweight: one instance per block type, registered at its id; the world
// stores ids. Subclass and override hooks to give a block behavior. Instances
// hold behavior and static properties only — per-tile state lives in world data.
export class Block {
  readonly solid: boolean;
  readonly hardness: number;

  constructor(
    readonly id: number,
    readonly name: string,
    opts: { solid?: boolean; hardness?: number } = {},
  ) {
    this.solid = opts.solid ?? true;
    this.hardness = opts.hardness ?? 1;
  }

  onNeighborChanged(_world: WorldState, _u: number, _v: number): void {}
  onScheduledTick(_world: WorldState, _u: number, _v: number, _kind: number): void {}
  onRandomTick(_world: WorldState, _u: number, _v: number): void {}
}

export const BLOCKS: Block[] = [];

export function register<T extends Block>(block: T): T {
  const existing = BLOCKS[block.id];
  if (existing) {
    throw new Error(`block id ${block.id} already registered as ${existing.name}`);
  }
  BLOCKS[block.id] = block;
  return block;
}

export function blockById(id: number): Block {
  const block = BLOCKS[id];
  if (!block) throw new Error(`no block registered for id ${id}`);
  return block;
}

export const AIR = register(new Block(0, "air", { solid: false, hardness: 0 }));
export const GRASS = register(new Block(1, "grass"));
export const DIRT = register(new Block(2, "dirt"));
export const STONE = register(new Block(3, "stone", { hardness: 3 }));
