export interface PositionedBlock {
  x: number;
  y: number;
}

export type BlockChange<Block extends PositionedBlock> =
  | { kind: "set"; block: Block }
  | { kind: "remove"; x: number; y: number };

export interface GrowthAction<Block extends PositionedBlock> {
  name: string;
  cost: number;
  changes: readonly BlockChange<Block>[];
}

export interface GrowthContext<Config, Block extends PositionedBlock> {
  before: PlantSnapshot<Config, Block>;
  canOccupy: (x: number, y: number) => boolean;
}

export interface ActionRule<Config, Block extends PositionedBlock> {
  propose(context: GrowthContext<Config, Block>): readonly GrowthAction<Block>[];
}

export interface PlantConstraint<Config, Block extends PositionedBlock> {
  accepts(
    context: GrowthContext<Config, Block>,
    action: GrowthAction<Block>,
    after: PlantSnapshot<Config, Block>,
  ): boolean;
}

export interface PlantDefinition<Config, Block extends PositionedBlock> {
  actionRules: readonly ActionRule<Config, Block>[];
  constraints: readonly PlantConstraint<Config, Block>[];
  cloneBlock(block: Block): Block;
  energyProduction(state: PlantSnapshot<Config, Block>): number;
  growthChance(energy: number): number;
  assertInitialState(state: PlantSnapshot<Config, Block>): void;
}

export type RandomSource = () => number;

export class PlantSnapshot<Config, Block extends PositionedBlock> {
  readonly blocks: readonly Block[];

  private readonly byPosition: ReadonlyMap<string, Block>;

  constructor(
    readonly config: Readonly<Config>,
    blocks: readonly Block[],
  ) {
    const byPosition = new Map<string, Block>();
    for (const block of blocks) {
      const key = positionKey(block.x, block.y);
      if (byPosition.has(key)) {
        throw new Error(`duplicate block position (${block.x}, ${block.y})`);
      }
      byPosition.set(key, block);
    }
    this.byPosition = byPosition;
    this.blocks = [...byPosition.values()];
  }

  get size(): number {
    return this.byPosition.size;
  }

  blockAt(x: number, y: number): Block | null {
    return this.byPosition.get(positionKey(x, y)) ?? null;
  }

  apply(
    changes: readonly BlockChange<Block>[],
    cloneBlock: (block: Block) => Block,
  ): PlantSnapshot<Config, Block> {
    const blocks = new Map(this.byPosition);
    for (const change of changes) {
      const key = change.kind === "set"
        ? positionKey(change.block.x, change.block.y)
        : positionKey(change.x, change.y);
      if (change.kind === "set") blocks.set(key, cloneBlock(change.block));
      else blocks.delete(key);
    }
    return new PlantSnapshot(this.config, [...blocks.values()]);
  }
}

export class GrowthEngine<Config, Block extends PositionedBlock> {
  energy: number;
  age: number;

  private state: PlantSnapshot<Config, Block>;

  constructor(
    private readonly definition: PlantDefinition<Config, Block>,
    config: Readonly<Config>,
    energy: number,
    age: number,
    blocks: readonly Block[],
  ) {
    this.energy = energy;
    this.age = age;
    this.state = new PlantSnapshot(config, blocks.map(definition.cloneBlock));
    definition.assertInitialState(this.state);
  }

  get size(): number {
    return this.state.size;
  }

  get blocks(): readonly Block[] {
    return this.state.blocks.map(this.definition.cloneBlock);
  }

  get energyProductionPerTick(): number {
    return this.definition.energyProduction(this.state);
  }

  blockAt(x: number, y: number): Block | null {
    const block = this.state.blockAt(x, y);
    return block ? this.definition.cloneBlock(block) : null;
  }

  hasBlock(x: number, y: number): boolean {
    return this.state.blockAt(x, y) !== null;
  }

  takeTurn(
    canOccupy: (x: number, y: number) => boolean,
    random: RandomSource = Math.random,
  ): number {
    this.age++;
    this.energy += this.energyProductionPerTick;

    const context = { before: this.state, canOccupy };
    const actions = this.definition.actionRules
      .flatMap((rule) => rule.propose(context))
      .filter((action) => action.cost <= this.energy)
      .map((action) => ({
        action,
        after: this.state.apply(action.changes, this.definition.cloneBlock),
      }))
      .filter(({ action, after }) =>
        this.definition.constraints.every((constraint) =>
          constraint.accepts(context, action, after),
        ),
      );

    if (actions.length === 0) return 0;
    if (nextRandom(random) >= this.definition.growthChance(this.energy)) return 0;

    const chosen = actions[Math.floor(nextRandom(random) * actions.length)]!;
    this.state = chosen.after;
    this.energy -= chosen.action.cost;
    return 1;
  }
}

export function positionKey(x: number, y: number): string {
  return `${x},${y}`;
}

function nextRandom(random: RandomSource): number {
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new Error("random source must return a number from 0 up to, but not including, 1");
  }
  return value;
}
