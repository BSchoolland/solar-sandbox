import { GrowthEngine } from "./growth";
import { leafEnergyPerSecond, rootEnergyPerSecond, TREE_DEFINITION } from "./treeRules";

export interface TreePosition {
  x: number;
  y: number;
}

export interface SeedBlock extends TreePosition {
  kind: "seed";
}

export interface WoodBlock extends TreePosition {
  kind: "wood";
  thickness: number;
  parent: TreePosition | null;
}

export interface BranchBlock extends TreePosition {
  kind: "branch";
  thickness: number;
  parent: TreePosition;
  direction: TreePosition;
  depth: number;
}

export interface LeafBlock extends TreePosition {
  kind: "leaf";
  growthStage: number;
}

export interface RootBlock extends TreePosition {
  kind: "root";
  thickness: number;
  parent: TreePosition;
  direction: TreePosition;
  depth: number;
}

export type TreeBlock = SeedBlock | WoodBlock | BranchBlock | LeafBlock | RootBlock;
export type StructuralBlock = WoodBlock | BranchBlock;

export interface TreeGrowthConfig {
  maxLeafGrowthStage: number;
  maxWoodGrowthStage: number;
  maxBranchGrowthStage: number;
  maxBranchDepth: number;
  minimumBranchSeparation: number;
  minimumCanopyHeight: number;
  woodStrength: number;
  branchStrength: number;
  weightlessBranches: number;
  leafSupportStageDifference: number;
  maxRootGrowthStage: number;
  maxRootDepth: number;
  minimumRootBranchDepth: number;
  rootStrength: number;
  rootEnergyPerThickness: number;
  // 1 always takes a best-gain action, 0 always rolls the rule weights.
  strategicBias: number;
  // 1 strongly prefers actions that reduce crown torque, 0 ignores it.
  crownBalance: number;
}

export const TREE_GROWTH_KEYS = [
  "maxLeafGrowthStage",
  "maxWoodGrowthStage",
  "maxBranchGrowthStage",
  "maxBranchDepth",
  "minimumBranchSeparation",
  "minimumCanopyHeight",
  "woodStrength",
  "branchStrength",
  "weightlessBranches",
  "leafSupportStageDifference",
  "maxRootGrowthStage",
  "maxRootDepth",
  "minimumRootBranchDepth",
  "rootStrength",
  "rootEnergyPerThickness",
  "strategicBias",
  "crownBalance",
] as const satisfies readonly (keyof TreeGrowthConfig)[];

export const TREE_HABIT_KEYS = [
  "germinate",
  "extendTrunk",
  "extendBranch",
  "replaceLeafWithBranch",
  "dropBranch",
  "shedLeavesAndThicken",
  "thickenWood",
  "growLeaf",
  "placeLeaf",
  "growTaproot",
  "extendRoot",
  "branchRoot",
  "thickenRoot",
] as const;

export type TreeHabitKey = typeof TREE_HABIT_KEYS[number];
export type TreeHabitConfig = Readonly<Record<TreeHabitKey, number>>;

export const DEFAULT_TREE_HABITS: TreeHabitConfig = Object.freeze(
  Object.fromEntries(TREE_HABIT_KEYS.map((key) => [key, 1])) as Record<TreeHabitKey, number>,
);

export interface TreeRuleConfig extends TreeGrowthConfig {
  baseEnergyProductionPerSecond: number;
  habits: TreeHabitConfig;
}

export interface TreeOptions {
  desiredSize: number;
  energyProductionPerSecond: number;
  energy: number;
  age?: number;
  growth: TreeGrowthConfig;
  habits?: TreeHabitConfig;
  blocks: readonly TreeBlock[];
}

export class Tree extends GrowthEngine<TreeRuleConfig, TreeBlock> {
  readonly desiredSize: number;
  readonly baseEnergyProductionPerSecond: number;
  readonly growth: Readonly<TreeGrowthConfig>;

  constructor(options: TreeOptions) {
    requirePositiveInteger("desiredSize", options.desiredSize);
    requireNonNegative("energyProductionPerSecond", options.energyProductionPerSecond);
    requireNonNegative("energy", options.energy);
    requireNonNegativeInteger("age", options.age ?? 0);
    requirePositiveInteger("maxLeafGrowthStage", options.growth.maxLeafGrowthStage);
    requirePositiveInteger("maxWoodGrowthStage", options.growth.maxWoodGrowthStage);
    requirePositiveInteger("maxBranchGrowthStage", options.growth.maxBranchGrowthStage);
    requireNonNegativeInteger("maxBranchDepth", options.growth.maxBranchDepth);
    requireNonNegativeInteger(
      "minimumBranchSeparation",
      options.growth.minimumBranchSeparation,
    );
    requireNonNegativeInteger("minimumCanopyHeight", options.growth.minimumCanopyHeight);
    requirePositive("woodStrength", options.growth.woodStrength);
    requirePositive("branchStrength", options.growth.branchStrength);
    if (options.growth.branchStrength >= options.growth.woodStrength) {
      throw new Error("branchStrength must be lower than woodStrength");
    }
    requireNonNegativeInteger("weightlessBranches", options.growth.weightlessBranches);
    requireNonNegativeInteger(
      "leafSupportStageDifference",
      options.growth.leafSupportStageDifference,
    );
    requirePositiveInteger("maxRootGrowthStage", options.growth.maxRootGrowthStage);
    requirePositiveInteger("maxRootDepth", options.growth.maxRootDepth);
    requireNonNegativeInteger(
      "minimumRootBranchDepth",
      options.growth.minimumRootBranchDepth,
    );
    requirePositive("rootStrength", options.growth.rootStrength);
    requirePositive("rootEnergyPerThickness", options.growth.rootEnergyPerThickness);
    requireFraction("strategicBias", options.growth.strategicBias);
    requireFraction("crownBalance", options.growth.crownBalance);
    const habits = options.habits ?? DEFAULT_TREE_HABITS;
    for (const key of TREE_HABIT_KEYS) requireNonNegative(`habits.${key}`, habits[key]);

    const growth = Object.freeze({ ...options.growth });
    const rules = Object.freeze({
      ...growth,
      baseEnergyProductionPerSecond: options.energyProductionPerSecond,
      habits: Object.freeze({ ...habits }),
    });
    super(TREE_DEFINITION, rules, options.energy, options.age ?? 0, options.blocks);

    this.desiredSize = options.desiredSize;
    this.baseEnergyProductionPerSecond = options.energyProductionPerSecond;
    this.growth = growth;
  }

  static plant(
    x: number,
    y: number,
    startingEnergy: number,
    growth: TreeGrowthConfig,
  ): Tree {
    return new Tree({
      desiredSize: 1,
      energyProductionPerSecond: 0,
      energy: startingEnergy,
      growth,
      blocks: [{ kind: "seed", x, y }],
    });
  }

  get growthChance(): number {
    return TREE_DEFINITION.growthChance(this.energy);
  }

  get leafEnergyPerSecond(): number {
    return leafEnergyPerSecond(this.blocks);
  }

  get rootEnergyPerSecond(): number {
    return rootEnergyPerSecond(this.blocks, this.growth.rootEnergyPerThickness);
  }
}

function requireInteger(name: string, value: number): void {
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer`);
}

function requirePositiveInteger(name: string, value: number): void {
  requireInteger(name, value);
  if (value <= 0) throw new Error(`${name} must be positive`);
}

function requireNonNegativeInteger(name: string, value: number): void {
  requireInteger(name, value);
  if (value < 0) throw new Error(`${name} cannot be negative`);
}

function requirePositive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a finite positive number`);
  }
}

function requireFraction(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${name} must be between zero and one`);
  }
}

function requireNonNegative(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a finite non-negative number`);
  }
}
