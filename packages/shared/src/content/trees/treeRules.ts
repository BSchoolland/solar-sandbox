import {
  type ActionRule,
  type BlockChange,
  type GrowthAction,
  type GrowthContext,
  type PlantConstraint,
  type PlantDefinition,
  type PlantSnapshot,
  positionKey,
} from "./growth";
import type {
  BranchBlock,
  LeafBlock,
  RootBlock,
  SeedBlock,
  StructuralBlock,
  TreeBlock,
  TreeHabitKey,
  TreePosition,
  TreeRuleConfig,
} from "./tree";

type TreeAction = GrowthAction<TreeBlock>;
type TreeContext = GrowthContext<TreeRuleConfig, TreeBlock>;
type TreeState = PlantSnapshot<TreeRuleConfig, TreeBlock>;

const habitWeight = (key: TreeHabitKey): ActionRule<TreeRuleConfig, TreeBlock>["weight"] =>
  ({ before }) => before.config.habits[key];

interface TreeIndex {
  bases: readonly TreeBlock[];
  structural: readonly StructuralBlock[];
  branchRoots: readonly BranchBlock[];
  branchRootByPosition: ReadonlyMap<number, BranchBlock>;
  roots: readonly RootBlock[];
  rootForks: readonly RootBlock[];
  rootForkByPosition: ReadonlyMap<number, RootBlock>;
  structuralChildren: ReadonlyMap<number, readonly StructuralBlock[]>;
  rootChildren: ReadonlyMap<number, readonly RootBlock[]>;
  rootSubtreeWeight: ReadonlyMap<RootBlock, number>;
}

interface TreeEnergyCapacities {
  leaf: number;
  root: number;
}

const TREE_INDEXES = new WeakMap<TreeState, TreeIndex>();
const SUPPORTED_LOADS = new WeakMap<TreeState, ReadonlyMap<StructuralBlock, number>>();
const ENERGY_CAPACITIES = new WeakMap<TreeState, TreeEnergyCapacities>();
const NO_STRUCTURAL_CHILDREN: readonly StructuralBlock[] = [];
const NO_ROOT_CHILDREN: readonly RootBlock[] = [];

const WOOD_CARDINAL_DIRECTIONS: readonly TreePosition[] = [
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: -1 },
];

const CARDINAL_DIRECTIONS: readonly TreePosition[] = [
  ...WOOD_CARDINAL_DIRECTIONS,
  { x: 0, y: 1 },
];

// Roots grow down and sideways, never back up toward the surface.
const ROOT_DIRECTIONS: readonly TreePosition[] = [
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 },
];

const germinate: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "germinate",
  weight: habitWeight("germinate"),
  propose({ before }) {
    return before.blocks
      .filter((block): block is SeedBlock => block.kind === "seed")
      .map((seed): TreeAction => ({
        name: "germinate",
        cost: 1,
        weight: 1,
        changes: [{
          kind: "set",
          block: {
            kind: "wood",
            x: seed.x,
            y: seed.y,
            thickness: 1,
            parent: null,
          },
        }],
      }));
  },
};

const extendTrunk: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "extend trunk",
  weight: habitWeight("extendTrunk"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (block.kind !== "wood" || block.thickness > 3) continue;
      const x = block.x;
      const y = block.y - 1;
      const occupant = before.blockAt(x, y);
      if (occupant && occupant.kind !== "leaf") continue;
      const changes = extensionChanges(
        before,
        {
          kind: "wood",
          x,
          y,
          thickness: 1,
          parent: { x: block.x, y: block.y },
        },
        { x: 0, y: -1 },
        occupant,
      );
      if (!changes) continue;
      actions.push({
        name: "extend trunk",
        cost: 1,
        weight: 1,
        changes,
      });
    }
    return actions;
  },
};

const extendBranch: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "extend branch",
  weight: habitWeight("extendBranch"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (block.kind !== "branch" || block.thickness > 3) continue;
      const x = block.x + block.direction.x;
      const y = block.y + block.direction.y;
      const occupant = before.blockAt(x, y);
      if (occupant && occupant.kind !== "leaf") continue;
      const changes = extensionChanges(
        before,
        {
          kind: "branch",
          x,
          y,
          thickness: 1,
          parent: { x: block.x, y: block.y },
          direction: { ...block.direction },
          depth: block.depth,
        },
        block.direction,
        occupant,
      );
      if (!changes) continue;
      actions.push({
        name: "extend branch",
        cost: 1,
        weight: 1,
        changes,
      });
    }
    return actions;
  },
};

const replaceLeafWithBranch: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "replace leaf with branch",
  weight: habitWeight("replaceLeafWithBranch"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (!isStructural(block) || block.thickness > 3) continue;
      const depth = block.kind === "wood" ? 1 : block.depth + 1;
      if (depth > before.config.maxBranchDepth) continue;

      for (const direction of branchDirections(block)) {
        const leaf = before.blockAt(block.x + direction.x, block.y + direction.y);
        if (leaf?.kind !== "leaf") continue;
        actions.push({
          name: "replace leaf with branch",
          cost: 1,
          weight: 1,
          changes: [{
            kind: "set",
            block: {
              kind: "branch",
              x: leaf.x,
              y: leaf.y,
              thickness: 1,
              parent: { x: block.x, y: block.y },
              direction,
              depth,
            },
          }],
        });
      }
    }
    return actions;
  },
};

const dropBranchAtCapacity: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "drop branch",
  weight: habitWeight("dropBranch"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    const loads = supportedLoads(before);

    for (const block of before.blocks) {
      if (block.kind !== "wood") continue;
      const capacity = before.config.woodStrength * block.thickness;
      if (!atCapacity(loads.get(block)!, capacity)) continue;

      for (const child of structuralChildren(before, block)) {
        if (child.kind !== "branch") continue;
        const dropped = structuralSubtree(before, child);
        const lostLeaves = leavesLostAfterStructuralRemoval(before, new Set(dropped));
        actions.push({
          name: "drop branch",
          cost: 1,
          weight: 1,
          changes: [
            ...dropped.map((removed) => ({
              kind: "remove" as const,
              x: removed.x,
              y: removed.y,
            })),
            ...lostLeaves.map((leaf) => ({
              kind: "remove" as const,
              x: leaf.x,
              y: leaf.y,
            })),
          ],
        });
      }
    }

    return actions;
  },
};

const shedLeavesAndThicken: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "shed leaves and thicken",
  weight: habitWeight("shedLeavesAndThicken"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (!isStructural(block)) continue;
      const maximum = block.kind === "branch"
        ? before.config.maxBranchGrowthStage
        : before.config.maxWoodGrowthStage;
      if (block.thickness >= maximum) continue;

      const lostLeaves = leavesLostByThickening(before, block);
      if (lostLeaves.length === 0) continue;
      actions.push({
        name: `shed leaves and thicken ${block.kind}`,
        cost: 1,
        weight: 1,
        changes: [
          {
            kind: "set",
            block: { ...cloneStructural(block), thickness: block.thickness + 1 },
          },
          ...lostLeaves.map((leaf) => ({
            kind: "remove" as const,
            x: leaf.x,
            y: leaf.y,
          })),
        ],
      });
    }
    return actions;
  },
};

const thickenWood: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "thicken structural block",
  weight: habitWeight("thickenWood"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (!isStructural(block)) continue;
      const maximum = block.kind === "branch"
        ? before.config.maxBranchGrowthStage
        : before.config.maxWoodGrowthStage;
      if (block.thickness >= maximum) continue;
      actions.push({
        name: `thicken ${block.kind}`,
        cost: 1,
        weight: 1,
        changes: [{
          kind: "set",
          block: { ...cloneStructural(block), thickness: block.thickness + 1 },
        }],
      });
    }
    return actions;
  },
};

const growLeaf: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "grow leaf",
  weight: habitWeight("growLeaf"),
  propose({ before }) {
    return before.blocks
      .filter((block): block is LeafBlock =>
        block.kind === "leaf" && block.growthStage < before.config.maxLeafGrowthStage,
      )
      .map((leaf): TreeAction => ({
        name: "grow leaf",
        cost: 1,
        weight: 1,
        changes: [{
          kind: "set",
          block: { ...leaf, growthStage: leaf.growthStage + 1 },
        }],
      }));
  },
};

const placeLeaf: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "place leaf",
  weight: habitWeight("placeLeaf"),
  propose(context) {
    const positions = new Map<string, TreePosition>();
    for (const block of context.before.blocks) {
      if (isStructural(block) && block.thickness <= 3) {
        collectEmptyNeighbors(context, block, WOOD_CARDINAL_DIRECTIONS, positions);
      } else if (
        block.kind === "leaf" &&
        block.growthStage >= 1 + context.before.config.leafSupportStageDifference
      ) {
        collectEmptyNeighbors(context, block, CARDINAL_DIRECTIONS, positions);
      }
    }

    return [...positions.values()].map((position): TreeAction => ({
      name: "place leaf",
      cost: 1,
      weight: 1,
      changes: [{
        kind: "set",
        block: { kind: "leaf", ...position, growthStage: 1 },
      }],
    }));
  },
};

const growTaproot: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "grow taproot",
  weight: habitWeight("growTaproot"),
  propose({ before }) {
    const base = before.blocks.find(
      (block) => block.kind === "wood" && block.parent === null,
    );
    if (!base || before.blockAt(base.x, base.y + 1)) return [];
    return [{
      name: "grow taproot",
      cost: 1,
      weight: 1,
      changes: [{
        kind: "set",
        block: {
          kind: "root",
          x: base.x,
          y: base.y + 1,
          thickness: 1,
          parent: { x: base.x, y: base.y },
          direction: { x: 0, y: 1 },
          depth: 1,
        },
      }],
    }];
  },
};

const extendRoot: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "extend root",
  weight: habitWeight("extendRoot"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (block.kind !== "root" || block.thickness > 3) continue;
      const x = block.x + block.direction.x;
      const y = block.y + block.direction.y;
      if (before.blockAt(x, y)) continue;
      actions.push({
        name: "extend root",
        cost: 1,
        weight: 1,
        changes: [{
          kind: "set",
          block: {
            kind: "root",
            x,
            y,
            thickness: 1,
            parent: { x: block.x, y: block.y },
            direction: { ...block.direction },
            depth: block.depth,
          },
        }],
      });
    }
    return actions;
  },
};

const branchRoot: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "branch root",
  weight: habitWeight("branchRoot"),
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (block.kind !== "root" || block.thickness > 3) continue;
      const depth = block.depth + 1;
      if (depth > before.config.maxRootDepth) continue;

      for (const direction of rootForkDirections(block)) {
        const x = block.x + direction.x;
        const y = block.y + direction.y;
        if (before.blockAt(x, y)) continue;
        actions.push({
          name: "branch root",
          cost: 1,
          weight: 1,
          changes: [{
            kind: "set",
            block: {
              kind: "root",
              x,
              y,
              thickness: 1,
              parent: { x: block.x, y: block.y },
              direction,
              depth,
            },
          }],
        });
      }
    }
    return actions;
  },
};

const thickenRoot: ActionRule<TreeRuleConfig, TreeBlock> = {
  name: "thicken root",
  weight: habitWeight("thickenRoot"),
  propose({ before }) {
    return before.blocks
      .filter((block): block is RootBlock =>
        block.kind === "root" && block.thickness < before.config.maxRootGrowthStage,
      )
      .map((root): TreeAction => ({
        name: "thicken root",
        cost: 1,
        weight: 1,
        changes: [{
          kind: "set",
          block: { ...cloneRoot(root), thickness: root.thickness + 1 },
        }],
      }));
  },
};

const externalOccupancy: PlantConstraint<TreeRuleConfig, TreeBlock> = {
  accepts({ before, canOccupy }, action) {
    return action.changes.every((change) =>
      change.kind !== "set" ||
      before.blockAt(change.block.x, change.block.y) !== null ||
      canOccupy(
        change.block.x,
        change.block.y,
        change.block.kind === "root" ? "soil" : "air",
      ),
    );
  },
};

const branchClearance: PlantConstraint<TreeRuleConfig, TreeBlock> = {
  accepts({ before, canOccupy }, action, after) {
    return action.changes.every((change) => {
      if (change.kind !== "set" || change.block.kind !== "branch") return true;
      const branch = change.block;
      if (before.blockAt(branch.x, branch.y)?.kind === "branch") return true;

      return CARDINAL_DIRECTIONS.every((direction) => {
        const x = branch.x + direction.x;
        const y = branch.y + direction.y;
        if (x === branch.parent.x && y === branch.parent.y) return true;
        const neighbor = after.blockAt(x, y);
        return neighbor ? !isStructural(neighbor) : canOccupy(x, y, "air");
      });
    });
  },
};

// Canopy blocks never arrive in the sliver resting on the ground or another
// tree. Existing blocks may still grow if the world closes up beneath them.
const canopyFooting: PlantConstraint<TreeRuleConfig, TreeBlock> = {
  accepts({ before, canOccupy }, action) {
    return action.changes.every((change) => {
      if (
        change.kind !== "set" ||
        (change.block.kind !== "leaf" && change.block.kind !== "branch")
      ) return true;

      const block = change.block;
      if (before.blockAt(block.x, block.y)?.kind === block.kind) return true;

      return canOccupy(block.x, block.y + 1, "air");
    });
  },
};

// Underground the medium itself is solid, so roots need no free space around
// them — only separation from each other, or they mat into a solid mass.
const rootClearance: PlantConstraint<TreeRuleConfig, TreeBlock> = {
  accepts({ before }, action, after) {
    return action.changes.every((change) => {
      if (change.kind !== "set" || change.block.kind !== "root") return true;
      const root = change.block;
      if (before.blockAt(root.x, root.y)?.kind === "root") return true;

      return CARDINAL_DIRECTIONS.every((direction) => {
        const x = root.x + direction.x;
        const y = root.y + direction.y;
        if (x === root.parent.x && y === root.parent.y) return true;
        return after.blockAt(x, y)?.kind !== "root";
      });
    });
  },
};

const legalTreeState: PlantConstraint<TreeRuleConfig, TreeBlock> = {
  accepts({ before }, action, after) {
    if (
      action.changes.every((change) =>
        change.kind === "set" && change.block.kind === "leaf"
      )
    ) {
      const base = treeIndex(before).bases[0]!;
      return action.changes.every((change) =>
        change.kind === "set" &&
        change.block.kind === "leaf" &&
        leafBlockIsLegal(after, base, change.block)
      );
    }
    if (
      action.changes.length === 1 &&
      action.changes[0]?.kind === "set" &&
      action.changes[0].block.kind === "root"
    ) {
      return rootActionIsLegal(before, after, action.changes[0].block);
    }
    const structuralChanges = action.changes.filter((change) =>
      change.kind === "set" && isStructural(change.block)
    );
    if (
      structuralChanges.length === 1 &&
      structuralChanges[0]?.kind === "set" &&
      isStructural(structuralChanges[0].block) &&
      before.blockAt(
        structuralChanges[0].block.x,
        structuralChanges[0].block.y,
      )?.kind !== "seed" &&
      action.changes.every((change) =>
        change === structuralChanges[0] ||
        (change.kind === "set" && change.block.kind === "leaf") ||
        (change.kind === "remove" &&
          before.blockAt(change.x, change.y)?.kind === "leaf")
      )
    ) {
      const structural = structuralChanges[0].block;
      if (!structuralActionIsLegal(before, after, structural)) return false;
      const base = treeIndex(before).bases[0]!;
      for (const change of action.changes) {
        if (
          change.kind === "set" &&
          change.block.kind === "leaf" &&
          !leafBlockIsLegal(after, base, change.block)
        ) return false;
        if (change === structuralChanges[0]) continue;
        const position = change.kind === "set" ? change.block : change;
        for (const direction of CARDINAL_DIRECTIONS) {
          const neighbor = after.blockAt(
            position.x + direction.x,
            position.y + direction.y,
          );
          if (neighbor?.kind === "leaf" && !leafIsSupported(after, neighbor)) {
            return false;
          }
        }
      }
      return true;
    }
    return stateError(after) === null;
  },
};

export interface CrownMassBalance {
  signedMoment: number;
  radialMoment: number;
  score: number;
}

export function crownMassBalance(
  state: Pick<TreeState, "blocks">,
): CrownMassBalance {
  let signedMoment = 0;
  let radialMoment = 0;
  for (const block of state.blocks) {
    const mass = crownBlockMass(block);
    const moment = mass * block.x;
    signedMoment += moment;
    radialMoment += Math.abs(moment);
  }
  return {
    signedMoment,
    radialMoment,
    score: radialMoment === 0
      ? 1
      : 1 - Math.abs(signedMoment) / radialMoment,
  };
}

function crownBlockMass(block: TreeBlock): number {
  if (block.kind === "leaf") return block.growthStage;
  if (block.kind === "branch" || block.kind === "wood") {
    return block.thickness * 2;
  }
  return 0;
}

function crownBalancePreference(
  before: TreeState,
  after: TreeState,
): number {
  const preference = before.config.crownBalance;
  if (preference === 0) return 1;
  const current = crownMassBalance(before);
  if (current.radialMoment === 0) return 1;
  const next = crownMassBalance(after);
  const improvement = next.score - current.score;
  const maturity = Math.min(1, current.radialMoment / 12);
  return Math.exp(preference * maturity * improvement * 3);
}

export function leafEnergyPerSecond(blocks: readonly TreeBlock[]): number {
  let production = 0;
  for (const block of blocks) {
    if (block.kind === "leaf") production += block.growthStage * 0.25;
  }
  return production;
}

export function rootEnergyPerSecond(
  blocks: readonly TreeBlock[],
  rootEnergyPerThickness: number,
): number {
  let production = 0;
  for (const block of blocks) {
    if (block.kind === "root") production += block.thickness * rootEnergyPerThickness;
  }
  return production;
}

function treeEnergyCapacities(state: TreeState): TreeEnergyCapacities {
  const known = ENERGY_CAPACITIES.get(state);
  if (known) return known;
  const capacities = {
    leaf: leafEnergyPerSecond(state.blocks),
    root: rootEnergyPerSecond(
      state.blocks,
      state.config.rootEnergyPerThickness,
    ),
  };
  ENERGY_CAPACITIES.set(state, capacities);
  return capacities;
}

export function treeEnergyProductionAfter(
  state: TreeState,
  changes: readonly BlockChange<TreeBlock>[],
): number {
  const capacities = treeEnergyCapacities(state);
  let leafEnergy = capacities.leaf;
  let rootEnergy = capacities.root;
  const changed = new Map<number, TreeBlock | null>();

  const removeContribution = (block: TreeBlock | null): void => {
    if (block?.kind === "leaf") leafEnergy -= block.growthStage * 0.25;
    if (block?.kind === "root") {
      rootEnergy -= block.thickness * state.config.rootEnergyPerThickness;
    }
  };
  const addContribution = (block: TreeBlock | null): void => {
    if (block?.kind === "leaf") leafEnergy += block.growthStage * 0.25;
    if (block?.kind === "root") {
      rootEnergy += block.thickness * state.config.rootEnergyPerThickness;
    }
  };

  for (const change of changes) {
    const x = change.kind === "set" ? change.block.x : change.x;
    const y = change.kind === "set" ? change.block.y : change.y;
    const key = positionKey(x, y);
    const previous = changed.has(key)
      ? changed.get(key)!
      : state.blockAt(x, y);
    const next = change.kind === "set" ? change.block : null;
    removeContribution(previous);
    addContribution(next);
    changed.set(key, next);
  }

  return state.config.baseEnergyProductionPerSecond + Math.min(leafEnergy, rootEnergy);
}

export const TREE_DEFINITION: PlantDefinition<TreeRuleConfig, TreeBlock> = {
  actionRules: [
    germinate,
    extendTrunk,
    extendBranch,
    replaceLeafWithBranch,
    dropBranchAtCapacity,
    shedLeavesAndThicken,
    thickenWood,
    growLeaf,
    placeLeaf,
    growTaproot,
    extendRoot,
    branchRoot,
    thickenRoot,
  ],
  constraints: [
    externalOccupancy,
    branchClearance,
    canopyFooting,
    rootClearance,
    legalTreeState,
  ],
  cloneBlock: cloneTreeBlock,
  // Canopy and roots must grow in balance: the tree only produces the lesser
  // of what its leaves photosynthesize and what its roots can draw up.
  energyProduction(state) {
    const capacities = treeEnergyCapacities(state);
    return state.config.baseEnergyProductionPerSecond + Math.min(
      capacities.leaf,
      capacities.root,
    );
  },
  energyProductionAfter(state, changes) {
    return treeEnergyProductionAfter(state, changes);
  },
  actionPreference(before, _action, after) {
    return crownBalancePreference(before, after);
  },
  growthChance(energy) {
    return Math.min(1, Math.sqrt(energy) / 10);
  },
  strategicBias(state) {
    return state.config.strategicBias;
  },
  assertInitialState(state) {
    const error = stateError(state);
    if (error) throw new Error(error);
  },
};

function branchDirections(block: StructuralBlock): readonly TreePosition[] {
  if (block.kind === "wood") return [{ x: -1, y: 0 }, { x: 1, y: 0 }];
  return block.direction.x === 0
    ? [{ x: -1, y: 0 }, { x: 1, y: 0 }]
    : [{ x: 0, y: -1 }, { x: 0, y: 1 }];
}

function extensionChanges(
  state: TreeState,
  grown: TreeBlock,
  direction: TreePosition,
  occupant: TreeBlock | null,
): readonly BlockChange<TreeBlock>[] | null {
  const changes: BlockChange<TreeBlock>[] = [{ kind: "set", block: grown }];
  if (occupant?.kind !== "leaf") return changes;

  const x = occupant.x + direction.x;
  const y = occupant.y + direction.y;
  // A shoved leaf crushes a leaf in its way — the set replaces it. Anything
  // else in the way is immovable and the growth does not happen at all.
  const inTheWay = state.blockAt(x, y);
  if (inTheWay && inTheWay.kind !== "leaf") return null;
  changes.push({
    kind: "set",
    block: { ...occupant, x, y },
  });
  return changes;
}

function collectEmptyNeighbors(
  context: TreeContext,
  source: TreePosition,
  directions: readonly TreePosition[],
  positions: Map<string, TreePosition>,
): void {
  for (const direction of directions) {
    const position = { x: source.x + direction.x, y: source.y + direction.y };
    if (context.before.blockAt(position.x, position.y)) continue;
    positions.set(`${position.x},${position.y}`, position);
  }
}

function treeIndex(state: TreeState): TreeIndex {
  const known = TREE_INDEXES.get(state);
  if (known) return known;

  const bases: TreeBlock[] = [];
  const structural: StructuralBlock[] = [];
  const branches: BranchBlock[] = [];
  const roots: RootBlock[] = [];
  const structuralChildren = new Map<number, StructuralBlock[]>();
  const rootChildren = new Map<number, RootBlock[]>();

  for (const block of state.blocks) {
    if (block.kind === "seed" || (block.kind === "wood" && block.parent === null)) {
      bases.push(block);
    }
    if (isStructural(block)) {
      structural.push(block);
      if (block.kind === "branch") branches.push(block);
      if (block.parent) {
        const key = positionKey(block.parent.x, block.parent.y);
        const children = structuralChildren.get(key);
        if (children) children.push(block);
        else structuralChildren.set(key, [block]);
      }
    } else if (block.kind === "root") {
      roots.push(block);
      const key = positionKey(block.parent.x, block.parent.y);
      const children = rootChildren.get(key);
      if (children) children.push(block);
      else rootChildren.set(key, [block]);
    }
  }

  const branchRoots = branches.filter((branch) => isBranchRoot(state, branch));
  const branchRootByPosition = new Map(
    branchRoots.map((branch) => [positionKey(branch.x, branch.y), branch]),
  );
  const rootForks = roots.filter((root) => isRootFork(state, root));
  const rootForkByPosition = new Map(
    rootForks.map((root) => [positionKey(root.x, root.y), root]),
  );

  const rootSubtreeWeight = new Map<RootBlock, number>();
  const weighRoot = (root: RootBlock): number => {
    const known = rootSubtreeWeight.get(root);
    if (known !== undefined) return known;
    const children = rootChildren.get(positionKey(root.x, root.y)) ?? NO_ROOT_CHILDREN;
    const weight = root.thickness + children.reduce((sum, child) => sum + weighRoot(child), 0);
    rootSubtreeWeight.set(root, weight);
    return weight;
  };
  for (const root of roots) weighRoot(root);

  const index = {
    bases,
    structural,
    branchRoots,
    branchRootByPosition,
    roots,
    rootForks,
    rootForkByPosition,
    structuralChildren,
    rootChildren,
    rootSubtreeWeight,
  };
  TREE_INDEXES.set(state, index);
  return index;
}

function rootActionIsLegal(
  before: TreeState,
  after: TreeState,
  root: RootBlock,
): boolean {
  const index = treeIndex(before);
  const occupant = before.blockAt(root.x, root.y);
  if (occupant && occupant.kind !== "root") return false;
  const previous = occupant?.kind === "root" ? occupant : null;
  const children = previous
    ? index.rootChildren.get(positionKey(previous.x, previous.y)) ?? NO_ROOT_CHILDREN
    : NO_ROOT_CHILDREN;

  if (rootStructureError(after, root, children)) return false;
  for (const child of children) {
    const difference = root.thickness - child.thickness;
    if (difference < 0 || difference > 2) return false;
  }

  const fork = isRootFork(after, root);
  const base = index.bases[0]!;
  if (fork && root.y - base.y < after.config.minimumRootBranchDepth) return false;
  if (
    !previous &&
    fork &&
    hasNearbyFacingBlock(
      index.rootForkByPosition,
      root,
      after.config.minimumBranchSeparation,
    )
  ) return false;

  const delta = root.thickness - (previous?.thickness ?? 0);
  if (previous) {
    const ownDraw = index.rootSubtreeWeight.get(previous)! - previous.thickness;
    if (ownDraw > after.config.rootStrength * root.thickness) return false;
  }

  let parent = after.blockAt(root.parent.x, root.parent.y);
  while (parent?.kind === "root") {
    const draw = index.rootSubtreeWeight.get(parent)! - parent.thickness + delta;
    if (draw > after.config.rootStrength * parent.thickness) return false;
    parent = after.blockAt(parent.parent.x, parent.parent.y);
  }

  return true;
}

function structuralActionIsLegal(
  before: TreeState,
  after: TreeState,
  block: StructuralBlock,
): boolean {
  const index = treeIndex(before);
  const occupant = before.blockAt(block.x, block.y);
  if (occupant?.kind === "seed" || occupant?.kind === "root") return false;
  const previous = occupant && isStructural(occupant) ? occupant : null;
  if (previous && previous.kind !== block.kind) return false;
  if (!previous && block.kind === "wood" && block.parent === null) return false;

  if (
    !Number.isInteger(block.x) ||
    !Number.isInteger(block.y) ||
    !Number.isInteger(block.thickness) ||
    block.thickness <= 0
  ) return false;
  if (
    block.kind === "wood" &&
    block.thickness > after.config.maxWoodGrowthStage
  ) return false;
  if (block.kind === "branch") {
    if (
      block.thickness > after.config.maxBranchGrowthStage ||
      !Number.isInteger(block.depth) ||
      block.depth < 1 ||
      block.depth > after.config.maxBranchDepth ||
      index.bases[0]!.y - block.y < after.config.minimumCanopyHeight
    ) return false;
  }

  const children = previous
    ? index.structuralChildren.get(positionKey(previous.x, previous.y)) ??
      NO_STRUCTURAL_CHILDREN
    : NO_STRUCTURAL_CHILDREN;
  if (structuralError(after, block, children)) return false;
  for (const child of children) {
    const difference = block.thickness - child.thickness;
    if (
      difference < 0 ||
      (difference > 2 && !(child.kind === "branch" && block.kind === "wood"))
    ) return false;
  }

  if (
    !previous &&
    block.kind === "branch" &&
    isBranchRoot(after, block) &&
    hasNearbyFacingBlock(
      index.branchRootByPosition,
      block,
      after.config.minimumBranchSeparation,
    )
  ) return false;

  const leavesToCheck = new Map<number, LeafBlock>();
  const rememberLeaf = (x: number, y: number): void => {
    const candidate = after.blockAt(x, y);
    if (candidate?.kind === "leaf") {
      leavesToCheck.set(positionKey(x, y), candidate);
    }
  };
  if (occupant?.kind === "leaf") {
    for (const direction of CARDINAL_DIRECTIONS) {
      rememberLeaf(block.x + direction.x, block.y + direction.y);
    }
  }
  if (previous && previous.thickness <= 3 && block.thickness > 3) {
    rememberLeaf(block.x - 1, block.y);
    rememberLeaf(block.x + 1, block.y);
    rememberLeaf(block.x, block.y - 1);
  }
  for (const leaf of leavesToCheck.values()) {
    if (!leafIsSupported(after, leaf)) return false;
  }

  const loads = supportedLoads(before);
  const ownLoad = previous ? loads.get(previous)! : 0;
  const strength = block.kind === "wood"
    ? after.config.woodStrength
    : after.config.branchStrength;
  if (ownLoad > strength * block.thickness) return false;

  const branchDelta = block.thickness - (previous?.thickness ?? 0);
  const trunkWeight = (structural: StructuralBlock | null): number => {
    if (!structural) return 0;
    return structural.kind === "branch" &&
        structural.thickness <= after.config.weightlessBranches
      ? 0
      : structural.thickness;
  };
  const trunkDelta = trunkWeight(block) - trunkWeight(previous);

  if (block.parent) {
    let parent = after.blockAt(block.parent.x, block.parent.y);
    while (parent && isStructural(parent)) {
      const beforeParent = before.blockAt(parent.x, parent.y);
      if (!beforeParent || !isStructural(beforeParent)) return false;
      const resultingLoad = loads.get(beforeParent)! +
        (parent.kind === "wood" ? trunkDelta : branchDelta);
      const parentStrength = parent.kind === "wood"
        ? after.config.woodStrength
        : after.config.branchStrength;
      if (resultingLoad > parentStrength * parent.thickness) return false;
      parent = parent.parent
        ? after.blockAt(parent.parent.x, parent.parent.y)
        : null;
    }
  }

  return true;
}

function stateError(state: TreeState): string | null {
  const bases = treeIndex(state).bases;
  if (bases.length !== 1) return "a tree must own exactly one base";
  if (bases[0]?.kind === "seed" && state.blocks.length !== 1) {
    return "a seed must be the tree's only block";
  }
  const base = bases[0]!;

  for (const block of state.blocks) {
    if (!Number.isInteger(block.x) || !Number.isInteger(block.y)) {
      return `${block.kind} position must use integer coordinates`;
    }
    if (
      (block.kind === "leaf" || block.kind === "branch") &&
      base.y - block.y < state.config.minimumCanopyHeight
    ) {
      return `${block.kind} at (${block.x}, ${block.y}) is below minimumCanopyHeight`;
    }
    if (block.kind === "wood" && block.thickness > state.config.maxWoodGrowthStage) {
      return "wood thickness exceeds maxWoodGrowthStage";
    }
    if (block.kind === "branch") {
      if (block.thickness > state.config.maxBranchGrowthStage) {
        return "branch thickness exceeds maxBranchGrowthStage";
      }
      if (
        !Number.isInteger(block.depth) ||
        block.depth < 1 ||
        block.depth > state.config.maxBranchDepth
      ) {
        return "branch depth exceeds maxBranchDepth";
      }
    }
    if (block.kind === "leaf") {
      if (!Number.isInteger(block.growthStage) || block.growthStage <= 0) {
        return "leaf growth stage must be positive";
      }
      if (block.growthStage > state.config.maxLeafGrowthStage) {
        return "leaf growth stage exceeds maxLeafGrowthStage";
      }
    }
    if (isStructural(block)) {
      const topologyError = structuralError(state, block);
      if (topologyError) return topologyError;
    }
    if (block.kind === "root") {
      const rootError = rootStructureError(state, block);
      if (rootError) return rootError;
      if (
        isRootFork(state, block) &&
        block.y - base.y < state.config.minimumRootBranchDepth
      ) {
        return `root at (${block.x}, ${block.y}) branches above minimumRootBranchDepth`;
      }
    }
    if (block.kind === "leaf" && !leafIsSupported(state, block)) {
      return `leaf at (${block.x}, ${block.y}) is unsupported`;
    }
  }

  const spacingError = branchSpacingError(state);
  if (spacingError) return spacingError;
  const rootSpacing = rootSpacingError(state);
  if (rootSpacing) return rootSpacing;
  const weightError = supportedWeightError(state);
  if (weightError) return weightError;
  const drawError = rootDrawError(state);
  if (drawError) return drawError;

  return null;
}

function rootStructureError(
  state: TreeState,
  root: RootBlock,
  children: readonly RootBlock[] = rootChildren(state, root),
): string | null {
  if (!Number.isInteger(root.thickness) || root.thickness <= 0) {
    return "root thickness must be positive";
  }
  if (root.thickness > state.config.maxRootGrowthStage) {
    return "root thickness exceeds maxRootGrowthStage";
  }
  if (
    !Number.isInteger(root.depth) ||
    root.depth < 1 ||
    root.depth > state.config.maxRootDepth
  ) {
    return "root depth exceeds maxRootDepth";
  }
  if (!ROOT_DIRECTIONS.some((direction) => sameDirection(root.direction, direction))) {
    return "a root must face down or sideways";
  }

  const parent = state.blockAt(root.parent.x, root.parent.y);
  if (parent?.kind !== "wood" && parent?.kind !== "root") {
    return "a root must grow from the trunk base or another root";
  }
  if (
    root.x !== parent.x + root.direction.x ||
    root.y !== parent.y + root.direction.y
  ) {
    return "a root must be directly in front of its parent";
  }

  if (parent.kind === "wood") {
    if (parent.parent !== null) return "a taproot must grow from the trunk base";
    if (root.direction.y !== 1 || root.depth !== 1) {
      return "a taproot must grow straight down at depth one";
    }
  } else {
    const continuation =
      root.depth === parent.depth && sameDirection(root.direction, parent.direction);
    const fork =
      root.depth === parent.depth + 1 && perpendicular(root.direction, parent.direction);
    if (!continuation && !fork) {
      return "a root must continue forward or fork perpendicularly";
    }
  }

  const difference = parent.thickness - root.thickness;
  if (difference < 0) return "a root cannot be thicker than its parent";
  if (difference > 2 && parent.kind === "root") {
    return "root taper must remain between zero and two";
  }

  if (root.thickness > 2 && children.length === 0) {
    return "a root thicker than two needs root growth attached";
  }

  return null;
}

function rootSpacingError(state: TreeState): string | null {
  const forks = treeIndex(state).rootForks;

  for (let i = 0; i < forks.length; i++) {
    const first = forks[i]!;
    for (let j = i + 1; j < forks.length; j++) {
      const second = forks[j]!;
      if (!sameDirection(first.direction, second.direction)) continue;
      const distance = Math.abs(first.x - second.x) + Math.abs(first.y - second.y);
      if (distance <= state.config.minimumBranchSeparation) {
        return `same-facing root forks at (${first.x}, ${first.y}) and (${second.x}, ${second.y}) are too close`;
      }
    }
  }

  return null;
}

// The underground mirror of structural weight: everything a root's subtree
// draws must flow up through it, and a root of thickness t only carries
// rootStrength × t. This is what keeps root systems compact and tapered.
function rootDrawError(state: TreeState): string | null {
  const index = treeIndex(state);
  for (const block of index.roots) {
    const draw = (index.rootChildren.get(positionKey(block.x, block.y)) ?? NO_ROOT_CHILDREN)
      .reduce((sum, child) => sum + index.rootSubtreeWeight.get(child)!, 0);
    if (draw > state.config.rootStrength * block.thickness) {
      return `root at (${block.x}, ${block.y}) cannot draw ${draw} through thickness ${block.thickness}`;
    }
  }

  return null;
}

function isRootFork(state: TreeState, root: RootBlock): boolean {
  const parent = state.blockAt(root.parent.x, root.parent.y);
  return parent?.kind === "root" && root.depth === parent.depth + 1;
}

// Down-roots fork sideways; lateral roots fork downward. Upward is never open,
// so a fork is always perpendicular and never climbs toward the surface.
function rootForkDirections(root: RootBlock): readonly TreePosition[] {
  return root.direction.y === 1
    ? [{ x: -1, y: 0 }, { x: 1, y: 0 }]
    : [{ x: 0, y: 1 }];
}

function rootChildren(state: TreeState, parent: RootBlock): readonly RootBlock[] {
  return treeIndex(state).rootChildren.get(positionKey(parent.x, parent.y)) ?? NO_ROOT_CHILDREN;
}

function structuralError(
  state: TreeState,
  block: StructuralBlock,
  children: readonly StructuralBlock[] = structuralChildren(state, block),
): string | null {
  if (!Number.isInteger(block.thickness) || block.thickness <= 0) {
    return `${block.kind} thickness must be positive`;
  }

  if (block.kind === "wood" && block.parent) {
    const parent = state.blockAt(block.parent.x, block.parent.y);
    if (parent?.kind !== "wood") return "trunk wood must grow from trunk wood";
    if (block.x !== parent.x || block.y !== parent.y - 1) {
      return "trunk wood must be directly above its parent";
    }
  }

  if (block.kind === "branch") {
    const parent = state.blockAt(block.parent.x, block.parent.y);
    if (!parent || !isStructural(parent)) return "a branch must have a structural parent";
    if (!isCardinalDirection(block.direction)) return "a branch must face a cardinal direction";
    if (
      block.x !== parent.x + block.direction.x ||
      block.y !== parent.y + block.direction.y
    ) {
      return "a branch must be directly in front of its parent";
    }

    if (parent.kind === "wood") {
      if (block.depth !== 1 || block.direction.y !== 0) {
        return "a trunk branch must be horizontal and depth one";
      }
    } else {
      const continuation =
        block.depth === parent.depth && sameDirection(block.direction, parent.direction);
      const recursiveBranch =
        block.depth === parent.depth + 1 && perpendicular(block.direction, parent.direction);
      if (!continuation && !recursiveBranch) {
        return "a branch must continue forward or recurse perpendicularly";
      }
    }
  }

  if (block.parent) {
    const parent = state.blockAt(block.parent.x, block.parent.y);
    if (!parent || !isStructural(parent)) return `${block.kind} has no structural parent`;
    const difference = parent.thickness - block.thickness;
    if (difference < 0) return "structural wood cannot be thicker than its parent";
    if (difference > 2 && !(block.kind === "branch" && parent.kind === "wood")) {
      return "wood taper must remain between zero and two";
    }
  }

  if (block.thickness > 2 && !hasInlineStructuralChild(block, children) && !hasDependentLeaf(state, block)) {
    return `${block.kind} thicker than two needs wood or leaf growth attached`;
  }

  return null;
}

function branchSpacingError(state: TreeState): string | null {
  const roots = treeIndex(state).branchRoots;

  for (let i = 0; i < roots.length; i++) {
    const first = roots[i]!;
    for (let j = i + 1; j < roots.length; j++) {
      const second = roots[j]!;
      if (!sameDirection(first.direction, second.direction)) continue;
      const distance = Math.abs(first.x - second.x) + Math.abs(first.y - second.y);
      if (distance <= state.config.minimumBranchSeparation) {
        return `same-facing branch roots at (${first.x}, ${first.y}) and (${second.x}, ${second.y}) are too close`;
      }
    }
  }

  return null;
}

function isBranchRoot(state: TreeState, block: BranchBlock): boolean {
  const parent = state.blockAt(block.parent.x, block.parent.y);
  return parent?.kind === "wood" ||
    (parent?.kind === "branch" && block.depth === parent.depth + 1);
}

function supportedWeightError(state: TreeState): string | null {
  const loads = supportedLoads(state);
  for (const block of treeIndex(state).structural) {
    const load = loads.get(block)!;
    const strength = block.kind === "branch"
      ? state.config.branchStrength
      : state.config.woodStrength;
    if (load > strength * block.thickness) {
      return `${block.kind} at (${block.x}, ${block.y}) cannot support ${load} weight`;
    }
  }

  return null;
}

function supportedLoads(state: TreeState): ReadonlyMap<StructuralBlock, number> {
  const known = SUPPORTED_LOADS.get(state);
  if (known) return known;

  const trunkSubtreeWeights = new Map<StructuralBlock, number>();
  const branchSubtreeWeights = new Map<StructuralBlock, number>();
  const subtreeWeight = (
    block: StructuralBlock,
    supportedByTrunk: boolean,
  ): number => {
    const weights = supportedByTrunk ? trunkSubtreeWeights : branchSubtreeWeights;
    const known = weights.get(block);
    if (known !== undefined) return known;
    const isWeightless = supportedByTrunk &&
      block.kind === "branch" &&
      block.thickness <= state.config.weightlessBranches;
    const ownWeight = isWeightless ? 0 : block.thickness;
    const weight = ownWeight + structuralChildren(state, block)
      .reduce(
        (sum, child) => sum + subtreeWeight(child, supportedByTrunk),
        0,
      );
    weights.set(block, weight);
    return weight;
  };

  const loads = new Map<StructuralBlock, number>();
  for (const block of treeIndex(state).structural) {
    loads.set(
      block,
      structuralChildren(state, block)
        .reduce(
          (sum, child) => sum + subtreeWeight(child, block.kind === "wood"),
          0,
        ),
    );
  }
  SUPPORTED_LOADS.set(state, loads);
  return loads;
}

function structuralChildren(
  state: TreeState,
  parent: StructuralBlock,
): readonly StructuralBlock[] {
  return treeIndex(state).structuralChildren.get(positionKey(parent.x, parent.y)) ??
    NO_STRUCTURAL_CHILDREN;
}

function structuralSubtree(
  state: TreeState,
  root: StructuralBlock,
): readonly StructuralBlock[] {
  return [
    root,
    ...structuralChildren(state, root)
      .flatMap((child) => structuralSubtree(state, child)),
  ];
}

function atCapacity(load: number, capacity: number): boolean {
  return load >= capacity - Number.EPSILON * Math.max(1, capacity);
}

function isCardinalDirection(direction: TreePosition): boolean {
  return Number.isInteger(direction.x) &&
    Number.isInteger(direction.y) &&
    Math.abs(direction.x) + Math.abs(direction.y) === 1;
}

function hasNearbyFacingBlock<Block extends TreePosition & { direction: TreePosition }>(
  byPosition: ReadonlyMap<number, Block>,
  block: Block,
  separation: number,
): boolean {
  for (let dx = -separation; dx <= separation; dx++) {
    const verticalRange = separation - Math.abs(dx);
    for (let dy = -verticalRange; dy <= verticalRange; dy++) {
      const other = byPosition.get(positionKey(block.x + dx, block.y + dy));
      if (other && sameDirection(block.direction, other.direction)) return true;
    }
  }
  return false;
}

function sameDirection(a: TreePosition, b: TreePosition): boolean {
  return a.x === b.x && a.y === b.y;
}

function perpendicular(a: TreePosition, b: TreePosition): boolean {
  return a.x * b.x + a.y * b.y === 0;
}

function hasInlineStructuralChild(
  block: StructuralBlock,
  children: readonly StructuralBlock[],
): boolean {
  return children.some((child) => {
    if (block.kind === "wood") return child.kind === "wood";
    return child.kind === "branch" &&
      child.depth === block.depth &&
      sameDirection(child.direction, block.direction);
  });
}

function hasDependentLeaf(state: TreeState, block: StructuralBlock): boolean {
  if (block.thickness > 3) return false;
  return [
    state.blockAt(block.x - 1, block.y),
    state.blockAt(block.x + 1, block.y),
    state.blockAt(block.x, block.y - 1),
  ].some((candidate) => candidate?.kind === "leaf");
}

function leavesLostByThickening(
  state: TreeState,
  thickened: StructuralBlock,
): readonly LeafBlock[] {
  if (thickened.thickness !== 3 || !hasDependentLeaf(state, thickened)) return [];
  return leavesLostAfterStructuralChange(
    state,
    [thickened],
    (block) => block === thickened ? block.thickness + 1 : block.thickness,
  );
}

function leavesLostAfterStructuralRemoval(
  state: TreeState,
  removed: ReadonlySet<StructuralBlock>,
): readonly LeafBlock[] {
  return leavesLostAfterStructuralChange(
    state,
    removed,
    (block) => removed.has(block) ? null : block.thickness,
  );
}

function leavesLostAfterStructuralChange(
  state: TreeState,
  changedStructural: Iterable<StructuralBlock>,
  resultingThickness: (block: StructuralBlock) => number | null,
): readonly LeafBlock[] {
  const removed = new Set<LeafBlock>();
  const queued = new Set<number>();
  const queue: LeafBlock[] = [];
  const enqueueLeafAt = (x: number, y: number): void => {
    const leaf = state.blockAt(x, y);
    if (leaf?.kind !== "leaf" || removed.has(leaf)) return;
    const key = positionKey(x, y);
    if (queued.has(key)) return;
    queued.add(key);
    queue.push(leaf);
  };
  const remainsSupported = (leaf: LeafBlock): boolean => {
    for (const [x, y] of [
      [leaf.x - 1, leaf.y],
      [leaf.x + 1, leaf.y],
      [leaf.x, leaf.y + 1],
    ] as const) {
      const neighbor = state.blockAt(x, y);
      if (!neighbor || !isStructural(neighbor)) continue;
      const thickness = resultingThickness(neighbor);
      if (thickness !== null && thickness <= 3) return true;
    }
    for (const direction of CARDINAL_DIRECTIONS) {
      const neighbor = state.blockAt(
        leaf.x + direction.x,
        leaf.y + direction.y,
      );
      if (
        neighbor?.kind === "leaf" &&
        !removed.has(neighbor) &&
        neighbor.growthStage >=
          leaf.growthStage + state.config.leafSupportStageDifference
      ) return true;
    }
    return false;
  };

  for (const block of changedStructural) {
    enqueueLeafAt(block.x - 1, block.y);
    enqueueLeafAt(block.x + 1, block.y);
    enqueueLeafAt(block.x, block.y - 1);
  }

  for (let index = 0; index < queue.length; index++) {
    const leaf = queue[index]!;
    queued.delete(positionKey(leaf.x, leaf.y));
    if (removed.has(leaf) || remainsSupported(leaf)) continue;
    removed.add(leaf);
    for (const direction of CARDINAL_DIRECTIONS) {
      enqueueLeafAt(leaf.x + direction.x, leaf.y + direction.y);
    }
  }

  return [...removed];
}

function leafBlockIsLegal(
  state: TreeState,
  base: TreeBlock,
  leaf: LeafBlock,
): boolean {
  return Number.isInteger(leaf.x) &&
    Number.isInteger(leaf.y) &&
    Number.isInteger(leaf.growthStage) &&
    leaf.growthStage > 0 &&
    leaf.growthStage <= state.config.maxLeafGrowthStage &&
    base.y - leaf.y >= state.config.minimumCanopyHeight &&
    leafIsSupported(state, leaf);
}

function leafIsSupported(state: TreeState, leaf: LeafBlock): boolean {
  for (const [x, y] of [
    [leaf.x - 1, leaf.y],
    [leaf.x + 1, leaf.y],
    [leaf.x, leaf.y + 1],
  ] as const) {
    const neighbor = state.blockAt(x, y);
    if (neighbor && isStructural(neighbor) && neighbor.thickness <= 3) return true;
  }

  return CARDINAL_DIRECTIONS.some((direction) => {
    const neighbor = state.blockAt(leaf.x + direction.x, leaf.y + direction.y);
    return neighbor?.kind === "leaf" &&
      neighbor.growthStage >= leaf.growthStage + state.config.leafSupportStageDifference;
  });
}

function isStructural(block: TreeBlock): block is StructuralBlock {
  return block.kind === "wood" || block.kind === "branch";
}

function cloneStructural(block: StructuralBlock): StructuralBlock {
  return block.kind === "branch"
    ? { ...block, parent: { ...block.parent }, direction: { ...block.direction } }
    : { ...block, parent: block.parent ? { ...block.parent } : null };
}

function cloneRoot(block: RootBlock): RootBlock {
  return { ...block, parent: { ...block.parent }, direction: { ...block.direction } };
}

function cloneTreeBlock(block: TreeBlock): TreeBlock {
  if (isStructural(block)) return cloneStructural(block);
  if (block.kind === "root") return cloneRoot(block);
  return { ...block };
}
