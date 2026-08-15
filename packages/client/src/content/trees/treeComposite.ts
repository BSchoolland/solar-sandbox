// A tree as one picture rather than a bag of tiles.
//
// The per-sprite rules in treeStyle.ts are blind to everything that happens
// between tiles: a seam where two sprites disagree about what is beside them,
// a joint fill painted over a neighbour's leaf, sky sealed inside a canopy.
// Composing the whole tree and checking that is how those get caught.

import { positionKey, type TreeBlock, type TreeColors } from "@game/shared/trees";
import { describeBlock, INK, jointRect, renderDescriptor, TEXELS, treeInk, type Ink } from "./treeArt";

export interface Composite {
  cells: Ink[];
  width: number; // in texels
  height: number;
  originX: number; // tile coordinate of column 0
  originY: number;
}

const PAD = 1; // a tile of margin, so the silhouette always meets sky

export function composeTree(blocks: readonly TreeBlock[]): Composite {
  if (blocks.length === 0) throw new Error("cannot compose an empty tree");

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const block of blocks) {
    minX = Math.min(minX, block.x);
    minY = Math.min(minY, block.y);
    maxX = Math.max(maxX, block.x);
    maxY = Math.max(maxY, block.y);
  }
  const originX = minX - PAD;
  const originY = minY - PAD;
  const tilesX = maxX - minX + 1 + PAD * 2;
  const tilesY = maxY - minY + 1 + PAD * 2;
  const width = tilesX * TEXELS;
  const height = tilesY * TEXELS;

  const cells: Ink[] = new Array(width * height).fill(".");
  const byPosition = new Map<number, TreeBlock>();
  for (const block of blocks) {
    const key = positionKey(block.x, block.y);
    if (byPosition.has(key)) {
      throw new Error(`duplicate tree block position (${block.x}, ${block.y})`);
    }
    byPosition.set(key, block);
  }
  const at = (x: number, y: number): TreeBlock | null =>
    byPosition.get(positionKey(x, y)) ?? null;

  const put = (tileX: number, tileY: number, tx: number, ty: number, ink: Ink): void => {
    const x = (tileX - originX) * TEXELS + tx;
    const y = (tileY - originY) * TEXELS + ty;
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    cells[y * width + x] = ink;
  };

  const paintBlock = (block: TreeBlock): void => {
    const sprite = renderDescriptor(describeBlock(block, at));
    sprite.forEach((ink, i) => {
      if (ink === ".") return;
      put(block.x, block.y, i % TEXELS, Math.floor(i / TEXELS), ink);
    });
  };

  for (const block of blocks) {
    if (block.kind !== "leaf") paintBlock(block);
  }

  for (const block of blocks) {
    if (block.kind !== "branch" && block.kind !== "root") continue;
    const parent = at(block.parent.x, block.parent.y);
    if (!parent) continue;
    const joint = jointRect(block, parent);
    if (!joint) continue;
    const ink: Ink = block.kind === "root" ? "r" : "w";
    const tileX = (parent.x - originX) * TEXELS;
    const tileY = (parent.y - originY) * TEXELS;
    for (let ty = joint.y0; ty < joint.y1; ty++) {
      for (let tx = joint.x0; tx < joint.x1; tx++) {
        const existing = cells[(tileY + ty) * width + tileX + tx];
        if (existing !== "p" && existing !== "t") put(parent.x, parent.y, tx, ty, ink);
      }
    }
  }

  for (const block of blocks) {
    if (block.kind === "leaf") paintBlock(block);
  }

  roundCanopyCorners(cells, width, height);
  shapeCanopyOutline(cells, width, height, originX * TEXELS, originY * TEXELS);
  applyCanopyRim(cells, width, height);
  return { cells, width, height, originX, originY };
}

export function reachableAir(
  cells: readonly Ink[],
  width: number,
  height: number,
): Uint8Array {
  if (cells.length !== width * height) {
    throw new Error(`${cells.length} cells do not fill a ${width}×${height} image`);
  }

  const reached = new Uint8Array(cells.length);
  const queue: number[] = [];
  const visit = (x: number, y: number): void => {
    const index = y * width + x;
    if (reached[index] || cells[index] !== ".") return;
    reached[index] = 1;
    queue.push(index);
  };

  for (let x = 0; x < width; x++) {
    visit(x, 0);
    visit(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    visit(0, y);
    visit(width - 1, y);
  }

  for (let head = 0; head < queue.length; head++) {
    const index = queue[head]!;
    const x = index % width;
    const y = (index / width) | 0;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) visit(nx, ny);
    }
  }

  return reached;
}

export const MAX_STRAIGHT_RIM = 6;

type PointAt = (line: number, along: number) => readonly [number, number];

function shapeCanopyOutline(
  cells: Ink[],
  width: number,
  height: number,
  worldX: number,
  worldY: number,
): void {
  const sky = reachableAir(cells, width, height);
  const carved = new Set<number>();

  const carveRuns = (
    lines: number,
    length: number,
    pointAt: PointAt,
    outwardX: number,
    outwardY: number,
    inwardX: number,
    inwardY: number,
    salt: number,
  ): void => {
    const facesSky = (x: number, y: number): boolean => {
      if (cells[y * width + x] !== "m") return false;
      const sx = x + outwardX;
      const sy = y + outwardY;
      return sx >= 0 && sx < width && sy >= 0 && sy < height && sky[sy * width + sx] === 1;
    };
    const canCarve = (x: number, y: number): boolean => {
      const ix = x + inwardX;
      const iy = y + inwardY;
      return ix >= 0 && ix < width && iy >= 0 && iy < height && cells[iy * width + ix] === "m";
    };

    for (let line = 0; line < lines; line++) {
      let along = 0;
      while (along < length) {
        while (along < length) {
          const [x, y] = pointAt(line, along);
          if (facesSky(x, y)) break;
          along++;
        }
        const start = along;
        while (along < length) {
          const [x, y] = pointAt(line, along);
          if (!facesSky(x, y)) break;
          along++;
        }
        const end = along;

        let segment = start;
        while (end - segment > MAX_STRAIGHT_RIM) {
          const [hx, hy] = pointAt(line, segment);
          const target = segment + 2 + Math.floor(contourHash(worldX + hx, worldY + hy, salt) * 3);
          let cut = -1;
          for (let distance = 0; distance < MAX_STRAIGHT_RIM; distance++) {
            for (const candidate of distance === 0 ? [target] : [target - distance, target + distance]) {
              if (candidate <= segment || candidate >= Math.min(end, segment + MAX_STRAIGHT_RIM)) continue;
              const [x, y] = pointAt(line, candidate);
              if (canCarve(x, y)) {
                cut = candidate;
                break;
              }
            }
            if (cut !== -1) break;
          }
          if (cut === -1) {
            segment += MAX_STRAIGHT_RIM;
            continue;
          }
          for (const position of [cut - 1, cut, cut + 1]) {
            if (position < start || position >= end) continue;
            const [x, y] = pointAt(line, position);
            if (facesSky(x, y)) carved.add(y * width + x);
          }
          const [x, y] = pointAt(line, cut);
          carved.add((y + inwardY) * width + x + inwardX);
          segment = cut + 2;
        }
      }
    }
  };

  carveRuns(height, width, (y, x) => [x, y], 0, -1, 0, 1, 11);
  carveRuns(height, width, (y, x) => [x, y], 0, 1, 0, -1, 12);
  carveRuns(width, height, (x, y) => [x, y], -1, 0, 1, 0, 13);
  carveRuns(width, height, (x, y) => [x, y], 1, 0, -1, 0, 14);

  for (const index of carved) cells[index] = ".";
}

function roundCanopyCorners(cells: Ink[], width: number, height: number): void {
  const sky = reachableAir(cells, width, height);
  const carve = new Set<number>();
  const at = (x: number, y: number): Ink | null =>
    x < 0 || x >= width || y < 0 || y >= height ? null : cells[y * width + x]!;
  const open = (x: number, y: number): boolean =>
    x >= 0 && x < width && y >= 0 && y < height && sky[y * width + x] === 1;
  const field = (x: number, y: number): boolean => at(x, y) === "m";
  const corners = [
    [[-1, 0], [0, -1]],
    [[1, 0], [0, -1]],
    [[1, 0], [0, 1]],
    [[-1, 0], [0, 1]],
  ] as const;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      for (const [[ax, ay], [bx, by]] of corners) {
        if (
          field(x, y) &&
          open(x + ax, y + ay) &&
          open(x + bx, y + by) &&
          field(x - ax, y - ay) &&
          field(x - bx, y - by) &&
          field(x - ax - bx, y - ay - by)
        ) {
          carve.add(y * width + x);
          carve.add((y - ay) * width + x - ax);
          carve.add((y - by) * width + x - bx);
        }

        if (
          open(x, y) &&
          field(x + ax, y + ay) &&
          field(x + bx, y + by) &&
          field(x + ax + bx, y + ay + by)
        ) {
          carve.add((y + ay) * width + x + ax);
          carve.add((y + by) * width + x + bx);
          carve.add((y + ay + by) * width + x + ax + bx);
        }
      }
    }
  }

  for (const index of carve) cells[index] = ".";
}

function contourHash(x: number, y: number, salt: number): number {
  let value = (x * 374761393 + y * 668265263 + salt * 1274126177) | 0;
  value = Math.imul(value ^ (value >>> 13), 1103515245);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967296;
}

function applyCanopyRim(cells: Ink[], width: number, height: number): void {
  const sky = reachableAir(cells, width, height);
  const exposed: number[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (cells[index] !== "m") continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          if (sky[ny * width + nx]) {
            exposed.push(index);
            dy = dx = 2;
          }
        }
      }
    }
  }

  for (const index of exposed) cells[index] = "M";
}

export const compositeInk = (composite: Composite, colors?: TreeColors): string[] => {
  const palette = colors ? treeInk(colors) : INK;
  return composite.cells.map((ink) => (ink === "." ? "" : palette[ink]));
};
