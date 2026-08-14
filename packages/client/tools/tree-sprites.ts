// Export generated tree sprites into the studio practice workspace, so art
// that breaks the style can be looked at, corrected by hand, and folded back
// into the rules in spikes/trees/treeStyle.ts.
//
//   bun run tree-sprites --failing        every sprite that breaks a rule
//   bun run tree-sprites --family leaf    a spread across one family
//   bun run tree-sprites --composite      six complete deterministic trees
//   bun run tree-sprites --clear          remove previously exported sprites
//
// Exports are named `gen.*` and live only in practice/ — nothing here can
// reach the game's atlas.
import { readdir, unlink } from "node:fs/promises";
import {
  descriptorKey,
  enumerateDescriptors,
  familyOf,
  INK,
  openSidesOf,
  renderDescriptor,
  TEXELS,
  type Ink,
  type SpeciesBounds,
  type SpriteDescriptor,
} from "../spikes/trees/treeArt";
import { composeTree } from "../spikes/trees/treeComposite";
import { Tree, type TreeGrowthConfig } from "../spikes/trees/tree";
import {
  compositeErrors,
  inkGrid,
  openEdgeErrors,
  styleErrors,
  type Family,
  type StyleError,
} from "../spikes/trees/treeStyle";
import { encodePng } from "./png";

const PRACTICE = `${import.meta.dir}/studio/practice`;

const BOUNDS: SpeciesBounds = {
  maxWoodGrowthStage: 10,
  maxBranchGrowthStage: 4,
  maxRootGrowthStage: 6,
  maxLeafGrowthStage: 5,
};

const TREE_CONFIG: TreeGrowthConfig = {
  maxLeafGrowthStage: 5,
  maxWoodGrowthStage: BOUNDS.maxWoodGrowthStage,
  maxBranchGrowthStage: BOUNDS.maxBranchGrowthStage,
  maxBranchDepth: 2,
  minimumBranchSeparation: 3,
  minimumCanopyHeight: 1,
  woodStrength: 4,
  branchStrength: 2,
  weightlessBranches: 1,
  leafSupportStageDifference: 3,
  maxRootGrowthStage: BOUNDS.maxRootGrowthStage,
  maxRootDepth: 2,
  minimumRootBranchDepth: 2,
  rootStrength: 5,
  rootEnergyPerThickness: 1,
  strategicBias: 0.6,
  crownBalance: 0,
};

const randomSource = (seed: number): (() => number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};
const rgbaOf = (cells: readonly Ink[], width = TEXELS, height = TEXELS): Uint8Array => {
  if (cells.length !== width * height) {
    throw new Error(`${cells.length} cells do not fill a ${width}×${height} image`);
  }
  const rgba = new Uint8Array(width * height * 4);
  cells.forEach((ink, i) => {
    if (ink === ".") return;
    const hex = INK[ink];
    rgba.set([
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16),
      255,
    ], i * 4);
  });
  return rgba;
};

function faults(descriptor: SpriteDescriptor): StyleError[] {
  const grid = inkGrid(renderDescriptor(descriptor));
  const errors = styleErrors(familyOf(descriptor) as Family, grid);
  const open = openSidesOf(descriptor);
  if (open) errors.push(...openEdgeErrors(grid, open));
  return errors;
}

// studio sprite names allow [\w.-] only
const fileName = (descriptor: SpriteDescriptor): string =>
  `gen.${descriptorKey(descriptor).replace(/:/g, "-")}`;

async function clearExports(): Promise<number> {
  const entries = await readdir(PRACTICE, { withFileTypes: true }).catch(() => []);
  const stale = entries
    .filter((e) => e.isFile() && e.name.startsWith("gen.") && e.name.endsWith(".png"))
    .map((e) => e.name);
  for (const name of stale) await unlink(`${PRACTICE}/${name}`);
  return stale.length;
}

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const at = args.indexOf(`--${name}`);
  if (at === -1) return null;
  return args[at + 1] ?? "";
};

if (args.includes("--clear")) {
  console.log(`cleared ${await clearExports()} exported sprites`);
  process.exit(0);
}

if (args.includes("--composite")) {
  await clearExports();
  let failures = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const tree = Tree.plant(30, 33, 100, TREE_CONFIG);
    const random = randomSource(seed);
    for (let turn = 0; turn < 4000; turn++) {
      tree.takeTurn((x, y, material) => {
        if (x < 0 || x >= 60 || y < 0 || y >= 44) return false;
        const solid = y >= 34;
        return material === "soil" ? solid : !solid;
      }, random);
    }

    const composite = composeTree(tree.blocks);
    const errors = compositeErrors(composite.cells, composite.width, composite.height);
    failures += errors.length;
    const name = `gen.tree.seed-${seed}`;
    const rgba = rgbaOf(composite.cells, composite.width, composite.height);
    await Bun.write(
      `${PRACTICE}/${name}.png`,
      encodePng(composite.width, composite.height, rgba),
    );
    const note = errors.length ? `  ${errors.map((error) => error.rule).join(", ")}` : "";
    console.log(`  ${name}${note}`);
  }
  if (failures > 0) throw new Error(`${failures} whole-tree style failures`);
  console.log("\nwrote 6 complete trees to tools/studio/practice/");
  process.exit(0);
}

const descriptors = enumerateDescriptors(BOUNDS);
const limit = Number(flag("limit") ?? "24") || 24;
let chosen: SpriteDescriptor[];

if (args.includes("--failing")) {
  const broken = descriptors.filter((d) => faults(d).length > 0);
  console.log(`${broken.length} of ${descriptors.length} sprites break a rule`);

  const byRule = new Map<string, number>();
  for (const descriptor of broken) {
    for (const error of faults(descriptor)) {
      byRule.set(error.rule, (byRule.get(error.rule) ?? 0) + 1);
    }
  }
  for (const [rule, count] of [...byRule].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${rule}: ${count}`);
  }
  chosen = broken.slice(0, limit);
} else {
  const family = flag("family");
  const pool = family ? descriptors.filter((d) => familyOf(d) === family) : descriptors;
  if (pool.length === 0) throw new Error(`no sprites in family "${family}"`);
  // an even spread, so a sample is not just the first N of one thickness
  const step = Math.max(1, Math.floor(pool.length / limit));
  chosen = [];
  for (let i = 0; i < pool.length && chosen.length < limit; i += step) chosen.push(pool[i]!);
}

await clearExports();
for (const descriptor of chosen) {
  const rgba = rgbaOf(renderDescriptor(descriptor));
  await Bun.write(`${PRACTICE}/${fileName(descriptor)}.png`, encodePng(TEXELS, TEXELS, rgba));
  const errors = faults(descriptor);
  const note = errors.length ? `  ${errors.map((e) => e.rule).join(", ")}` : "";
  console.log(`  ${fileName(descriptor)}${note}`);
}
console.log(`\nwrote ${chosen.length} sprites to tools/studio/practice/`);
