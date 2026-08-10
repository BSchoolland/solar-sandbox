import { GrowthEngine, type RandomSource } from "./growth";
import { TREE_DEFINITION } from "./treeRules";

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

export type TreeBlock = SeedBlock | WoodBlock | BranchBlock | LeafBlock;
export type StructuralBlock = WoodBlock | BranchBlock;

export interface TreeGrowthConfig {
  maxLeafGrowthStage: number;
  maxWoodGrowthStage: number;
  maxBranchGrowthStage: number;
  maxBranchDepth: number;
  minimumBranchSeparation: number;
  woodStrength: number;
  branchStrength: number;
  weightlessBranches: number;
  leafSupportStageDifference: number;
}

export interface TreeRuleConfig extends TreeGrowthConfig {
  baseEnergyProductionPerTick: number;
}

export interface TreeOptions {
  desiredSize: number;
  energyProductionPerTick: number;
  energy: number;
  age?: number;
  growth: TreeGrowthConfig;
  blocks: readonly TreeBlock[];
}

export class Tree extends GrowthEngine<TreeRuleConfig, TreeBlock> {
  readonly desiredSize: number;
  readonly baseEnergyProductionPerTick: number;
  readonly growth: Readonly<TreeGrowthConfig>;

  constructor(options: TreeOptions) {
    requirePositiveInteger("desiredSize", options.desiredSize);
    requireNonNegative("energyProductionPerTick", options.energyProductionPerTick);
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

    const growth = Object.freeze({ ...options.growth });
    const rules = Object.freeze({
      ...growth,
      baseEnergyProductionPerTick: options.energyProductionPerTick,
    });
    super(TREE_DEFINITION, rules, options.energy, options.age ?? 0, options.blocks);

    this.desiredSize = options.desiredSize;
    this.baseEnergyProductionPerTick = options.energyProductionPerTick;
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
      energyProductionPerTick: 0,
      energy: startingEnergy,
      growth,
      blocks: [{ kind: "seed", x, y }],
    });
  }

  get growthChance(): number {
    return TREE_DEFINITION.growthChance(this.energy);
  }

  override takeTurn(
    canOccupy: (x: number, y: number) => boolean,
    random: RandomSource = Math.random,
  ): number {
    return super.takeTurn(canOccupy, random);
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

function requireNonNegative(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a finite non-negative number`);
  }
}
