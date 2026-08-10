// Pixel art for the tree lab. Terrain comes straight from the game's atlas;
// tree blocks have no atlas art yet, so this generates 16×16 sprites in the
// same palette, parameterized by thickness, growth stage, and neighbor
// connectivity — the sprite inventory hand-drawn tree art will need one day.

import atlasMeta from "../../src/assets/atlas.json";
import atlasUrl from "../../src/assets/atlas.png";
import { TILE, type Tile } from "./world";

export const TEXELS = 16;

// Bark sits near the atlas dirt (#75492f) but darker, so trunks read against
// soil; the greens reuse the atlas grass ramp (#1f4a2c / #337a3a / #5aa845).
export const BARK = {
  edge: "#33201b",
  dark: "#4a2d21",
  base: "#5f3b29",
  light: "#7a4f33",
};

const LEAF = {
  dark: "#1f4a2c",
  base: "#337a3a",
  light: "#5aa845",
  bright: "#7cc35a",
};

export const LEAF_NEIGHBOR = { up: 1, right: 2, down: 4, left: 8 } as const;

export type BranchAxis = "horizontal" | "vertical";

export interface Sprite {
  readonly canvas: HTMLCanvasElement;
  // rgba() of the sprite's pixels, for far-zoom flat fills
  readonly average: string;
}

export interface SpriteLibrary {
  terrain(tile: Tile, x: number, y: number): Sprite;
  seed(): Sprite;
  wood(
    thickness: number,
    parentThickness: number | null,
    cap: boolean,
    spill: number,
    x: number,
    y: number,
  ): Sprite;
  branch(
    axis: BranchAxis,
    thickness: number,
    front: -1 | 1,
    tip: boolean,
    spill: number,
    x: number,
    y: number,
  ): Sprite;
  leaf(growthStage: number, canopy: number, wood: number, x: number, y: number): Sprite;
}

// Thickness → bark width in texels. Exported so the renderer can fill the
// junction gap between a branch and the parent it grows out of.
export function woodWidthPx(thickness: number): number {
  return Math.min(15, 3 + thickness);
}

export function branchWidthPx(thickness: number): number {
  return Math.min(11, 2 + thickness);
}

export async function loadSpriteLibrary(): Promise<SpriteLibrary> {
  if (atlasMeta.tilePx !== TEXELS) {
    throw new Error(`atlas tilePx ${atlasMeta.tilePx} != sprite texels ${TEXELS}`);
  }

  const image = new Image();
  image.src = atlasUrl;
  await image.decode();

  const terrain = new Map<Tile, Sprite[]>([
    [TILE.GRASS, sliceFamily(image, "grass")],
    [TILE.SOIL, sliceFamily(image, "dirt")],
    [TILE.STONE, sliceFamily(image, "stone")],
  ]);

  const cache = new Map<string, Sprite>();
  const cached = (key: string, build: (context: CanvasRenderingContext2D) => void): Sprite => {
    const known = cache.get(key);
    if (known) return known;
    const sprite = finishSprite(build);
    cache.set(key, sprite);
    return sprite;
  };

  return {
    terrain(tile, x, y) {
      const variants = terrain.get(tile);
      if (!variants) throw new Error(`no terrain art for tile ${tile}`);
      return variants[Math.floor(hash(x, y, 17) * variants.length)]!;
    },

    seed: () => cached("seed", (context) => paintArt(context, SAPLING_ART)),

    wood(thickness, parentThickness, cap, spill, x, y) {
      const width = woodWidthPx(thickness);
      const parentWidth = parentThickness === null ? width : woodWidthPx(parentThickness);
      const variant = variantAt(x, y);
      return cached(
        `wood:${width}:${parentWidth}:${cap ? 1 : 0}:${spill}:${variant}`,
        (context) => {
          const b0 = (TEXELS - width) >> 1;
          const sides = sidesOf(spill);
          if (sides.left) paintSpill(context, 0, b0, 0, TEXELS, 3000 + variant);
          if (sides.right) paintSpill(context, b0 + width, TEXELS, 0, TEXELS, 3000 + variant);
          paint(
            context,
            woodGrid(width, parentWidth, cap),
            { up: !cap, right: false, down: true, left: false },
            BARK.edge,
            barkShade(1000 + variant, "vertical"),
          );
        },
      );
    },

    branch(axis, thickness, front, tip, spill, x, y) {
      const width = branchWidthPx(thickness);
      const variant = variantAt(x, y);
      const connected = axis === "horizontal"
        ? { up: false, down: false, left: front === -1 ? !tip : true, right: front === 1 ? !tip : true }
        : { left: false, right: false, up: front === -1 ? !tip : true, down: front === 1 ? !tip : true };
      return cached(
        `branch:${axis}:${width}:${front}:${tip ? 1 : 0}:${spill}:${variant}`,
        (context) => {
          const c0 = (TEXELS - width) >> 1;
          const sides = sidesOf(spill);
          if (axis === "horizontal") {
            if (sides.up) paintSpill(context, 0, TEXELS, 0, c0, 3000 + variant);
            if (sides.down) paintSpill(context, 0, TEXELS, c0 + width, TEXELS, 3000 + variant);
          } else {
            if (sides.left) paintSpill(context, 0, c0, 0, TEXELS, 3000 + variant);
            if (sides.right) paintSpill(context, c0 + width, TEXELS, 0, TEXELS, 3000 + variant);
          }
          paint(
            context,
            branchGrid(axis, width, front, tip),
            connected,
            BARK.edge,
            barkShade(2000 + variant, axis),
          );
        },
      );
    },

    leaf(growthStage, canopy, wood, x, y) {
      const stage = Math.min(growthStage, 5);
      const variant = variantAt(x, y);
      const connected = sidesOf(canopy);
      const touching = sidesOf(wood);
      return cached(`leaf:${stage}:${canopy}:${wood}:${variant}`, (context) =>
        paint(
          context,
          leafGrid(connected, touching, Math.max(0, 5 - stage), 3000 + variant),
          connected,
          LEAF.dark,
          leafShade(3000 + variant),
        ));
    },
  };
}

interface Connected {
  up: boolean;
  right: boolean;
  down: boolean;
  left: boolean;
}

const VARIANTS = 4;

const variantAt = (x: number, y: number): number => Math.floor(hash(x, y, 29) * VARIANTS);

const sidesOf = (mask: number): Connected => ({
  up: (mask & LEAF_NEIGHBOR.up) !== 0,
  right: (mask & LEAF_NEIGHBOR.right) !== 0,
  down: (mask & LEAF_NEIGHBOR.down) !== 0,
  left: (mask & LEAF_NEIGHBOR.left) !== 0,
});

// Deterministic per-position noise so sprites never flicker between draws.
function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Trunk: a centered bark column. The bottom rows flare out toward the parent's
// width so taper steps read as roots/knots, and a capped top rounds off.
function woodGrid(width: number, parentWidth: number, cap: boolean): Uint8Array {
  const grid = new Uint8Array(TEXELS * TEXELS);
  for (let y = 0; y < TEXELS; y++) {
    let w = width;
    if (parentWidth > width) {
      if (y === TEXELS - 1) w = parentWidth;
      else if (y === TEXELS - 2) w = Math.min(parentWidth, width + Math.ceil((parentWidth - width) / 2));
    }
    if (cap) w = Math.max(2, w - (y === 0 ? 4 : y === 1 ? 2 : 0));
    const x0 = (TEXELS - w) >> 1;
    for (let x = x0; x < x0 + w; x++) grid[y * TEXELS + x] = 1;
  }
  return grid;
}

// Branch: a centered bark bar along its growth axis, rounded at the tip when
// nothing continues in front of it.
function branchGrid(axis: BranchAxis, width: number, front: -1 | 1, tip: boolean): Uint8Array {
  const grid = new Uint8Array(TEXELS * TEXELS);
  for (let along = 0; along < TEXELS; along++) {
    let w = width;
    if (tip) {
      const fromTip = front === 1 ? TEXELS - 1 - along : along;
      if (fromTip === 0) w = Math.max(2, width - 4);
      else if (fromTip === 1) w = Math.max(2, width - 2);
    }
    const c0 = (TEXELS - w) >> 1;
    for (let across = c0; across < c0 + w; across++) {
      const x = axis === "horizontal" ? along : across;
      const y = axis === "horizontal" ? across : along;
      grid[y * TEXELS + x] = 1;
    }
  }
  return grid;
}

// Leaf: a blob that shrinks away from open sides as the leaf is younger, with
// rounded corners and a noisy fringe wherever the canopy ends. Sides touching
// wood keep full extent (the canopy hugs its support) but still fringe.
function leafGrid(
  connected: Connected,
  touching: Connected,
  inset: number,
  seed: number,
): Uint8Array {
  const open = {
    up: !connected.up && !touching.up,
    right: !connected.right && !touching.right,
    down: !connected.down && !touching.down,
    left: !connected.left && !touching.left,
  };

  const grid = new Uint8Array(TEXELS * TEXELS);
  const x0 = open.left ? inset : 0;
  const x1 = TEXELS - (open.right ? inset : 0);
  const y0 = open.up ? inset : 0;
  const y1 = TEXELS - (open.down ? inset : 0);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) grid[y * TEXELS + x] = 1;
  }

  const carve = (x: number, y: number): void => {
    grid[y * TEXELS + x] = 0;
  };
  if (open.up && open.left) {
    carve(x0, y0);
    carve(x0 + 1, y0);
    carve(x0, y0 + 1);
  }
  if (open.up && open.right) {
    carve(x1 - 1, y0);
    carve(x1 - 2, y0);
    carve(x1 - 1, y0 + 1);
  }
  if (open.down && open.left) {
    carve(x0, y1 - 1);
    carve(x0 + 1, y1 - 1);
    carve(x0, y1 - 2);
  }
  if (open.down && open.right) {
    carve(x1 - 1, y1 - 1);
    carve(x1 - 2, y1 - 1);
    carve(x1 - 1, y1 - 2);
  }

  fringe(grid, open, seed);
  return grid;
}

// Notch pixels off (or bump them out) along each open edge of the blob.
function fringe(grid: Uint8Array, open: Connected, seed: number): void {
  const filled = (x: number, y: number): boolean => grid[y * TEXELS + x] === 1;
  const jitter = (x: number, y: number, salt: number, outward: [number, number]): void => {
    const v = hash(x, y, seed + salt);
    if (v < 0.3) grid[y * TEXELS + x] = 0;
    else if (v > 0.72) {
      const [bx, by] = [x + outward[0], y + outward[1]];
      if (bx >= 0 && bx < TEXELS && by >= 0 && by < TEXELS) grid[by * TEXELS + bx] = 1;
    }
  };

  for (let x = 0; x < TEXELS; x++) {
    if (open.up) {
      let y = 0;
      while (y < TEXELS && !filled(x, y)) y++;
      if (y < TEXELS) jitter(x, y, 51, [0, -1]);
    }
    if (open.down) {
      let y = TEXELS - 1;
      while (y >= 0 && !filled(x, y)) y--;
      if (y >= 0) jitter(x, y, 52, [0, 1]);
    }
  }
  for (let y = 0; y < TEXELS; y++) {
    if (open.left) {
      let x = 0;
      while (x < TEXELS && !filled(x, y)) x++;
      if (x < TEXELS) jitter(x, y, 53, [-1, 0]);
    }
    if (open.right) {
      let x = TEXELS - 1;
      while (x >= 0 && !filled(x, y)) x--;
      if (x >= 0) jitter(x, y, 54, [1, 0]);
    }
  }
}

// Vertical bark streaks for trunks, horizontal for branches: coarse bands of
// dark/light along the growth axis, phase-shifted per column of grain.
function barkShade(seed: number, axis: BranchAxis): (x: number, y: number) => string {
  return (x, y) => {
    const across = axis === "vertical" ? x : y;
    const along = axis === "vertical" ? y : x;
    const band = Math.floor((along + Math.floor(hash(across, 91, seed) * 5)) / 5);
    const v = hash(across, band, seed);
    if (v < 0.22) return BARK.dark;
    if (v > 0.8) return BARK.light;
    return BARK.base;
  };
}

// Foliage filling the gap between a bark column and the tile edge a leaf
// neighbor presses against, so canopies wrap around limbs instead of leaving
// sky slits. Drawn before the bark, which overpaints where they overlap.
function paintSpill(
  context: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  seed: number,
): void {
  const shade = leafShade(seed);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      context.fillStyle = shade(x, y);
      context.fillRect(x, y, 1, 1);
    }
  }
}

function leafShade(seed: number): (x: number, y: number) => string {
  return (x, y) => {
    const v = hash(x, y, seed);
    if (v < 0.1) return LEAF.dark;
    if (v > 0.93) return LEAF.bright;
    if (v > 0.82) return LEAF.light;
    return LEAF.base;
  };
}

// Fill the grid's pixels: an outline color wherever the shape meets air, the
// material shade inside. Sides marked connected continue into the next tile,
// so pixels on those edges never outline — sprites tile seamlessly.
function paint(
  context: CanvasRenderingContext2D,
  grid: Uint8Array,
  connected: Connected,
  edgeColor: string,
  shade: (x: number, y: number) => string,
): void {
  const filled = (x: number, y: number): boolean => {
    if (x < 0) return connected.left;
    if (x >= TEXELS) return connected.right;
    if (y < 0) return connected.up;
    if (y >= TEXELS) return connected.down;
    return grid[y * TEXELS + x] === 1;
  };

  for (let y = 0; y < TEXELS; y++) {
    for (let x = 0; x < TEXELS; x++) {
      if (grid[y * TEXELS + x] !== 1) continue;
      const edge =
        !filled(x - 1, y) || !filled(x + 1, y) || !filled(x, y - 1) || !filled(x, y + 1);
      context.fillStyle = edge ? edgeColor : shade(x, y);
      context.fillRect(x, y, 1, 1);
    }
  }
}

const SAPLING_ART = [
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
  "......ll........",
  ".....lbbl.......",
  ".....LbbL.......",
  "......LL........",
  ".......s........",
  ".......s........",
  ".......s........",
  ".......s........",
];

const ART_INK: Record<string, string> = {
  s: BARK.base,
  L: LEAF.base,
  l: LEAF.light,
  b: LEAF.bright,
};

function paintArt(context: CanvasRenderingContext2D, art: readonly string[]): void {
  art.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ink = ART_INK[row[x]!];
      if (!ink) continue;
      context.fillStyle = ink;
      context.fillRect(x, y, 1, 1);
    }
  });
}

function sliceFamily(image: HTMLImageElement, family: string): Sprite[] {
  const rects = atlasMeta.sprites as Record<string, number[]>;
  const names = Object.keys(rects)
    .filter((name) => name.startsWith(`${family}.`))
    .sort((a, b) => Number(a.slice(family.length + 1)) - Number(b.slice(family.length + 1)));
  if (names.length === 0) throw new Error(`atlas has no "${family}.N" sprites`);

  return names.map((name) => {
    const r = rects[name]!;
    return finishSprite((context) =>
      context.drawImage(image, r[0]!, r[1]!, r[2]!, r[3]!, 0, 0, TEXELS, TEXELS));
  });
}

function finishSprite(build: (context: CanvasRenderingContext2D) => void): Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = TEXELS;
  canvas.height = TEXELS;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  build(context);

  const data = context.getImageData(0, 0, TEXELS, TEXELS).data;
  let r = 0, g = 0, b = 0, opaque = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! === 0) continue;
    r += data[i]!;
    g += data[i + 1]!;
    b += data[i + 2]!;
    opaque++;
  }
  if (opaque === 0) throw new Error("sprite has no pixels");

  const average = `rgba(${Math.round(r / opaque)}, ${Math.round(g / opaque)}, ${Math.round(b / opaque)}, ${(opaque / (TEXELS * TEXELS)).toFixed(3)})`;
  return { canvas, average };
}
