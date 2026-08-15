import { describe, expect, test } from "bun:test";
import {
  descriptorKey,
  enumerateDescriptors,
  familyOf,
  openSidesOf,
  renderDescriptor,
  type SpeciesBounds,
} from "../../spikes/trees/treeArt";
import {
  inkGrid,
  openEdgeErrors,
  SOLAR32,
  styleErrors,
  type Family,
} from "../../spikes/trees/treeStyle";

// Ben's style as a test suite. The rules in treeStyle.ts were read off the
// sprites he redrew by hand; here they are asserted against every sprite the
// generator can produce for a species, so "all possible trees look like his
// work" is checked rather than hoped for.
//
// When one fails: `bun run tree-sprites --failing` drops the offenders into
// the studio practice workspace. Ben edits them there, and whatever he changes
// becomes a rule.

// deliberately wider than the lab's defaults, so the sweep covers configs a
// species could be tuned to
const BOUNDS: SpeciesBounds = {
  maxWoodGrowthStage: 10,
  maxBranchGrowthStage: 4,
  maxRootGrowthStage: 6,
  maxLeafGrowthStage: 5,
};

const DESCRIPTORS = enumerateDescriptors(BOUNDS);

describe("every sprite a species can grow follows Ben's style", () => {
  test("the sweep is the whole reachable space, not a sample", () => {
    expect(DESCRIPTORS.length).toBeGreaterThan(3000);
    expect(new Set(DESCRIPTORS.map(descriptorKey)).size).toBe(DESCRIPTORS.length);
  });

  test("no sprite breaks a style rule", () => {
    const failures: string[] = [];
    for (const descriptor of DESCRIPTORS) {
      const grid = inkGrid(renderDescriptor(descriptor));
      const errors = styleErrors(familyOf(descriptor) as Family, grid);
      const open = openSidesOf(descriptor);
      if (open) errors.push(...openEdgeErrors(grid, open));
      for (const error of errors) {
        failures.push(`${descriptorKey(descriptor)} — ${error.rule}: ${error.detail}`);
      }
    }
    // a handful of examples in the message; the count is the real assertion
    expect(failures.slice(0, 8)).toEqual([]);
    expect(failures.length).toBe(0);
  });

  test("every sprite has pixels", () => {
    const empty = DESCRIPTORS.filter((d) =>
      renderDescriptor(d).every((ink) => ink === ".")
    );
    expect(empty.map(descriptorKey)).toEqual([]);
  });
});

describe("the palette is the one on disk", () => {
  test("solar-32 matches tools/studio/palettes/solar-32.hex", async () => {
    const text = await Bun.file(`${import.meta.dir}/../studio/palettes/solar-32.hex`).text();
    const onDisk = text.split("\n").map((line) => line.trim().toLowerCase())
      .filter((line) => /^[0-9a-f]{6}$/.test(line));
    expect([...SOLAR32].sort()).toEqual(onDisk.sort());
  });
});

describe("Ben's own sprites are the specification", () => {
  // If one of these fails, the rule is wrong, not the art.
  const ANCHORS: [string, Family][] = [
    ["tree.seed", "seed"],
    ["tree.trunk.thick", "trunk"],
    ["tree.trunk.flare", "trunk"],
    ["tree.branch.mid", "branch"],
    ["tree.root.mid", "root"],
    ["tree.root.tip", "root"],
    ["tree.leaf.core", "leaf"],
    ["tree.leaf.corner", "leaf"],
    ["tree.leaf.young", "leaf"],
  ];

  for (const [name, family] of ANCHORS) {
    test(`${name} passes its own rules`, async () => {
      const { decodePng } = await import("../png");
      const { rgbaGrid } = await import("../../spikes/trees/treeStyle");
      const path = `${import.meta.dir}/../studio/practice/${name}.png`;
      const png = decodePng(new Uint8Array(await Bun.file(path).arrayBuffer()));
      expect(styleErrors(family, rgbaGrid(png.rgba))).toEqual([]);
    });
  }
});
