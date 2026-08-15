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
  weight: number;
  changes: readonly BlockChange<Block>[];
}

// The world medium a block grows through. The plant definition decides which
// medium each block needs; the world decides which tiles provide it.
export type GrowthMedium = "air" | "soil";

export type OccupancyCheck = (x: number, y: number, medium: GrowthMedium) => boolean;

export interface GrowthContext<Config, Block extends PositionedBlock> {
  before: PlantSnapshot<Config, Block>;
  canOccupy: OccupancyCheck;
}

export interface ActionRule<Config, Block extends PositionedBlock> {
  name: string;
  weight(context: GrowthContext<Config, Block>): number;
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
  energyProductionAfter(
    state: PlantSnapshot<Config, Block>,
    changes: readonly BlockChange<Block>[],
  ): number;
  actionPreference(
    before: PlantSnapshot<Config, Block>,
    action: GrowthAction<Block>,
    after: PlantSnapshot<Config, Block>,
  ): number;
  growthChance(energy: number): number;
  // How often the plant picks a best-gain action instead of rolling its
  // weights: 1 always, 0 never (pure weighted chance).
  strategicBias(state: PlantSnapshot<Config, Block>): number;
  assertInitialState(state: PlantSnapshot<Config, Block>): void;
}

export interface PlannedAction<Config, Block extends PositionedBlock> {
  action: GrowthAction<Block>;
  readonly after: PlantSnapshot<Config, Block>;
  // Change in energy production this action would cause, right now. Only
  // immediate: growing a trunk that will later carry leaves scores zero.
  gain: number;
}

export interface PlannedActionGroup<Config, Block extends PositionedBlock> {
  name: string;
  weight: number;
  actions: readonly PlannedAction<Config, Block>[];
}

export type RandomSource = () => number;

export class PlantSnapshot<Config, Block extends PositionedBlock> {
  private blocksCache: readonly Block[] | null;
  private byPositionCache: ReadonlyMap<number, Block> | null;
  private base: PlantSnapshot<Config, Block> | null;
  private changes: readonly BlockChange<Block>[] | null;
  private overlay: ReadonlyMap<number, Block | null> | null;
  private overlayKey: number | null;
  private overlayValue: Block | null;

  private constructor(
    readonly config: Readonly<Config>,
    blocks: readonly Block[] | null,
    byPosition: ReadonlyMap<number, Block> | null,
    base: PlantSnapshot<Config, Block> | null = null,
    changes: readonly BlockChange<Block>[] | null = null,
    overlay: ReadonlyMap<number, Block | null> | null = null,
    overlayKey: number | null = null,
    overlayValue: Block | null = null,
  ) {
    this.blocksCache = blocks;
    this.byPositionCache = byPosition;
    this.base = base;
    this.changes = changes;
    this.overlay = overlay;
    this.overlayKey = overlayKey;
    this.overlayValue = overlayValue;
  }

  static fromBlocks<Config, Block extends PositionedBlock>(
    config: Readonly<Config>,
    blocks: readonly Block[],
  ): PlantSnapshot<Config, Block> {
    const byPosition = new Map<number, Block>();
    for (const block of blocks) {
      const key = positionKey(block.x, block.y);
      if (byPosition.has(key)) {
        throw new Error(`duplicate block position (${block.x}, ${block.y})`);
      }
      byPosition.set(key, block);
    }
    return new PlantSnapshot(config, [...byPosition.values()], byPosition);
  }

  get blocks(): readonly Block[] {
    this.materialize();
    return this.blocksCache!;
  }

  get size(): number {
    this.materialize();
    return this.byPositionCache!.size;
  }

  blockAt(x: number, y: number): Block | null {
    const key = positionKey(x, y);
    if (this.byPositionCache) return this.byPositionCache.get(key) ?? null;
    if (this.overlayKey !== null) {
      return key === this.overlayKey
        ? this.overlayValue
        : this.base!.blockAt(x, y);
    }
    if (this.overlay?.has(key)) return this.overlay.get(key) ?? null;
    return this.base!.blockAt(x, y);
  }

  apply(
    changes: readonly BlockChange<Block>[],
    cloneBlock: (block: Block) => Block,
  ): PlantSnapshot<Config, Block> {
    const copiedChanges = changes.map((change): BlockChange<Block> =>
      change.kind === "set"
        ? { kind: "set", block: cloneBlock(change.block) }
        : { ...change }
    );
    let overlay: Map<number, Block | null> | null = null;
    let overlayKey: number | null = null;
    let overlayValue: Block | null = null;
    if (copiedChanges.length === 1) {
      const change = copiedChanges[0]!;
      overlayKey = change.kind === "set"
        ? positionKey(change.block.x, change.block.y)
        : positionKey(change.x, change.y);
      overlayValue = change.kind === "set" ? change.block : null;
    } else {
      overlay = new Map<number, Block | null>();
      for (const change of copiedChanges) {
        const key = change.kind === "set"
          ? positionKey(change.block.x, change.block.y)
          : positionKey(change.x, change.y);
        overlay.set(key, change.kind === "set" ? change.block : null);
      }
    }
    return new PlantSnapshot(
      this.config,
      null,
      null,
      this,
      copiedChanges,
      overlay,
      overlayKey,
      overlayValue,
    );
  }

  materialize(): void {
    if (this.byPositionCache) return;
    this.base!.materialize();
    const blocks = new Map(this.base!.byPositionCache!);
    for (const change of this.changes!) {
      const key = change.kind === "set"
        ? positionKey(change.block.x, change.block.y)
        : positionKey(change.x, change.y);
      if (change.kind === "set") blocks.set(key, change.block);
      else blocks.delete(key);
    }
    this.byPositionCache = blocks;
    this.blocksCache = [...blocks.values()];
    this.base = null;
    this.changes = null;
    this.overlay = null;
    this.overlayKey = null;
    this.overlayValue = null;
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
    this.state = PlantSnapshot.fromBlocks(config, blocks.map(definition.cloneBlock));
    definition.assertInitialState(this.state);
  }

  get size(): number {
    return this.state.size;
  }

  get blocks(): readonly Block[] {
    return this.state.blocks.map(this.definition.cloneBlock);
  }

  get energyProductionPerSecond(): number {
    return this.definition.energyProduction(this.state);
  }

  blockAt(x: number, y: number): Block | null {
    const block = this.state.blockAt(x, y);
    return block ? this.definition.cloneBlock(block) : null;
  }

  hasBlock(x: number, y: number): boolean {
    return this.state.blockAt(x, y) !== null;
  }

  planActions(
    canOccupy: OccupancyCheck,
  ): readonly PlannedActionGroup<Config, Block>[] {
    const context = { before: this.state, canOccupy };
    const groups: PlannedActionGroup<Config, Block>[] = [];
    const production = this.definition.energyProduction(this.state);

    for (const rule of this.definition.actionRules) {
      const ruleWeight = rule.weight(context);
      assertWeight(`${rule.name} rule`, ruleWeight);

      const actions = rule.propose(context);
      const legal: PlannedAction<Config, Block>[] = [];
      for (const action of actions) {
        assertWeight(`${action.name} action`, action.weight);
        if (ruleWeight === 0 || action.weight === 0 || action.cost > this.energy) continue;

        const after = this.state.apply(action.changes, this.definition.cloneBlock);
        let accepted = true;
        for (const constraint of this.definition.constraints) {
          if (!constraint.accepts(context, action, after)) {
            accepted = false;
            break;
          }
        }
        if (accepted) {
          const preference = this.definition.actionPreference(
            this.state,
            action,
            after,
          );
          assertWeight(`${action.name} preference`, preference);
          if (preference === 0) continue;
          legal.push({
            action: { ...action, weight: action.weight * preference },
            after,
            gain: this.definition.energyProductionAfter(
              this.state,
              action.changes,
            ) - production,
          });
        }
      }

      if (legal.length > 0) {
        groups.push({ name: rule.name, weight: ruleWeight, actions: legal });
      }
    }

    return groups;
  }

  accrueEnergy(durationSeconds: number): void {
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      throw new Error("energy accrual duration must be finite and non-negative");
    }
    this.energy += this.energyProductionPerSecond * durationSeconds;
  }

  attemptGrowthAction(
    canOccupy: OccupancyCheck,
    random: RandomSource,
  ): GrowthAction<Block> | null {
    this.age++;
    const groups = this.planActions(canOccupy);
    if (groups.length === 0) return null;
    if (nextRandom(random) >= this.definition.growthChance(this.energy)) return null;

    const bias = this.definition.strategicBias(this.state);
    const chosen = chooseAction(groups, nextRandom(random), bias);
    this.state = chosen.after;
    this.energy -= chosen.action.cost;
    return chosen.action;
  }

  takeTurn(
    canOccupy: OccupancyCheck,
    random: RandomSource,
  ): number {
    return this.takeTurnAction(canOccupy, random) ? 1 : 0;
  }

  takeTurnAction(
    canOccupy: OccupancyCheck,
    random: RandomSource,
  ): GrowthAction<Block> | null {
    this.accrueEnergy(1);
    return this.attemptGrowthAction(canOccupy, random);
  }
}

export function positionKey(x: number, y: number): number {
  const column = x >= 0 ? x * 2 : -x * 2 - 1;
  const row = y >= 0 ? y * 2 : -y * 2 - 1;
  const diagonal = column + row;
  return diagonal * (diagonal + 1) / 2 + row;
}

// One draw decides both questions. The ticket's first `bias` of the range
// buys a strategic pick, the rest a weighted roll; either way the leftover
// is rescaled back to [0, 1) and spends itself choosing within that branch.
// At bias 0 this is exactly the weighted roll, drawing exactly as it did
// before strategy existed.
function chooseAction<Config, Block extends PositionedBlock>(
  groups: readonly PlannedActionGroup<Config, Block>[],
  random: number,
  bias: number,
): PlannedAction<Config, Block> {
  if (!Number.isFinite(bias) || bias < 0 || bias > 1) {
    throw new Error("strategic bias must be between zero and one");
  }

  return random < bias
    ? chooseWeighted(bestGain(groups), random / bias)
    : chooseWeighted(groups, (random - bias) / (1 - bias));
}

// The actions tied for the largest energy gain, keeping their rule grouping
// so a strategic plant still rolls its weights among equally good moves —
// early on every action gains nothing, and that tie is the whole field.
function bestGain<Config, Block extends PositionedBlock>(
  groups: readonly PlannedActionGroup<Config, Block>[],
): readonly PlannedActionGroup<Config, Block>[] {
  let best = -Infinity;
  for (const group of groups) {
    for (const planned of group.actions) best = Math.max(best, planned.gain);
  }

  const tolerance = Number.EPSILON * Math.max(1, Math.abs(best));
  return groups
    .map((group) => ({
      ...group,
      actions: group.actions.filter((planned) => planned.gain >= best - tolerance),
    }))
    .filter((group) => group.actions.length > 0);
}

function chooseWeighted<Config, Block extends PositionedBlock>(
  groups: readonly PlannedActionGroup<Config, Block>[],
  random: number,
): PlannedAction<Config, Block> {
  const groupWeight = sumWeights(groups.map((group) => group.weight), "rule");
  let groupTicket = random * groupWeight;

  for (const group of groups) {
    if (groupTicket >= group.weight) {
      groupTicket -= group.weight;
      continue;
    }

    const actionWeight = sumWeights(
      group.actions.map(({ action }) => action.weight),
      `${group.name} action`,
    );
    let actionTicket = groupTicket / group.weight * actionWeight;
    for (const action of group.actions) {
      if (actionTicket < action.action.weight) return action;
      actionTicket -= action.action.weight;
    }
    throw new Error(`failed to select an action from ${group.name}`);
  }

  throw new Error("failed to select an action rule");
}

function sumWeights(weights: readonly number[], subject: string): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error(`${subject} weights must have a finite positive total`);
  }
  return total;
}

function assertWeight(subject: string, weight: number): void {
  if (!Number.isFinite(weight) || weight < 0) {
    throw new Error(`${subject} weight must be a finite non-negative number`);
  }
}

function nextRandom(random: RandomSource): number {
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new Error("random source must return a number from 0 up to, but not including, 1");
  }
  return value;
}
