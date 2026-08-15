import {
  TREE_COLOR_KEYS,
  TREE_GROWTH_KEYS,
  TREE_HABIT_KEYS,
  type TreeColorKey,
  type TreeGrowthConfig,
  type TreeHabitKey,
} from "@game/shared/trees";

export type FieldKind = "number" | "integer" | "text" | "color" | "bias";

export interface FieldDescriptor {
  group: string;
  path: readonly string[];
  label: string;
  kind: FieldKind;
  help: string;
  step?: number;
  min?: number;
  max?: number;
}

const number = (
  group: string,
  path: readonly string[],
  label: string,
  help: string,
  options: Partial<Pick<FieldDescriptor, "kind" | "step" | "min" | "max">> = {},
): FieldDescriptor => ({ group, path, label, help, kind: "number", step: 0.1, ...options });

export const TREE_FIELDS: readonly FieldDescriptor[] = [
  number("Identity & placement", ["id"], "Stable ID", "Saved trees refer to this number. Change it deliberately.", { kind: "integer", min: 0, step: 1 }),
  { group: "Identity & placement", path: ["key"], label: "Registry key", kind: "text", help: "Lowercase durable name used by tools and data." },
  { group: "Identity & placement", path: ["name"], label: "Display name", kind: "text", help: "The human-facing species name." },
  number("Identity & placement", ["worldgenWeight"], "Worldgen presence", "Relative chance at each forest anchor. Zero keeps it out of new planets.", { min: 0 }),
  number("Pacing & energy", ["attemptIntervalSeconds"], "Growth attempt interval", "World seconds between growth decisions.", { min: 0.01 }),
  number("Pacing & energy", ["startingEnergy"], "Seed energy", "Stored energy available to the seedling.", { min: 0 }),
  number("Pacing & energy", ["maxStoredEnergy"], "Energy reserve cap", "Maximum energy retained between attempts.", { min: 0 }),
  number("Trunk & branches", ["growth", "maxWoodGrowthStage"], "Max trunk thickness", "Largest thickness a trunk segment may reach.", { kind: "integer", min: 1, step: 1 }),
  number("Trunk & branches", ["growth", "maxBranchGrowthStage"], "Max branch thickness", "Largest thickness a branch segment may reach.", { kind: "integer", min: 1, step: 1 }),
  number("Trunk & branches", ["growth", "maxBranchDepth"], "Branch generations", "How many branch forks may nest.", { kind: "integer", min: 0, step: 1 }),
  number("Trunk & branches", ["growth", "minimumBranchSeparation"], "Branch spacing", "Minimum trunk distance between branch origins.", { kind: "integer", min: 0, step: 1 }),
  number("Trunk & branches", ["growth", "minimumCanopyHeight"], "Bare trunk height", "Trunk height before foliage-bearing branches begin.", { kind: "integer", min: 0, step: 1 }),
  number("Load bearing", ["growth", "woodStrength"], "Trunk load per thickness", "Structural load one trunk thickness supports.", { min: 0.01 }),
  number("Load bearing", ["growth", "branchStrength"], "Branch load per thickness", "Must remain lower than trunk strength.", { min: 0.01 }),
  number("Load bearing", ["growth", "weightlessBranches"], "Weightless twig threshold", "Thin terminal branches ignored by structural load.", { kind: "integer", min: 0, step: 1 }),
  number("Foliage", ["growth", "maxLeafGrowthStage"], "Leaf maturity stages", "Number of stages before a leaf is mature.", { kind: "integer", min: 1, step: 1 }),
  number("Foliage", ["growth", "leafSupportStageDifference"], "Leaf support gap", "Required thickness advantage beneath foliage.", { kind: "integer", min: 0, step: 1 }),
  number("Roots", ["growth", "maxRootGrowthStage"], "Max root thickness", "Largest thickness a root segment may reach.", { kind: "integer", min: 1, step: 1 }),
  number("Roots", ["growth", "maxRootDepth"], "Root generations", "How many root forks may nest.", { kind: "integer", min: 1, step: 1 }),
  number("Roots", ["growth", "minimumRootBranchDepth"], "Minimum fork depth", "Depth before a root may branch.", { kind: "integer", min: 0, step: 1 }),
  number("Roots", ["growth", "rootStrength"], "Root load per thickness", "Structural load one root thickness supports.", { min: 0.01 }),
  number("Pacing & energy", ["growth", "rootEnergyPerThickness"], "Water per root thickness", "Energy production supplied by roots.", { min: 0.01 }),
  number("Temperament", ["growth", "strategicBias"], "Opportunist ↔ planner", "Zero rolls habit weights; one always picks the best gain.", { kind: "bias", min: 0, max: 1, step: 0.01 }),
  number("Temperament", ["growth", "crownBalance"], "Windswept ↔ balanced", "Prefers growth that counterweights the crown's existing horizontal mass.", { kind: "bias", min: 0, max: 1, step: 0.01 }),
  ...habitFields(),
  ...colorFields(),
];

function habitFields(): FieldDescriptor[] {
  const labels: Record<TreeHabitKey, string> = {
    germinate: "Germination", extendTrunk: "Reach upward", extendBranch: "Extend limbs",
    replaceLeafWithBranch: "Turn leaves into limbs", dropBranch: "Drop weak limbs",
    shedLeavesAndThicken: "Shed & reinforce", thickenWood: "Thicken trunk",
    growLeaf: "Mature leaves", placeLeaf: "Set new leaves", growTaproot: "Drive taproot",
    extendRoot: "Extend roots", branchRoot: "Fork roots", thickenRoot: "Thicken roots",
  };
  return TREE_HABIT_KEYS.map((key) => number(
    "Growth habits", ["habits", key], labels[key],
    "Relative likelihood when this growth action is available.", { min: 0 },
  ));
}

function colorFields(): FieldDescriptor[] {
  const labels: Record<TreeColorKey, string> = {
    bark: "Bark", barkGrain: "Bark grain", foliage: "Young foliage",
    foliageTip: "Foliage highlight", canopy: "Canopy", canopyRim: "Canopy rim",
    moss: "Moss", mossShadow: "Moss shadow", root: "Root", rootShadow: "Root shadow",
    mineral: "Mineral fleck",
  };
  return TREE_COLOR_KEYS.map((key) => ({
    group: "Species colors", path: ["colors", key], label: labels[key], kind: "color",
    help: "Semantic color mapped onto procedural tree ink.",
  }));
}

export const EDITABLE_TREE_PATHS = [
  "id", "key", "name", "worldgenWeight", "attemptIntervalSeconds", "startingEnergy",
  "maxStoredEnergy",
  ...TREE_GROWTH_KEYS.map((key: keyof TreeGrowthConfig) => `growth.${key}`),
  ...TREE_HABIT_KEYS.map((key: TreeHabitKey) => `habits.${key}`),
  ...TREE_COLOR_KEYS.map((key: TreeColorKey) => `colors.${key}`),
].sort();
