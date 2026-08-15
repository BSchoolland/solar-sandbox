// Tree art in Ben's hand-drawn idiom, generalized from the anchor sprites he
// redrew in tools/studio/practice. Pure ink-grid authoring — no DOM — so the
// same code paints the lab, bakes PNGs headlessly, and passes the linter.
//
// The idiom, read off his anchors: no outlines, solid material fields, 1px
// grain streaks along the growth axis, moss clinging to one flank, foliage as
// diagonal sprays tipped with the lightest green, and roots as a dark shaft
// with detached rootlets and mineral flecks.

import type { BranchBlock, RootBlock, TreeBlock, TreeColors } from "@game/shared/trees";

export const TEXELS = 16;

export type Ink = "." | "w" | "g" | "p" | "t" | "m" | "M" | "o" | "O" | "r" | "s" | "n";

// solar-32 only. Names are roles; two roles may share an ink.
export const INK: Record<Exclude<Ink, ".">, string> = {
  w: "#75492f", // bark, twig
  g: "#a86d3e", // bark grain
  p: "#337a3a", // foliage spray
  t: "#5aa845", // foliage tip
  m: "#1f4a2c", // canopy field
  M: "#16301f", // canopy rim, deep shade
  // Moss shares the canopy greens but is a different role: it grows on bark
  // and may face the sky, which canopy field never does.
  o: "#1f4a2c",
  O: "#16301f",
  r: "#4a2f33", // root
  s: "#2a1d2e", // root shadow
  n: "#33334a", // mineral fleck
};

export function treeInk(colors: TreeColors): Record<Exclude<Ink, ".">, string> {
  return {
    w: colors.bark,
    g: colors.barkGrain,
    p: colors.foliage,
    t: colors.foliageTip,
    m: colors.canopy,
    M: colors.canopyRim,
    o: colors.moss,
    O: colors.mossShadow,
    r: colors.root,
    s: colors.rootShadow,
    n: colors.mineral,
  };
}

export type BranchAxis = "horizontal" | "vertical";

export const LEAF_NEIGHBOR = { up: 1, right: 2, down: 4, left: 8 } as const;

export type SpriteDescriptor =
  | { kind: "seed" }
  | {
    kind: "wood";
    width: number;
    parentWidth: number;
    cap: boolean;
    spill: number;
    variant: number;
  }
  | {
    kind: "branch";
    axis: BranchAxis;
    width: number;
    front: -1 | 1;
    tip: boolean;
    spill: number;
    variant: number;
  }
  | {
    kind: "root";
    axis: BranchAxis;
    width: number;
    parentWidth: number;
    front: -1 | 1;
    tip: boolean;
    variant: number;
  }
  | {
    kind: "leaf";
    stage: number;
    canopy: number;
    wood: number;
    variant: number;
  };

export function descriptorKey(descriptor: SpriteDescriptor): string {
  return Object.values(descriptor).join(":");
}

export const VARIANTS = 4;

export interface SpeciesBounds {
  maxWoodGrowthStage: number;
  maxBranchGrowthStage: number;
  maxRootGrowthStage: number;
  maxLeafGrowthStage: number;
}

// Every sprite a species' config can reach. Too many to bake into an atlas —
// which is why they are generated — but enumerable, so the style rules can be
// asserted over all of them rather than over a sample.
export function enumerateDescriptors(bounds: SpeciesBounds): SpriteDescriptor[] {
  const all: SpriteDescriptor[] = [{ kind: "seed" }];
  const axes: BranchAxis[] = ["horizontal", "vertical"];
  const fronts: (-1 | 1)[] = [-1, 1];

  for (let variant = 0; variant < VARIANTS; variant++) {
    for (let thickness = 1; thickness <= bounds.maxWoodGrowthStage; thickness++) {
      const width = woodWidthPx(thickness);
      // a taper step of at most two, plus the untapered case
      for (const step of [0, 1, 2]) {
        const parentWidth = woodWidthPx(Math.min(bounds.maxWoodGrowthStage, thickness + step));
        for (const cap of [false, true]) {
          for (let spill = 0; spill < 4; spill++) {
            all.push({
              kind: "wood",
              width,
              parentWidth,
              cap,
              spill: maskOf(spill, LEAF_NEIGHBOR.left, LEAF_NEIGHBOR.right),
              variant,
            });
          }
        }
      }
    }

    for (let thickness = 1; thickness <= bounds.maxBranchGrowthStage; thickness++) {
      const width = branchWidthPx(thickness);
      for (const axis of axes) {
        const [a, b] = axis === "horizontal"
          ? [LEAF_NEIGHBOR.up, LEAF_NEIGHBOR.down]
          : [LEAF_NEIGHBOR.left, LEAF_NEIGHBOR.right];
        for (const front of fronts) {
          for (const tip of [false, true]) {
            for (let spill = 0; spill < 4; spill++) {
              all.push({
                kind: "branch",
                axis,
                width,
                front,
                tip,
                spill: maskOf(spill, a, b),
                variant,
              });
            }
          }
        }
      }
    }

    for (let thickness = 1; thickness <= bounds.maxRootGrowthStage; thickness++) {
      const width = branchWidthPx(thickness);
      for (const step of [0, 1, 2]) {
        const parentWidth = branchWidthPx(Math.min(bounds.maxRootGrowthStage, thickness + step));
        for (const axis of axes) {
          for (const front of fronts) {
            for (const tip of [false, true]) {
              all.push({ kind: "root", axis, width, parentWidth, front, tip, variant });
            }
          }
        }
      }
    }

    // each side of a leaf is canopy, wood, or open — three states, four sides
    for (let stage = 1; stage <= bounds.maxLeafGrowthStage; stage++) {
      for (let code = 0; code < 81; code++) {
        let canopy = 0;
        let wood = 0;
        let rest = code;
        for (const bit of [
          LEAF_NEIGHBOR.up,
          LEAF_NEIGHBOR.right,
          LEAF_NEIGHBOR.down,
          LEAF_NEIGHBOR.left,
        ]) {
          const state = rest % 3;
          rest = (rest / 3) | 0;
          if (state === 1) canopy |= bit;
          else if (state === 2) wood |= bit;
        }
        // A leaf with nothing on any side cannot grow: leafIsSupported wants a
        // structural neighbour or a larger leaf, so it is never rendered.
        if (canopy === 0 && wood === 0) continue;
        all.push({ kind: "leaf", stage, canopy, wood, variant });
      }
    }
  }

  // widths clamp and tapers collide near the maximum, so the same sprite is
  // reachable by more than one route
  const unique = new Map<string, SpriteDescriptor>();
  for (const descriptor of all) unique.set(descriptorKey(descriptor), descriptor);
  return [...unique.values()];
}

const maskOf = (bits: number, low: number, high: number): number =>
  ((bits & 1) === 0 ? 0 : low) | ((bits & 2) === 0 ? 0 : high);

export const familyOf = (descriptor: SpriteDescriptor): string =>
  descriptor.kind === "wood" ? "trunk" : descriptor.kind;

export function openSidesOf(descriptor: SpriteDescriptor) {
  if (descriptor.kind !== "leaf") return null;
  const canopy = sidesOf(descriptor.canopy);
  const wood = sidesOf(descriptor.wood);
  return {
    up: !canopy.up && !wood.up,
    right: !canopy.right && !wood.right,
    down: !canopy.down && !wood.down,
    left: !canopy.left && !wood.left,
  };
}

// A limb's sprite spans its whole tile along the growth axis, but the bark it
// grows out of is narrower than that parent's tile — this is the gap inside
// the parent that has to be filled so limbs visibly attach. Texel coordinates
// in the parent's tile, or null when the bark already meets.
export function jointRect(
  block: BranchBlock | RootBlock,
  parent: TreeBlock,
): { x0: number; y0: number; x1: number; y1: number } | null {
  if (parent.kind !== "wood" && parent.kind !== "branch" && parent.kind !== "root") {
    throw new Error(`${block.kind} parent must be structural`);
  }
  const cross = branchWidthPx(block.thickness);
  const c0 = (TEXELS - cross) >> 1;

  if (block.direction.x !== 0) {
    if (parent.kind !== "wood" && parent.direction.x !== 0) return null; // inline
    const barkWidth = parent.kind === "wood"
      ? woodWidthPx(parent.thickness)
      : branchWidthPx(parent.thickness);
    const b0 = (TEXELS - barkWidth) >> 1;
    return {
      x0: block.direction.x === 1 ? b0 + barkWidth : 0,
      x1: block.direction.x === 1 ? TEXELS : b0,
      y0: c0,
      y1: c0 + cross,
    };
  }

  if (parent.kind === "wood") return null; // the trunk spans its tile already
  if (parent.direction.y !== 0) return null; // inline
  const barkWidth = branchWidthPx(parent.thickness);
  const b0 = (TEXELS - barkWidth) >> 1;
  return {
    x0: c0,
    x1: c0 + cross,
    y0: block.direction.y === 1 ? b0 + barkWidth : 0,
    y1: block.direction.y === 1 ? TEXELS : b0,
  };
}

// Thickness → bark width in texels. Exported so the renderer can fill the
// junction gap between a limb and the bark it grows out of.
export function woodWidthPx(thickness: number): number {
  return Math.min(15, 3 + thickness);
}

export function branchWidthPx(thickness: number): number {
  return Math.min(11, 2 + thickness);
}

class Sheet {
  readonly cells: Ink[] = new Array(TEXELS * TEXELS).fill(".");

  get(x: number, y: number): Ink {
    if (x < 0 || x >= TEXELS || y < 0 || y >= TEXELS) return ".";
    return this.cells[y * TEXELS + x]!;
  }

  set(x: number, y: number, ink: Ink): void {
    if (x < 0 || x >= TEXELS || y < 0 || y >= TEXELS) return;
    this.cells[y * TEXELS + x] = ink;
  }

  // Paint only where the material already is, so grain and moss can never
  // spill past a silhouette.
  shade(x: number, y: number, ink: Ink, over: readonly Ink[]): void {
    if (over.includes(this.get(x, y))) this.set(x, y, ink);
  }

  fill(x0: number, y0: number, x1: number, y1: number, ink: Ink): void {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) this.set(x, y, ink);
  }

  fillAir(x0: number, y0: number, x1: number, y1: number, ink: Ink): void {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) if (this.get(x, y) === ".") this.set(x, y, ink);
    }
  }
}

export function renderDescriptor(descriptor: SpriteDescriptor): readonly Ink[] {
  switch (descriptor.kind) {
    case "seed":
      return SAPLING;
    case "wood":
      return woodSheet(descriptor);
    case "branch":
      return branchSheet(descriptor);
    case "root":
      return rootSheet(descriptor);
    case "leaf":
      return leafSheet(descriptor);
  }
}

export function describeBlock(
  block: TreeBlock,
  at: (x: number, y: number) => TreeBlock | null,
): SpriteDescriptor {
  const variant = variantAt(block.x, block.y);

  if (block.kind === "seed") return { kind: "seed" };

  if (block.kind === "wood") {
    let parentThickness = block.thickness;
    if (block.parent) {
      const parent = at(block.parent.x, block.parent.y);
      if (parent?.kind !== "wood") throw new Error("trunk parent must be wood");
      parentThickness = parent.thickness;
    }
    const foliageSides = [
      [-1, 0, LEAF_NEIGHBOR.left],
      [1, 0, LEAF_NEIGHBOR.right],
    ] as const;
    const spill = foliageMask(at, block.x, block.y, foliageSides);
    return {
      kind: "wood",
      width: woodWidthPx(block.thickness),
      parentWidth: woodWidthPx(parentThickness),
      cap: at(block.x, block.y - 1)?.kind !== "wood",
      spill,
      variant,
    };
  }

  if (block.kind === "leaf") {
    // A neighbor counts as canopy if it is a leaf, or bark showing this leaf
    // its flank — that side gets foliage spill, so the two merge. Bark met
    // end-on (a trunk cap, a branch tip) is a hug instead: full extent.
    let canopy = 0;
    let wood = 0;
    for (const [dx, dy, bit] of NEIGHBORS) {
      const neighbor = at(block.x + dx, block.y + dy);
      if (neighbor === null || neighbor.kind === "seed") continue;
      const flank = neighbor.kind === "leaf" ||
        (neighbor.kind === "wood" && dy === 0) ||
        (neighbor.kind === "branch" && (neighbor.direction.x !== 0 ? dx === 0 : dy === 0));
      if (flank) canopy |= bit;
      else wood |= bit;
    }
    return {
      kind: "leaf",
      stage: Math.min(block.growthStage, 5),
      canopy,
      wood,
      variant,
    };
  }

  const axis: BranchAxis = block.direction.x !== 0 ? "horizontal" : "vertical";
  const front: -1 | 1 = block.direction.x + block.direction.y === 1 ? 1 : -1;
  const ahead = at(block.x + block.direction.x, block.y + block.direction.y);

  if (block.kind === "root") {
    const parent = at(block.parent.x, block.parent.y);
    const parentWidth = parent?.kind === "root"
      ? branchWidthPx(parent.thickness)
      : branchWidthPx(block.thickness);
    return {
      kind: "root",
      axis,
      width: branchWidthPx(block.thickness),
      parentWidth,
      front,
      tip: ahead?.kind !== "root",
      variant,
    };
  }

  const foliageSides = axis === "horizontal"
    ? [
      [0, -1, LEAF_NEIGHBOR.up],
      [0, 1, LEAF_NEIGHBOR.down],
    ] as const
    : [
      [-1, 0, LEAF_NEIGHBOR.left],
      [1, 0, LEAF_NEIGHBOR.right],
    ] as const;
  const spill = foliageMask(at, block.x, block.y, foliageSides);
  return {
    kind: "branch",
    axis,
    width: branchWidthPx(block.thickness),
    front,
    tip: ahead?.kind !== "wood" && ahead?.kind !== "branch",
    spill,
    variant,
  };
}

const NEIGHBORS: readonly (readonly [number, number, number])[] = [
  [0, -1, LEAF_NEIGHBOR.up],
  [1, 0, LEAF_NEIGHBOR.right],
  [0, 1, LEAF_NEIGHBOR.down],
  [-1, 0, LEAF_NEIGHBOR.left],
];

export const variantAt = (x: number, y: number): number =>
  Math.floor(hash(x, y, 29) * VARIANTS);

function foliageMask(
  at: (x: number, y: number) => TreeBlock | null,
  x: number,
  y: number,
  sides: readonly (readonly [number, number, number])[],
): number {
  let mask = 0;
  for (const [dx, dy, bit] of sides) {
    const tx = -dy;
    const ty = dx;
    let leafy = false;

    for (let offset = -1; offset <= 1; offset++) {
      if (at(x + dx + tx * offset, y + dy + ty * offset)?.kind === "leaf") {
        leafy = true;
        break;
      }
    }

    const beside = at(x + dx, y + dy);
    if (!leafy && (beside?.kind === "wood" || beside?.kind === "branch")) {
      for (let offset = -1; offset <= 1; offset++) {
        if (at(x + dx * 2 + tx * offset, y + dy * 2 + ty * offset)?.kind === "leaf") {
          leafy = true;
          break;
        }
      }
    }

    if (leafy) mask |= bit;
  }
  return mask;
}

// Deterministic per-position noise so sprites never flicker between draws.
function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const sidesOf = (mask: number) => ({
  up: (mask & LEAF_NEIGHBOR.up) !== 0,
  right: (mask & LEAF_NEIGHBOR.right) !== 0,
  down: (mask & LEAF_NEIGHBOR.down) !== 0,
  left: (mask & LEAF_NEIGHBOR.left) !== 0,
});

// ---------- wood ----------

function woodSheet(
  { width, parentWidth, cap, spill, variant }: Extract<SpriteDescriptor, { kind: "wood" }>,
): readonly Ink[] {
  const sheet = new Sheet();
  const seed = 1000 + variant;
  const x0 = (TEXELS - width) >> 1;
  const sides = sidesOf(spill);
  // The flare at the base is wider than the shaft, so foliage must clear the
  // widest the trunk ever gets or the flare clips a leaf drawn beside it.
  const widest = Math.max(width, parentWidth);
  const flare0 = (TEXELS - widest) >> 1;
  const middle = flare0 + (widest >> 1);

  for (let y = 0; y < TEXELS; y++) {
    let w = width;
    if (parentWidth > width) {
      if (y === TEXELS - 1) w = parentWidth;
      else if (y === TEXELS - 2) {
        w = Math.min(parentWidth, width + Math.ceil((parentWidth - width) / 2));
      }
    }
    if (cap) w = Math.max(2, w - (y === 0 ? 4 : y === 1 ? 2 : 0));
    const bx = (TEXELS - w) >> 1;
    for (let x = bx; x < bx + w; x++) sheet.set(x, y, "w");
  }

  grain(sheet, "vertical", x0, x0 + width - 1, seed);
  mossPatch(sheet, "vertical", x0, x0 + width - 1, seed);
  if (cap) crown(sheet, x0, width, seed);

  // Canopy closes over whatever bark did not claim on a leafy side, including
  // the air a rounded cap leaves inside its own tile.
  if (sides.left) foliagePanel(sheet, 0, 0, middle, TEXELS, seed + 11);
  if (sides.right) foliagePanel(sheet, middle, 0, TEXELS, TEXELS, seed + 12);
  return finish(sheet);
}

// A capped trunk stops growing, so its crown wears the moss a live tip lacks.
function crown(sheet: Sheet, x0: number, width: number, seed: number): void {
  for (let x = x0; x < x0 + width; x++) {
    if (hash(x, 3, seed) > 0.45) sheet.shade(x, 0, "o", ["w"]);
  }
}

// ---------- branch ----------

function branchSheet(
  { axis, width, front, tip, spill, variant }: Extract<SpriteDescriptor, { kind: "branch" }>,
): readonly Ink[] {
  const sheet = new Sheet();
  const seed = 2000 + variant;
  const c0 = (TEXELS - width) >> 1;
  const sides = sidesOf(spill);

  for (let along = 0; along < TEXELS; along++) {
    let w = width;
    if (tip) {
      const fromTip = front === 1 ? TEXELS - 1 - along : along;
      if (fromTip === 0) w = Math.max(2, width - 4);
      else if (fromTip === 1) w = Math.max(2, width - 2);
    }
    const a0 = (TEXELS - w) >> 1;
    for (let across = a0; across < a0 + w; across++) {
      const [x, y] = axis === "horizontal" ? [along, across] : [across, along];
      sheet.set(x, y, "w");
    }
  }

  grain(sheet, axis === "horizontal" ? "horizontal" : "vertical", c0, c0 + width - 1, seed);
  mossPatch(sheet, axis === "horizontal" ? "horizontal" : "vertical", c0, c0 + width - 1, seed);

  // Canopy closes over the rest of the tile on a leafy side — a tapered tip
  // leaves air inside the bar's own band, and sky there reads as a hole.
  const middle = c0 + (width >> 1);
  if (axis === "horizontal") {
    if (sides.up) foliagePanel(sheet, 0, 0, TEXELS, middle, seed + 11);
    if (sides.down) foliagePanel(sheet, 0, middle, TEXELS, TEXELS, seed + 12);
  } else {
    if (sides.left) foliagePanel(sheet, 0, 0, middle, TEXELS, seed + 11);
    if (sides.right) foliagePanel(sheet, middle, 0, TEXELS, TEXELS, seed + 12);
  }

  // Ben's branches carry their own foliage: a bare limb reads as dead. Leaves
  // grow on the flanks a real leaf block is not already filling, rooted by
  // their stem into the bark.
  const bark: readonly Ink[] = ["w", "g", "o", "O"];
  const flanks: readonly [boolean, -1 | 1][] = axis === "horizontal"
    ? [[!sides.up, -1], [!sides.down, 1]]
    : [[!sides.left, -1], [!sides.right, 1]];

  flanks.forEach(([open, outward], index) => {
    if (!open) return;
    const attempts = 3;
    let placed = 0;
    for (let i = 0; i < attempts && placed < 2; i++) {
      const along = 1 + Math.floor(hash(index * 5 + i, 37, seed) * (TEXELS - 4));
      // the blade sits just off the flank; its stem reaches back into the limb
      const edge = outward === -1 ? c0 - 3 : c0 + width;
      const [x, y] = axis === "horizontal" ? [along, edge] : [edge, along];
      const lean: LeafLean = hash(index * 5 + i, 41, seed) < 0.5 ? "left" : "right";
      if (leafStamp(sheet, x, y, lean, [...bark, "."], ["w", "g"], WHOLE_TILE)) placed++;
    }
  });

  if (tip) {
    const end = front === 1 ? TEXELS - 3 : 0;
    const [x, y] = axis === "horizontal"
      ? [end, c0 - 1]
      : [c0 - 1, end];
    leafStamp(
      sheet,
      x,
      y,
      front === 1 ? "right" : "left",
      [...bark, "."],
      ["w", "g"],
      WHOLE_TILE,
    );
  }

  return finish(sheet);
}

// ---------- root ----------

function rootSheet(
  { axis, width, parentWidth, front, tip, variant }: Extract<SpriteDescriptor, { kind: "root" }>,
): readonly Ink[] {
  const sheet = new Sheet();
  const seed = 4000 + variant;
  const c0 = (TEXELS - width) >> 1;

  for (let along = 0; along < TEXELS; along++) {
    let w = width;
    const fromBack = front === 1 ? along : TEXELS - 1 - along;
    if (parentWidth > width) {
      if (fromBack === 0) w = parentWidth;
      else if (fromBack === 1) {
        w = Math.min(parentWidth, width + Math.ceil((parentWidth - width) / 2));
      }
    }
    if (tip) {
      const fromTip = front === 1 ? TEXELS - 1 - along : along;
      if (fromTip === 0) w = Math.max(2, width - 3);
      else if (fromTip === 1) w = Math.max(2, width - 1);
    }
    const a0 = (TEXELS - w) >> 1;
    for (let across = a0; across < a0 + w; across++) {
      const [x, y] = axis === "horizontal" ? [along, across] : [across, along];
      sheet.set(x, y, "r");
    }
  }

  // A shadow line meanders down the shaft, and mineral catches its flanks.
  let line = c0 + Math.max(1, (width >> 1));
  for (let along = 0; along < TEXELS; along++) {
    if (hash(along, 7, seed) > 0.78) line += hash(along, 11, seed) < 0.5 ? -1 : 1;
    line = Math.min(c0 + width - 1, Math.max(c0, line));
    const [x, y] = axis === "horizontal" ? [along, line] : [line, along];
    sheet.shade(x, y, "s", ["r"]);
  }

  for (let i = 0; i < 3; i++) {
    const start = Math.floor(hash(i, 13, seed) * (TEXELS - 2));
    const flank = hash(i, 17, seed) < 0.5 ? c0 : c0 + width - 1;
    for (let k = 0; k < 2; k++) {
      const [x, y] = axis === "horizontal" ? [start + k, flank] : [flank, start + k];
      sheet.shade(x, y, "n", ["r"]);
    }
  }

  // Rootlets: diagonal bands two cells thick, stepping away from the shaft and
  // sometimes detached from it. The thickness is the whole difference between
  // a root growing through soil and a scratch drawn on it.
  // Spread along the shaft rather than scattered: his rootlets reach nearly
  // every row, and free scatter leaves whole stretches of shaft bare.
  const ROOTLETS = 6;
  for (let i = 0; i < ROOTLETS; i++) {
    const band = Math.floor((i * (TEXELS - 3)) / ROOTLETS);
    const along = 1 + band + Math.floor(hash(i, 19, seed) * 2);
    const outward: -1 | 1 = (i + (hash(i, 23, seed) < 0.35 ? 1 : 0)) % 2 === 0 ? -1 : 1;
    const edge = outward === -1 ? c0 - 1 : c0 + width;
    const drift: -1 | 1 = hash(i, 29, seed) < 0.5 ? -1 : 1;
    const gap = hash(i, 31, seed) > 0.6 ? 1 : 0;
    const length = 2 + Math.floor(hash(i, 37, seed) * 3);

    for (let k = gap; k < gap + length; k++) {
      const across = edge + outward * k;
      const forward = along + drift * k;
      for (const back of [0, 1]) {
        const lane = across - outward * back;
        const [x, y] = axis === "horizontal" ? [forward, lane] : [lane, forward];
        sheet.shade(x, y, "r", ["."]);
      }
    }

    // mineral catching the far tip, as it does on his root.tip
    if (hash(i, 41, seed) > 0.65) {
      const across = edge + outward * (gap + length - 1);
      const forward = along + drift * (gap + length - 1);
      const [x, y] = axis === "horizontal" ? [forward, across] : [across, forward];
      sheet.shade(x, y, "n", ["r"]);
    }
  }

  fillEnclosedAir(sheet, "r");
  return finish(sheet);
}

// ---------- foliage ----------

function leafSheet(
  { stage, canopy, wood, variant }: Extract<SpriteDescriptor, { kind: "leaf" }>,
): readonly Ink[] {
  const sheet = new Sheet();
  const seed = 3000 + variant;
  const connected = sidesOf(canopy);
  const touching = sidesOf(wood);
  const open = {
    up: !connected.up && !touching.up,
    right: !connected.right && !touching.right,
    down: !connected.down && !touching.down,
    left: !connected.left && !touching.left,
  };

  // An open side always keeps a margin of sky: the canopy field never reaches
  // the tile edge there, only a leaf poking out does. Without this a mature
  // edge tile fills flush and reads as canopy interior.
  // How far a young leaf pulls back from its open sides. Bottoms out at three:
  // a smaller clump is more rim than canopy, which no leaf of his ever is.
  const inset = [3, 2, 2, 1, 1][Math.min(stage, 5) - 1] ?? 1;
  const x0 = open.left ? inset : 0;
  const x1 = TEXELS - (open.right ? inset : 0);
  const y0 = open.up ? inset : 0;
  const y1 = TEXELS - (open.down ? inset : 0);
  sheet.fill(x0, y0, x1, y1, "m");

  // Where two open sides meet, the whole corner turns away — a chamfer, not
  // the little nick two straight edges would leave. It scales down as the leaf
  // does: a full corner cut out of a young clump leaves rim and no canopy.
  const CHAMFER = Math.max(1, 4 - inset);
  const chamfer = (cx: number, cy: number, sx: number, sy: number): void => {
    for (let dy = 0; dy < CHAMFER; dy++) {
      for (let dx = 0; dx + dy < CHAMFER; dx++) sheet.set(cx + dx * sx, cy + dy * sy, ".");
    }
  };
  if (open.up && open.left) chamfer(x0, y0, 1, 1);
  if (open.up && open.right) chamfer(x1 - 1, y0, -1, 1);
  if (open.down && open.left) chamfer(x0, y1 - 1, 1, -1);
  if (open.down && open.right) chamfer(x1 - 1, y1 - 1, -1, -1);

  fringe(sheet, open, seed);

  // fringe may bump foliage outward; the sky margin is not negotiable
  for (let i = 0; i < TEXELS; i++) {
    if (open.up) sheet.shade(i, 0, ".", ["m", "M"]);
    if (open.down) sheet.shade(i, TEXELS - 1, ".", ["m", "M"]);
    if (open.left) sheet.shade(0, i, ".", ["m", "M"]);
    if (open.right) sheet.shade(TEXELS - 1, i, ".", ["m", "M"]);
  }

  // Twigs showing through the canopy — every one of his leaf sprites has
  // them, so this is not a coin flip.
  const twigs = 1 + (hash(0, 43, seed) > 0.4 ? 1 : 0);
  for (let i = 0; i < twigs; i++) {
    const vertical = hash(i, 53, seed) < 0.5;
    const along = 4 + Math.floor(hash(i, 59, seed) * 8);
    const start = 3 + Math.floor(hash(i, 61, seed) * 8);
    const length = 2 + Math.floor(hash(i, 67, seed) * 2);
    for (let k = 0; k < length; k++) {
      const [x, y] = vertical ? [along, start + k] : [start + k, along];
      sheet.shade(x, y, "w", ["m"]);
    }
  }

  leafField(
    sheet,
    x0,
    y0,
    x1,
    y1,
    seed,
    stage <= 2 ? { x0, y0, x1, y1 } : WHOLE_TILE,
  );
  fillEnclosedAir(sheet, "m");
  return finish(sheet);
}

// Foliage filling the gap between bark and the tile edge a leaf neighbor
// presses against, so canopies wrap limbs instead of leaving sky slits.
function foliagePanel(
  sheet: Sheet,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  seed: number,
): void {
  if (x1 <= x0 || y1 <= y0) return;
  sheet.fillAir(x0, y0, x1, y1, "m");
  leafField(sheet, x0, y0, x1, y1, seed, { x0, y0, x1, y1 });
}

// Foliage is not drawn freehand: it is one leaf, stamped. A two-thick
// diagonal blade of five mid-green pixels whose upper edge is exactly two
// light-green ones, plus a stem pixel continuing the blade's axis at either
// end. Mirrored, never rotated — the light always points up. Every green
// pixel in Ben's canopies, tufts and sapling is part of one of these.
type LeafLean = "left" | "right";

const LEAF_BLADE: Record<LeafLean, readonly (readonly [number, number, Ink])[]> = {
  right: [[0, 0, "p"], [1, 0, "t"], [0, 1, "p"], [1, 1, "p"], [2, 1, "t"], [1, 2, "p"], [2, 2, "p"]],
  left: [[1, 0, "t"], [2, 0, "p"], [0, 1, "t"], [1, 1, "p"], [2, 1, "p"], [0, 2, "p"], [1, 2, "p"]],
};

const LEAF_STEM: Record<LeafLean, readonly (readonly [number, number])[]> = {
  right: [[3, 3], [-1, -1]],
  left: [[-1, 3], [3, -1]],
};

// Stamps whole leaves or none of one: a clipped blade would break the pairing
// that makes the motif read. `anchor` is what the leaf must be growing from,
// so leaves never float free of canopy or limb.
interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const WHOLE_TILE: Bounds = { x0: 0, y0: 0, x1: TEXELS, y1: TEXELS };

function leafStamp(
  sheet: Sheet,
  x: number,
  y: number,
  lean: LeafLean,
  over: readonly Ink[],
  anchor: readonly Ink[],
  bounds: Bounds,
): boolean {
  for (const stem of LEAF_STEM[lean]) {
    const cells: [number, number, Ink][] = LEAF_BLADE[lean]
      .map(([dx, dy, ink]) => [x + dx, y + dy, ink] as [number, number, Ink]);
    cells.push([x + stem[0], y + stem[1], "p"]);

    let anchored = false;
    let placeable = true;
    for (const [cx, cy, ink] of cells) {
      // A leaf must fit whole inside the region it belongs to; bark drawn
      // afterwards would otherwise clip the blade and break the motif.
      if (cx < bounds.x0 || cx >= bounds.x1 || cy < bounds.y0 || cy >= bounds.y1) {
        placeable = false;
        break;
      }
      const under = sheet.get(cx, cy);
      if (!over.includes(under)) {
        placeable = false;
        break;
      }
      if (anchor.includes(under)) anchored = true;
      // A highlight on the tile's edge can land beside a neighbouring tile's
      // and merge into a four-pixel blob; nothing inside one tile can see
      // that, so keep tips off the boundary entirely.
      if (ink === "t" && (cx === 0 || cx === TEXELS - 1 || cy === 0 || cy === TEXELS - 1)) {
        placeable = false;
        break;
      }
      // Leaves never touch each other in his art; merged blades lose the
      // shape and read as a blob with a hole in it.
      for (let dy = -1; dy <= 1 && placeable; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const near = sheet.get(cx + dx, cy + dy);
          if (near === "p" || near === "t") {
            placeable = false;
            break;
          }
        }
      }
      if (!placeable) break;
    }
    if (!placeable || !anchored) continue;

    for (const [cx, cy, ink] of cells) sheet.set(cx, cy, ink);
    return true;
  }
  return false;
}

// Leaves scattered through a canopy on a jittered grid — his canopies carry
// them evenly, and pure noise clumps them and leaves dead patches.
function leafField(
  sheet: Sheet,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  seed: number,
  bounds: Bounds,
): void {
  const step = 5;
  let i = 0;
  for (let cy = y0 - 1; cy < y1; cy += step) {
    for (let cx = x0 - 1; cx < x1; cx += step, i++) {
      if (hash(i, 67, seed) < 0.12) continue;
      const x = cx + Math.floor(hash(i, 71, seed) * step);
      const y = cy + Math.floor(hash(i, 73, seed) * step);
      leafStamp(
        sheet,
        x,
        y,
        hash(i, 79, seed) < 0.5 ? "left" : "right",
        ["m", "."],
        ["m"],
        bounds,
      );
    }
  }
}

// Bump the open edge outward without cutting pockets into it.
function fringe(
  sheet: Sheet,
  open: { up: boolean; right: boolean; down: boolean; left: boolean },
  seed: number,
): void {
  const jitter = (x: number, y: number, salt: number, bx: number, by: number): void => {
    const v = hash(x, y, seed + salt);
    if (v > 0.72) sheet.set(bx, by, "m");
  };

  for (let x = 0; x < TEXELS; x++) {
    if (open.up) {
      let y = 0;
      while (y < TEXELS && sheet.get(x, y) === ".") y++;
      if (y < TEXELS) jitter(x, y, 51, x, y - 1);
    }
    if (open.down) {
      let y = TEXELS - 1;
      while (y >= 0 && sheet.get(x, y) === ".") y--;
      if (y >= 0) jitter(x, y, 52, x, y + 1);
    }
  }
  for (let y = 0; y < TEXELS; y++) {
    if (open.left) {
      let x = 0;
      while (x < TEXELS && sheet.get(x, y) === ".") x++;
      if (x < TEXELS) jitter(x, y, 53, x - 1, y);
    }
    if (open.right) {
      let x = TEXELS - 1;
      while (x >= 0 && sheet.get(x, y) === ".") x--;
      if (x >= 0) jitter(x, y, 54, x + 1, y);
    }
  }
}

function fillEnclosedAir(sheet: Sheet, ink: Ink): void {
  const reached = new Uint8Array(TEXELS * TEXELS);
  const queue: number[] = [];
  const visit = (x: number, y: number): void => {
    const index = y * TEXELS + x;
    if (reached[index] || sheet.get(x, y) !== ".") return;
    reached[index] = 1;
    queue.push(index);
  };

  for (let i = 0; i < TEXELS; i++) {
    visit(i, 0);
    visit(i, TEXELS - 1);
    visit(0, i);
    visit(TEXELS - 1, i);
  }
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head]!;
    const x = index % TEXELS;
    const y = (index / TEXELS) | 0;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < TEXELS && ny >= 0 && ny < TEXELS) visit(nx, ny);
    }
  }

  for (let y = 0; y < TEXELS; y++) {
    for (let x = 0; x < TEXELS; x++) {
      if (sheet.get(x, y) === "." && !reached[y * TEXELS + x]) sheet.set(x, y, ink);
    }
  }
}

// ---------- shared ----------

// 1px streaks along the growth axis: grain, and directional enough to read as
// light without committing to a light source.
function grain(
  sheet: Sheet,
  axis: BranchAxis,
  lo: number,
  hi: number,
  seed: number,
): void {
  const span = hi - lo + 1;
  if (span < 3) return;
  const count = span >= 5 ? 2 : 1;
  for (let i = 0; i < count; i++) {
    const across = lo + 1 + Math.floor(hash(i, 7, seed) * (span - 2));
    const start = Math.floor(hash(i, 13, seed) * (TEXELS - 4));
    const length = 3 + Math.floor(hash(i, 19, seed) * 5);
    for (let k = 0; k < length; k++) {
      const [x, y] = axis === "vertical" ? [across, start + k] : [start + k, across];
      sheet.shade(x, y, "g", ["w"]);
    }
  }
}

// Moss takes the upper surface of a limb and one flank of a trunk, and stays
// thin — a fat patch reads as a hole punched in the bark.
function mossPatch(
  sheet: Sheet,
  axis: BranchAxis,
  lo: number,
  hi: number,
  seed: number,
): void {
  if (hash(0, 3, seed) < 0.25) return;
  const side = axis === "horizontal" ? lo : (hash(1, 5, seed) < 0.5 ? lo : hi);
  const inward = side === lo ? 1 : -1;
  // Deepest green only on a trunk's broad flank; on a limb it reads as a hole.
  const ink: Ink = axis === "horizontal" || hash(2, 9, seed) < 0.5 ? "o" : "O";
  const start = Math.floor(hash(3, 11, seed) * (TEXELS - 6));
  const length = 4 + Math.floor(hash(4, 17, seed) * 5);
  for (let k = 0; k < length; k++) {
    const [x, y] = axis === "vertical" ? [side, start + k] : [start + k, side];
    sheet.shade(x, y, ink, ["w", "g"]);
    if (hash(k, 23, seed) > 0.78) {
      const [x2, y2] = axis === "vertical"
        ? [side + inward, start + k]
        : [start + k, side + inward];
      sheet.shade(x2, y2, ink, ["w", "g"]);
    }
  }
}

// Ben never leaves a lone accent pixel — his grain, moss, flecks, and sprays
// always come in runs. The exceptions are his too: a light tip rides a single
// pixel on a spray body, and deep shade rides one against air. Anything else
// the generators strand reverts to whatever it grew out of.
function finish(sheet: Sheet): readonly Ink[] {
  const accents: readonly Ink[] = ["g", "M", "O", "s", "n", "p"];
  const neighbours = (x: number, y: number, ink: Ink): number => {
    let count = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && sheet.get(x + dx, y + dy) === ink) count++;
      }
    }
    return count;
  };

  // Demoting a tip can strand the spray it sat on, and reverting that pixel
  // can strand its neighbour, so settle both rules together.
  let settling = true;
  while (settling) {
    settling = false;

    // A highlight is a diagonal pair or it is not a highlight. Neighbouring
    // sprays whose tips merge, and pairs half-demoted below, both fail here
    // and give their pixels back to the spray body.
    const visited = new Set<number>();
    for (let y = 0; y < TEXELS; y++) {
      for (let x = 0; x < TEXELS; x++) {
        if (sheet.get(x, y) !== "t" || visited.has(y * TEXELS + x)) continue;
        const cells: [number, number][] = [[x, y]];
        visited.add(y * TEXELS + x);
        for (let i = 0; i < cells.length; i++) {
          const [cx, cy] = cells[i]!;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = cx + dx;
              const ny = cy + dy;
              if ((!dx && !dy) || visited.has(ny * TEXELS + nx)) continue;
              if (sheet.get(nx, ny) !== "t") continue;
              visited.add(ny * TEXELS + nx);
              cells.push([nx, ny]);
            }
          }
        }

        const paired = cells.length === 2 &&
          cells[0]![0] !== cells[1]![0] &&
          cells[0]![1] !== cells[1]![1];
        const grounded = cells.every(([cx, cy]) => neighbours(cx, cy, "p") > 0);
        if (paired && grounded) continue;
        for (const [cx, cy] of cells) sheet.set(cx, cy, "p");
        settling = true;
      }
    }

    for (let y = 0; y < TEXELS; y++) {
      for (let x = 0; x < TEXELS; x++) {
        const ink = sheet.get(x, y);
        if (!accents.includes(ink)) continue;
        if (neighbours(x, y, ink) > 0) continue;
        if ((ink === "M" || ink === "O") && neighbours(x, y, ".") > 0) continue;

        const tally = new Map<Ink, number>();
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const neighbour = sheet.get(x + dx, y + dy);
          if (neighbour === "." || neighbour === ink) continue;
          tally.set(neighbour, (tally.get(neighbour) ?? 0) + 1);
        }
        const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
        sheet.set(x, y, best ? best[0] : ".");
        settling = true;
      }
    }
  }

  return sheet.cells;
}

// Ben's sapling, pixel for pixel.
const SAPLING: readonly Ink[] = [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "....pt..........",
  "....ppt.........",
  ".....pp.........",
  ".......p........",
  ".......w........",
  ".......w........",
  ".......w........",
].flatMap((row) => [...row] as Ink[]);
