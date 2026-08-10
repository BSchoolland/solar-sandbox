import {
  type ActionRule,
  type GrowthAction,
  type GrowthContext,
  type PlantConstraint,
  type PlantDefinition,
  type PlantSnapshot,
} from "./growth";
import type {
  BranchBlock,
  LeafBlock,
  StructuralBlock,
  TreeBlock,
  TreePosition,
  TreeRuleConfig,
} from "./tree";

type TreeAction = GrowthAction<TreeBlock>;
type TreeContext = GrowthContext<TreeRuleConfig, TreeBlock>;
type TreeState = PlantSnapshot<TreeRuleConfig, TreeBlock>;

const WOOD_CARDINAL_DIRECTIONS: readonly TreePosition[] = [
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: -1 },
];

const CARDINAL_DIRECTIONS: readonly TreePosition[] = [
  ...WOOD_CARDINAL_DIRECTIONS,
  { x: 0, y: 1 },
];

const germinate: ActionRule<TreeRuleConfig, TreeBlock> = {
  propose({ before }) {
    return before.blocks
      .filter((block) => block.kind === "seed")
      .map((seed): TreeAction => ({
        name: "germinate",
        cost: 1,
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
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (block.kind !== "wood" || block.thickness > 3) continue;
      const x = block.x;
      const y = block.y - 1;
      const occupant = before.blockAt(x, y);
      if (occupant && occupant.kind !== "leaf") continue;
      actions.push({
        name: "extend trunk",
        cost: 1,
        changes: [{
          kind: "set",
          block: {
            kind: "wood",
            x,
            y,
            thickness: 1,
            parent: { x: block.x, y: block.y },
          },
        }],
      });
    }
    return actions;
  },
};

const extendBranch: ActionRule<TreeRuleConfig, TreeBlock> = {
  propose({ before }) {
    const actions: TreeAction[] = [];
    for (const block of before.blocks) {
      if (block.kind !== "branch" || block.thickness > 3) continue;
      const x = block.x + block.direction.x;
      const y = block.y + block.direction.y;
      const occupant = before.blockAt(x, y);
      if (occupant && occupant.kind !== "leaf") continue;
      actions.push({
        name: "extend branch",
        cost: 1,
        changes: [{
          kind: "set",
          block: {
            kind: "branch",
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

const replaceLeafWithBranch: ActionRule<TreeRuleConfig, TreeBlock> = {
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
  propose({ before }) {
    return before.blocks
      .filter((block): block is LeafBlock =>
        block.kind === "leaf" && block.growthStage < before.config.maxLeafGrowthStage,
      )
      .map((leaf): TreeAction => ({
        name: "grow leaf",
        cost: 1,
        changes: [{
          kind: "set",
          block: { ...leaf, growthStage: leaf.growthStage + 1 },
        }],
      }));
  },
};

const placeLeaf: ActionRule<TreeRuleConfig, TreeBlock> = {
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
      changes: [{
        kind: "set",
        block: { kind: "leaf", ...position, growthStage: 1 },
      }],
    }));
  },
};

const externalOccupancy: PlantConstraint<TreeRuleConfig, TreeBlock> = {
  accepts({ before, canOccupy }, action) {
    return action.changes.every((change) =>
      change.kind !== "set" ||
      before.blockAt(change.block.x, change.block.y) !== null ||
      canOccupy(change.block.x, change.block.y),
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
        return neighbor ? !isStructural(neighbor) : canOccupy(x, y);
      });
    });
  },
};

const legalTreeState: PlantConstraint<TreeRuleConfig, TreeBlock> = {
  accepts(_context, _action, after) {
    return stateError(after) === null;
  },
};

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
  ],
  constraints: [externalOccupancy, branchClearance, legalTreeState],
  cloneBlock: cloneTreeBlock,
  energyProduction(state) {
    let production = state.config.baseEnergyProductionPerTick;
    for (const block of state.blocks) {
      if (block.kind === "leaf") production += block.growthStage * 0.25;
    }
    return production;
  },
  growthChance(energy) {
    return Math.min(1, Math.sqrt(energy) / 10);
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

function stateError(state: TreeState): string | null {
  const roots = state.blocks.filter(
    (block) => block.kind === "seed" || (block.kind === "wood" && block.parent === null),
  );
  if (roots.length !== 1) return "a tree must own exactly one root";
  if (roots[0]?.kind === "seed" && state.blocks.length !== 1) {
    return "a seed must be the tree's only block";
  }

  for (const block of state.blocks) {
    if (!Number.isInteger(block.x) || !Number.isInteger(block.y)) {
      return `${block.kind} position must use integer coordinates`;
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
    if (block.kind === "leaf" && !leafIsSupported(state, block)) {
      return `leaf at (${block.x}, ${block.y}) is unsupported`;
    }
  }

  const spacingError = branchSpacingError(state);
  if (spacingError) return spacingError;
  const weightError = supportedWeightError(state);
  if (weightError) return weightError;

  return null;
}

function structuralError(state: TreeState, block: StructuralBlock): string | null {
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

  if (block.thickness > 2 && !hasInlineStructuralChild(state, block) && !hasDependentLeaf(state, block)) {
    return `${block.kind} thicker than two needs wood or leaf growth attached`;
  }

  return null;
}

function branchSpacingError(state: TreeState): string | null {
  const roots = state.blocks.filter(
    (block): block is BranchBlock => block.kind === "branch" && isBranchRoot(state, block),
  );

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
  for (const block of state.blocks) {
    if (!isStructural(block)) continue;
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
  for (const block of state.blocks) {
    if (!isStructural(block)) continue;
    loads.set(
      block,
      structuralChildren(state, block)
        .reduce(
          (sum, child) => sum + subtreeWeight(child, block.kind === "wood"),
          0,
        ),
    );
  }
  return loads;
}

function structuralChildren(
  state: TreeState,
  parent: StructuralBlock,
): readonly StructuralBlock[] {
  return state.blocks.filter(
    (block): block is StructuralBlock =>
      isStructural(block) &&
      block.parent?.x === parent.x &&
      block.parent.y === parent.y,
  );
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

function sameDirection(a: TreePosition, b: TreePosition): boolean {
  return a.x === b.x && a.y === b.y;
}

function perpendicular(a: TreePosition, b: TreePosition): boolean {
  return a.x * b.x + a.y * b.y === 0;
}

function hasInlineStructuralChild(state: TreeState, block: StructuralBlock): boolean {
  return structuralChildren(state, block).some((child) => {
    if (block.kind === "wood") return child.kind === "wood";
    return child.kind === "branch" &&
      child.depth === block.depth &&
      sameDirection(child.direction, block.direction);
  });
}

function hasDependentLeaf(state: TreeState, block: StructuralBlock): boolean {
  return block.thickness <= 3 && state.blocks.some(
    (candidate) => candidate.kind === "leaf" && leafTouchesWood(candidate, block),
  );
}

function leavesLostByThickening(
  state: TreeState,
  thickened: StructuralBlock,
): readonly LeafBlock[] {
  return leavesLostAfterStructuralChange(
    state,
    (block) => block === thickened ? block.thickness + 1 : block.thickness,
  );
}

function leavesLostAfterStructuralRemoval(
  state: TreeState,
  removed: ReadonlySet<StructuralBlock>,
): readonly LeafBlock[] {
  return leavesLostAfterStructuralChange(
    state,
    (block) => removed.has(block) ? null : block.thickness,
  );
}

function leavesLostAfterStructuralChange(
  state: TreeState,
  resultingThickness: (block: StructuralBlock) => number | null,
): readonly LeafBlock[] {
  const removed = new Set<LeafBlock>();
  let changed = true;

  while (changed) {
    changed = false;
    for (const block of state.blocks) {
      if (block.kind !== "leaf" || removed.has(block)) continue;
      const supported = state.blocks.some((neighbor) => {
        if (isStructural(neighbor)) {
          const thickness = resultingThickness(neighbor);
          return thickness !== null &&
            thickness <= 3 &&
            leafTouchesWood(block, neighbor);
        }
        return neighbor.kind === "leaf" &&
          !removed.has(neighbor) &&
          neighbor !== block &&
          areOrthogonalNeighbors(block, neighbor) &&
          neighbor.growthStage >=
            block.growthStage + state.config.leafSupportStageDifference;
      });
      if (!supported) {
        removed.add(block);
        changed = true;
      }
    }
  }

  return [...removed];
}

function leafIsSupported(state: TreeState, leaf: LeafBlock): boolean {
  return state.blocks.some((neighbor) => {
    if (isStructural(neighbor)) {
      return neighbor.thickness <= 3 && leafTouchesWood(leaf, neighbor);
    }
    return neighbor.kind === "leaf" &&
      neighbor !== leaf &&
      areOrthogonalNeighbors(leaf, neighbor) &&
      neighbor.growthStage >= leaf.growthStage + state.config.leafSupportStageDifference;
  });
}

function leafTouchesWood(leaf: TreePosition, wood: TreePosition): boolean {
  const dx = leaf.x - wood.x;
  const dy = leaf.y - wood.y;
  return (Math.abs(dx) === 1 && dy === 0) || (dx === 0 && dy === -1);
}

function areOrthogonalNeighbors(a: TreePosition, b: TreePosition): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

function isStructural(block: TreeBlock): block is StructuralBlock {
  return block.kind === "wood" || block.kind === "branch";
}

function cloneStructural(block: StructuralBlock): StructuralBlock {
  return block.kind === "branch"
    ? { ...block, parent: { ...block.parent }, direction: { ...block.direction } }
    : { ...block, parent: block.parent ? { ...block.parent } : null };
}

function cloneTreeBlock(block: TreeBlock): TreeBlock {
  return isStructural(block) ? cloneStructural(block) : { ...block };
}
