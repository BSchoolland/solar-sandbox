// Ben's pixel-art style, written down as rules.
//
// Every rule here was read off the sprites he redrew by hand in
// tools/studio/practice. Those sprites are the specification: a rule they fail
// is a wrong rule, not wrong art. Run against every sprite the generator can
// produce, this turns "does it still look like his work" into a test.
//
// Pure: takes a grid of colours, returns what is wrong with it.

import { MAX_STRAIGHT_RIM } from "./treeComposite";
import { INK, TEXELS, type Ink } from "./treeArt";

// A cell is a lowercase 6-digit hex, or null for air.
export type Swatch = string | null;

export type Family = "seed" | "trunk" | "branch" | "root" | "leaf";

// Mirrors tools/studio/palettes/solar-32.hex; a test asserts they agree.
export const SOLAR32: readonly string[] = [
  "2a1d2e", "4a2f33", "75492f", "a86d3e", "d6a05e",
  "1c1a2a", "33334a", "4f5268", "757b91", "a8b0c0",
  "16301f", "1f4a2c", "337a3a", "5aa845", "94cf5c",
  "10253d", "1b4a6b", "2e86a8", "6fc9d1",
  "2b2a30", "4a4a52", "74736f", "a39d92",
  "6b2018", "b8401f", "e8701f", "ffab35", "ffe08a",
  "6b2f7a", "b662c9", "0a0a12", "f2ece0",
];

const BARK = ["75492f", "a86d3e", "1f4a2c", "16301f", "337a3a", "5aa845"];
const ROOT = ["4a2f33", "2a1d2e", "33334a"];
const FOLIAGE = ["1f4a2c", "337a3a", "5aa845", "16301f", "75492f"];

// `accents` are what the base must outweigh — its own shading, not other
// materials. A limb buried in canopy is mostly foliage, and that is correct.
const MATERIALS: Record<Family, { base: string; accents: string[]; allowed: string[] }> = {
  seed: { base: "337a3a", accents: ["5aa845"], allowed: ["337a3a", "5aa845", "75492f"] },
  trunk: { base: "75492f", accents: ["a86d3e"], allowed: BARK },
  branch: { base: "75492f", accents: ["a86d3e"], allowed: BARK },
  root: { base: "4a2f33", accents: ["2a1d2e", "33334a"], allowed: ROOT },
  leaf: { base: "1f4a2c", accents: ["337a3a", "5aa845", "16301f", "75492f"], allowed: FOLIAGE },
};

// Colours that only ever appear in runs. 5aa845 is exempt — it is a leaf tip,
// governed by the stamp rules — and 16301f is exempt against air, where a
// single pixel of it reads as contact shadow.
const RUN_COLOURS = ["a86d3e", "16301f", "2a1d2e", "33334a", "337a3a"];

const FIELD = "1f4a2c";
const SPRAY = "337a3a";
const TIP = "5aa845";
const DEEP = "16301f";

export interface StyleError {
  rule: string;
  detail: string;
}

export const inkGrid = (cells: readonly Ink[]): Swatch[] =>
  cells.map((ink) => (ink === "." ? null : INK[ink].slice(1).toLowerCase()));

export function rgbaGrid(rgba: Uint8Array): Swatch[] {
  const grid: Swatch[] = [];
  for (let i = 0; i < rgba.length; i += 4) {
    grid.push(
      rgba[i + 3] === 0
        ? null
        : [...rgba.subarray(i, i + 3)].map((b) => b.toString(16).padStart(2, "0")).join(""),
    );
  }
  return grid;
}

export function styleErrors(family: Family, grid: readonly Swatch[]): StyleError[] {
  if (grid.length !== TEXELS * TEXELS) {
    throw new Error(`expected a ${TEXELS}×${TEXELS} grid, got ${grid.length} cells`);
  }
  const material = MATERIALS[family];
  const at = (x: number, y: number): Swatch =>
    x < 0 || x >= TEXELS || y < 0 || y >= TEXELS ? null : grid[y * TEXELS + x]!;
  const inFrameAir = (x: number, y: number): boolean =>
    x >= 0 && x < TEXELS && y >= 0 && y < TEXELS && grid[y * TEXELS + x] === null;

  const errors: StyleError[] = [];
  const add = (rule: string, detail: string) => errors.push({ rule, detail });

  const census = new Map<string, number>();
  for (const cell of grid) if (cell) census.set(cell, (census.get(cell) ?? 0) + 1);

  for (const hex of census.keys()) {
    if (!SOLAR32.includes(hex)) add("palette", `${hex} is outside solar-32`);
    else if (!material.allowed.includes(hex)) add("material", `${hex} is not a ${family} colour`);
  }

  const base = census.get(material.base) ?? 0;
  for (const accent of material.accents) {
    if ((census.get(accent) ?? 0) > base) {
      add("dominance", `${accent} outweighs the ${family} base ${material.base}`);
    }
  }

  const neighbours = (x: number, y: number, hex: string): number => {
    let count = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && at(x + dx, y + dy) === hex) count++;
    }
    return count;
  };
  const touchesAir = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && inFrameAir(x + dx, y + dy)) return true;
    }
    return false;
  };

  for (let y = 0; y < TEXELS; y++) {
    for (let x = 0; x < TEXELS; x++) {
      const hex = at(x, y);
      if (!hex) continue;

      if (RUN_COLOURS.includes(hex) && neighbours(x, y, hex) === 0) {
        if (!(hex === DEEP && (
          touchesAir(x, y) || x === 0 || x === TEXELS - 1 || y === 0 || y === TEXELS - 1
        ))) add("stranded", `lone ${hex} at (${x},${y})`);
      }
      if (hex === TIP && neighbours(x, y, SPRAY) === 0) {
        add("highlight-body", `${TIP} at (${x},${y}) sits on no spray`);
      }
    }
  }

  // A leaf is one stamp: a diagonal pair of tips over six spray pixels.
  let pairs = 0;
  const seen = new Set<number>();
  for (let y = 0; y < TEXELS; y++) {
    for (let x = 0; x < TEXELS; x++) {
      if (at(x, y) !== TIP || seen.has(y * TEXELS + x)) continue;
      const cells: [number, number][] = [[x, y]];
      seen.add(y * TEXELS + x);
      for (let i = 0; i < cells.length; i++) {
        const [cx, cy] = cells[i]!;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if ((!dx && !dy) || seen.has(ny * TEXELS + nx) || at(nx, ny) !== TIP) continue;
            seen.add(ny * TEXELS + nx);
            cells.push([nx, ny]);
          }
        }
      }
      pairs++;
      const diagonal = cells.length === 2 &&
        cells[0]![0] !== cells[1]![0] && cells[0]![1] !== cells[1]![1];
      if (!diagonal) {
        add("highlight-pair", `${TIP} group at (${x},${y}) is ${cells.length}px, not a diagonal pair`);
      }
    }
  }

  const spray = census.get(SPRAY) ?? 0;
  if (spray !== pairs * 6) {
    add("leaf-ratio", `${spray}px of ${SPRAY} for ${pairs} leaves — expected ${pairs * 6}`);
  }

  return errors;
}

// Rules that only exist for a whole tree. Each one is a defect a per-tile
// check cannot see, because it lives in the seam between two sprites.
export function compositeErrors(
  cells: readonly Ink[],
  width: number,
  height: number,
): StyleError[] {
  // Ink rather than colour, because moss and canopy share a hex but not a
  // rule: moss grows on bark and may face the sky; canopy field may not.
  const grid: Swatch[] = cells.map((ink) => (ink === "." ? null : INK[ink].slice(1)));
  const errors: StyleError[] = [];
  const at = (x: number, y: number): Swatch =>
    x < 0 || x >= width || y < 0 || y >= height ? null : grid[y * width + x]!;

  // Sky sealed inside the tree. Flood from the border; anything unreached is
  // a hole, which at 16px reads as a rendering fault whatever caused it.
  const reached = new Uint8Array(width * height);
  const queue: number[] = [];
  for (let x = 0; x < width; x++) {
    for (const y of [0, height - 1]) {
      if (grid[y * width + x] === null && !reached[y * width + x]) {
        reached[y * width + x] = 1;
        queue.push(y * width + x);
      }
    }
  }
  for (let y = 0; y < height; y++) {
    for (const x of [0, width - 1]) {
      if (grid[y * width + x] === null && !reached[y * width + x]) {
        reached[y * width + x] = 1;
        queue.push(y * width + x);
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head]!;
    const x = index % width;
    const y = (index / width) | 0;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const next = ny * width + nx;
      if (reached[next] || grid[next] !== null) continue;
      reached[next] = 1;
      queue.push(next);
    }
  }

  const holes: number[] = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] === null && !reached[i]) holes.push(i);
  if (holes.length > 0) {
    const first = holes[0]!;
    errors.push({
      rule: "enclosed-sky",
      detail: `${holes.length}px of sky sealed inside the tree, first at (${first % width},${(first / width) | 0})`,
    });
  }

  const touchesOpenSky = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) return true;
        if (reached[ny * width + nx]) return true;
      }
    }
    return false;
  };

  // Rim is derived from the composed silhouette. Field against open sky is
  // missing shade; deep green away from open sky is an interior border.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ink = cells[y * width + x];
      const exposed = touchesOpenSky(x, y);
      if (ink === "m" && exposed) {
        errors.push({ rule: "seam-margin", detail: `${FIELD} at (${x},${y}) faces open sky` });
      } else if (ink === "M" && !exposed) {
        errors.push({ rule: "interior-rim", detail: `${DEEP} at (${x},${y}) does not face open sky` });
      }
    }
  }

  const checkStraightRims = (
    lines: number,
    length: number,
    pointAt: (line: number, along: number) => readonly [number, number],
    outwardX: number,
    outwardY: number,
    side: string,
  ): void => {
    for (let line = 0; line < lines; line++) {
      let along = 0;
      while (along < length) {
        while (along < length) {
          const [x, y] = pointAt(line, along);
          const sx = x + outwardX;
          const sy = y + outwardY;
          if (
            cells[y * width + x] === "M" &&
            sx >= 0 && sx < width && sy >= 0 && sy < height &&
            reached[sy * width + sx]
          ) break;
          along++;
        }
        const start = along;
        while (along < length) {
          const [x, y] = pointAt(line, along);
          const sx = x + outwardX;
          const sy = y + outwardY;
          if (
            cells[y * width + x] !== "M" ||
            sx < 0 || sx >= width || sy < 0 || sy >= height ||
            !reached[sy * width + sx]
          ) break;
          along++;
        }
        if (along - start > MAX_STRAIGHT_RIM) {
          const [x, y] = pointAt(line, start);
          errors.push({
            rule: "flat-rim",
            detail: `${along - start}px straight ${side} rim begins at (${x},${y})`,
          });
        }
      }
    }
  };

  checkStraightRims(height, width, (y, x) => [x, y], 0, -1, "top");
  checkStraightRims(height, width, (y, x) => [x, y], 0, 1, "bottom");
  checkStraightRims(width, height, (x, y) => [x, y], -1, 0, "left");
  checkStraightRims(width, height, (x, y) => [x, y], 1, 0, "right");

  // Leaves survive composition whole: a joint fill or a neighbouring sprite
  // painted over one would break the stamp's six-to-one accounting.
  let pairs = 0;
  const seen = new Set<number>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (at(x, y) !== TIP || seen.has(y * width + x)) continue;
      const cells: [number, number][] = [[x, y]];
      seen.add(y * width + x);
      for (let i = 0; i < cells.length; i++) {
        const [cx, cy] = cells[i]!;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if ((!dx && !dy) || nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            if (seen.has(ny * width + nx) || at(nx, ny) !== TIP) continue;
            seen.add(ny * width + nx);
            cells.push([nx, ny]);
          }
        }
      }
      pairs++;
      if (cells.length !== 2) {
        errors.push({
          rule: "seam-highlight",
          detail: `${TIP} group at (${x},${y}) is ${cells.length}px across the composite`,
        });
      }
    }
  }
  const spray = grid.filter((cell) => cell === SPRAY).length;
  if (spray !== pairs * 6) {
    errors.push({
      rule: "seam-leaf-ratio",
      detail: `${spray}px of ${SPRAY} for ${pairs} leaves — expected ${pairs * 6}`,
    });
  }

  return errors;
}

// On a side with no neighbour, the canopy field keeps a margin of sky: only a
// leaf may reach the tile edge there. Needs the descriptor, so it is separate
// from the pixel-only rules above.
export function openEdgeErrors(
  grid: readonly Swatch[],
  open: { up: boolean; right: boolean; down: boolean; left: boolean },
): StyleError[] {
  const errors: StyleError[] = [];
  const at = (x: number, y: number): Swatch => grid[y * TEXELS + x]!;
  const check = (x: number, y: number, side: string) => {
    const hex = at(x, y);
    if (hex === FIELD || hex === DEEP) {
      errors.push({ rule: "open-edge", detail: `${hex} at (${x},${y}) fills the open ${side} edge` });
    }
  };
  for (let i = 0; i < TEXELS; i++) {
    if (open.up) check(i, 0, "top");
    if (open.down) check(i, TEXELS - 1, "bottom");
    if (open.left) check(0, i, "left");
    if (open.right) check(TEXELS - 1, i, "right");
  }
  return errors;
}
