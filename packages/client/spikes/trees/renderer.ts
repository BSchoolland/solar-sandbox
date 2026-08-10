import {
  BARK,
  branchWidthPx,
  LEAF_NEIGHBOR,
  TEXELS,
  woodWidthPx,
  type BranchAxis,
  type Sprite,
  type SpriteLibrary,
} from "./sprites";
import { TILE, tileAt, type GridWorld } from "./world";
import type { BranchBlock, Tree, TreeBlock } from "./tree";

// The game's near-surface day sky (warpPass daySky), altitude → horizon.
const SKY_TOP = "#4d8ceb";
const SKY_HORIZON = "#9eccff";

// Below this many pixels per tile, sprites collapse to their average color —
// the same far-zoom LOD the real renderer plans (merged color bands).
const SPRITE_MIN_PX = 5;

export interface Camera {
  x: number;
  y: number;
  tilePx: number;
}

export interface GridPosition {
  x: number;
  y: number;
}

interface ScreenRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export class GridRenderer {
  readonly camera: Camera;
  debugOverlay = false;
  classicTrees = false;

  private readonly context: CanvasRenderingContext2D;
  private readonly surfaceRow: number;
  private width = 0;
  private height = 0;
  private pixelRatio = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly world: GridWorld,
    private readonly trees: readonly Tree[],
    private readonly sprites: SpriteLibrary,
  ) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is unavailable");

    this.context = context;
    this.camera = {
      x: world.width / 2,
      y: world.height / 2,
      tilePx: 16,
    };

    let surface = world.height;
    for (let y = 0; y < world.height; y++) {
      if (tileAt(world, 0, y) !== TILE.AIR) {
        surface = y;
        break;
      }
    }
    this.surfaceRow = surface;
  }

  resize(): void {
    const bounds = this.canvas.getBoundingClientRect();
    this.pixelRatio = window.devicePixelRatio;
    this.width = bounds.width;
    this.height = bounds.height;
    this.canvas.width = Math.round(bounds.width * this.pixelRatio);
    this.canvas.height = Math.round(bounds.height * this.pixelRatio);
    this.draw();
  }

  frameWorld(): void {
    const padding = 32;
    this.camera.x = this.world.width / 2;
    this.camera.y = this.world.height / 2;
    this.camera.tilePx = Math.max(
      2,
      Math.min(
        (this.width - padding * 2) / this.world.width,
        (this.height - padding * 2) / this.world.height,
      ),
    );
    this.draw();
  }

  pan(screenDx: number, screenDy: number): void {
    this.camera.x -= screenDx / this.camera.tilePx;
    this.camera.y -= screenDy / this.camera.tilePx;
    this.draw();
  }

  zoomAt(screenX: number, screenY: number, factor: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.camera.tilePx = Math.min(96, Math.max(2, this.camera.tilePx * factor));
    const after = this.screenToWorld(screenX, screenY);
    this.camera.x += before.x - after.x;
    this.camera.y += before.y - after.y;
    this.draw();
  }

  tileAtScreen(screenX: number, screenY: number): GridPosition | null {
    const point = this.screenToWorld(screenX, screenY);
    const x = Math.floor(point.x);
    const y = Math.floor(point.y);

    if (x < 0 || x >= this.world.width || y < 0 || y >= this.world.height) return null;
    return { x, y };
  }

  draw(hovered: GridPosition | null = null): void {
    const context = this.context;
    context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    context.imageSmoothingEnabled = false;
    this.drawSky();

    const left = this.camera.x - this.width / (2 * this.camera.tilePx);
    const top = this.camera.y - this.height / (2 * this.camera.tilePx);
    const minX = Math.max(0, Math.floor(left));
    const minY = Math.max(0, Math.floor(top));
    const maxX = Math.min(this.world.width, Math.ceil(left + this.width / this.camera.tilePx));
    const maxY = Math.min(this.world.height, Math.ceil(top + this.height / this.camera.tilePx));

    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        const tile = tileAt(this.world, x, y);
        if (tile === TILE.AIR) continue;
        this.blit(this.sprites.terrain(tile, x, y), this.tileRect(x, y, left, top));
      }
    }

    this.drawTrees(left, top);

    const worldLeft = -left * this.camera.tilePx;
    const worldTop = -top * this.camera.tilePx;
    const worldWidth = this.world.width * this.camera.tilePx;
    const worldHeight = this.world.height * this.camera.tilePx;

    if (this.debugOverlay && this.camera.tilePx >= 8) {
      context.beginPath();
      for (let x = minX; x <= maxX; x++) {
        const screenX = Math.round((x - left) * this.camera.tilePx) + 0.5;
        context.moveTo(screenX, Math.max(0, worldTop));
        context.lineTo(screenX, Math.min(this.height, worldTop + worldHeight));
      }
      for (let y = minY; y <= maxY; y++) {
        const screenY = Math.round((y - top) * this.camera.tilePx) + 0.5;
        context.moveTo(Math.max(0, worldLeft), screenY);
        context.lineTo(Math.min(this.width, worldLeft + worldWidth), screenY);
      }
      context.strokeStyle = "#080b1240";
      context.lineWidth = 1;
      context.stroke();
    }

    context.strokeStyle = "#d3ddf055";
    context.lineWidth = 1;
    context.strokeRect(
      Math.round(worldLeft) + 0.5,
      Math.round(worldTop) + 0.5,
      Math.round(worldWidth),
      Math.round(worldHeight),
    );

    if (hovered) {
      context.strokeStyle = "#ffcf5c";
      context.lineWidth = 2;
      context.strokeRect(
        (hovered.x - left) * this.camera.tilePx + 1,
        (hovered.y - top) * this.camera.tilePx + 1,
        this.camera.tilePx - 2,
        this.camera.tilePx - 2,
      );
    }
  }

  private drawSky(): void {
    const context = this.context;
    const top = this.camera.y - this.height / (2 * this.camera.tilePx);
    const worldTop = (0 - top) * this.camera.tilePx;
    const horizon = (this.surfaceRow - top) * this.camera.tilePx;
    const sky = context.createLinearGradient(0, worldTop, 0, horizon);
    sky.addColorStop(0, SKY_TOP);
    sky.addColorStop(1, SKY_HORIZON);
    context.fillStyle = sky;
    context.fillRect(0, 0, this.width, this.height);
  }

  private drawTrees(left: number, top: number): void {
    const width = this.world.width;
    const blocks = new Map<number, TreeBlock>();
    for (const tree of this.trees) {
      for (const block of tree.blocks) blocks.set(block.y * width + block.x, block);
    }
    const at = (x: number, y: number): TreeBlock | null =>
      x >= 0 && x < width && y >= 0 && y < this.world.height
        ? blocks.get(y * width + x) ?? null
        : null;
    const structuralAt = (x: number, y: number): boolean => {
      const block = at(x, y);
      return block !== null && (block.kind === "wood" || block.kind === "branch");
    };
    const leafMask = (x: number, y: number, sides: readonly [number, number, number][]): number => {
      let mask = 0;
      for (const [dx, dy, bit] of sides) {
        if (at(x + dx, y + dy)?.kind === "leaf") mask |= bit;
      }
      return mask;
    };

    if (this.classicTrees) {
      this.drawClassicTrees(blocks, left, top);
      return;
    }

    for (const block of blocks.values()) {
      if (block.kind === "leaf") continue;
      const rect = this.tileRect(block.x, block.y, left, top);
      if (!this.visible(rect)) continue;

      if (block.kind === "seed") {
        this.blit(this.sprites.seed(), rect);
        continue;
      }

      if (block.kind === "wood") {
        let parentThickness: number | null = null;
        if (block.parent) {
          const parent = at(block.parent.x, block.parent.y);
          if (parent?.kind !== "wood") throw new Error("trunk parent must be wood");
          parentThickness = parent.thickness;
        }
        const cap = at(block.x, block.y - 1)?.kind !== "wood";
        const spill = leafMask(block.x, block.y, [
          [-1, 0, LEAF_NEIGHBOR.left],
          [1, 0, LEAF_NEIGHBOR.right],
        ]);
        this.blit(
          this.sprites.wood(block.thickness, parentThickness, cap, spill, block.x, block.y),
          rect,
        );
        continue;
      }

      const axis: BranchAxis = block.direction.x !== 0 ? "horizontal" : "vertical";
      const front: -1 | 1 = block.direction.x + block.direction.y === 1 ? 1 : -1;
      const tip = !structuralAt(block.x + block.direction.x, block.y + block.direction.y);
      const spill = axis === "horizontal"
        ? leafMask(block.x, block.y, [[0, -1, LEAF_NEIGHBOR.up], [0, 1, LEAF_NEIGHBOR.down]])
        : leafMask(block.x, block.y, [[-1, 0, LEAF_NEIGHBOR.left], [1, 0, LEAF_NEIGHBOR.right]]);
      this.blit(
        this.sprites.branch(axis, block.thickness, front, tip, spill, block.x, block.y),
        rect,
      );
      this.drawJoint(block, at, left, top);
    }

    for (const block of blocks.values()) {
      if (block.kind !== "leaf") continue;
      const rect = this.tileRect(block.x, block.y, left, top);
      if (!this.visible(rect)) continue;

      // A neighbor counts as canopy if it is a leaf, or bark showing this
      // leaf its flank — that side gets foliage spill, so the two merge.
      // Bark met end-on (a trunk cap, a branch tip) is a hug instead: full
      // extent but outlined.
      let canopy = 0;
      let wood = 0;
      for (const [dx, dy, bit] of [
        [0, -1, LEAF_NEIGHBOR.up],
        [1, 0, LEAF_NEIGHBOR.right],
        [0, 1, LEAF_NEIGHBOR.down],
        [-1, 0, LEAF_NEIGHBOR.left],
      ] as const) {
        const neighbor = at(block.x + dx, block.y + dy);
        if (neighbor === null || neighbor.kind === "seed") continue;
        const flank = neighbor.kind === "leaf" ||
          (neighbor.kind === "wood" && dy === 0) ||
          (neighbor.kind === "branch" &&
            (neighbor.direction.x !== 0 ? dx === 0 : dy === 0));
        if (flank) canopy |= bit;
        else wood |= bit;
      }
      this.blit(this.sprites.leaf(block.growthStage, canopy, wood, block.x, block.y), rect);
    }

    if (this.debugOverlay && this.camera.tilePx >= 20) this.drawLabels(blocks, left, top);
  }

  private drawClassicTrees(
    blocks: ReadonlyMap<number, TreeBlock>,
    left: number,
    top: number,
  ): void {
    const context = this.context;
    for (const block of blocks.values()) {
      const rect = this.tileRect(block.x, block.y, left, top);
      if (!this.visible(rect)) continue;
      const tileSize = Math.min(rect.sw, rect.sh);

      if (block.kind === "seed") {
        context.fillStyle = "#bddb63";
        context.beginPath();
        context.arc(
          rect.sx + rect.sw / 2,
          rect.sy + rect.sh / 2,
          Math.max(2, tileSize * 0.24),
          0,
          Math.PI * 2,
        );
        context.fill();
        continue;
      }

      if (block.kind === "leaf") {
        const size = tileSize * Math.min(0.92, 0.32 + block.growthStage * 0.1);
        context.fillStyle = "#5f984f";
        context.fillRect(
          rect.sx + (rect.sw - size) / 2,
          rect.sy + (rect.sh - size) / 2,
          size,
          size,
        );
        continue;
      }

      const thickness = tileSize * Math.min(0.9, 0.22 + block.thickness * 0.11);
      context.fillStyle = block.kind === "branch" ? "#b0794e" : "#9a6846";
      if (block.kind === "branch" && block.direction.x !== 0) {
        context.fillRect(
          rect.sx,
          rect.sy + (rect.sh - thickness) / 2,
          rect.sw,
          thickness,
        );
      } else {
        context.fillRect(
          rect.sx + (rect.sw - thickness) / 2,
          rect.sy,
          thickness,
          rect.sh,
        );
      }
    }

    if (this.camera.tilePx >= 20) this.drawLabels(blocks, left, top);
  }

  // A branch sprite spans its whole tile along the growth axis, but the bark
  // it grows out of is narrower than its own tile — fill that junction gap
  // inside the parent's tile so limbs visibly attach.
  private drawJoint(
    block: BranchBlock,
    at: (x: number, y: number) => TreeBlock | null,
    left: number,
    top: number,
  ): void {
    if (this.camera.tilePx < SPRITE_MIN_PX) return;
    const parent = at(block.parent.x, block.parent.y);
    if (parent === null || (parent.kind !== "wood" && parent.kind !== "branch")) {
      throw new Error("branch parent must be structural");
    }

    const crossWidth = branchWidthPx(block.thickness);
    const c0 = (TEXELS - crossWidth) >> 1;
    let x0: number, x1: number, y0: number, y1: number;
    if (block.direction.x !== 0) {
      if (parent.kind === "branch" && parent.direction.x !== 0) return; // inline: bars already meet
      const barkWidth =
        parent.kind === "wood" ? woodWidthPx(parent.thickness) : branchWidthPx(parent.thickness);
      const b0 = (TEXELS - barkWidth) >> 1;
      x0 = block.direction.x === 1 ? b0 + barkWidth : 0;
      x1 = block.direction.x === 1 ? TEXELS : b0;
      y0 = c0;
      y1 = c0 + crossWidth;
    } else {
      if (parent.kind === "wood") return; // the trunk already spans its tile top to bottom
      if (parent.direction.y !== 0) return; // inline: bars already meet
      const barkWidth = branchWidthPx(parent.thickness);
      const b0 = (TEXELS - barkWidth) >> 1;
      y0 = block.direction.y === 1 ? b0 + barkWidth : 0;
      y1 = block.direction.y === 1 ? TEXELS : b0;
      x0 = c0;
      x1 = c0 + crossWidth;
    }
    if (x1 <= x0 || y1 <= y0) return;

    const rect = this.tileRect(parent.x, parent.y, left, top);
    const px = (v: number): number => rect.sx + (rect.sw * v) / TEXELS;
    const py = (v: number): number => rect.sy + (rect.sh * v) / TEXELS;
    const context = this.context;
    context.fillStyle = BARK.base;
    context.fillRect(px(x0), py(y0), px(x1) - px(x0), py(y1) - py(y0));

    context.fillStyle = BARK.edge;
    if (block.direction.x !== 0) {
      context.fillRect(px(x0), py(y0), px(x1) - px(x0), rect.sh / TEXELS);
      context.fillRect(px(x0), py(y1 - 1), px(x1) - px(x0), rect.sh / TEXELS);
    } else {
      context.fillRect(px(x0), py(y0), rect.sw / TEXELS, py(y1) - py(y0));
      context.fillRect(px(x1 - 1), py(y0), rect.sw / TEXELS, py(y1) - py(y0));
    }
  }

  private drawLabels(blocks: ReadonlyMap<number, TreeBlock>, left: number, top: number): void {
    const context = this.context;
    context.font = `${Math.max(9, this.camera.tilePx * 0.32)}px monospace`;
    context.textAlign = "center";
    context.textBaseline = "middle";

    for (const block of blocks.values()) {
      if (block.kind === "seed") continue;
      const rect = this.tileRect(block.x, block.y, left, top);
      if (!this.visible(rect)) continue;
      context.fillStyle = block.kind === "leaf" ? "#e2f4be" : "#f5dfba";
      context.fillText(
        String(block.kind === "leaf" ? block.growthStage : block.thickness),
        rect.sx + rect.sw / 2,
        rect.sy + rect.sh / 2,
      );
    }
  }

  // Integer screen edges shared between neighbors, so scaled sprites never
  // leave seams at fractional zoom.
  private tileRect(x: number, y: number, left: number, top: number): ScreenRect {
    const sx = Math.floor((x - left) * this.camera.tilePx);
    const sy = Math.floor((y - top) * this.camera.tilePx);
    return {
      sx,
      sy,
      sw: Math.floor((x + 1 - left) * this.camera.tilePx) - sx,
      sh: Math.floor((y + 1 - top) * this.camera.tilePx) - sy,
    };
  }

  private visible(rect: ScreenRect): boolean {
    return rect.sx < this.width && rect.sx + rect.sw > 0 &&
      rect.sy < this.height && rect.sy + rect.sh > 0;
  }

  private blit(sprite: Sprite, rect: ScreenRect): void {
    if (this.camera.tilePx < SPRITE_MIN_PX) {
      this.context.fillStyle = sprite.average;
      this.context.fillRect(rect.sx, rect.sy, rect.sw, rect.sh);
    } else {
      this.context.drawImage(sprite.canvas, rect.sx, rect.sy, rect.sw, rect.sh);
    }
  }

  private screenToWorld(screenX: number, screenY: number): GridPosition {
    return {
      x: this.camera.x + (screenX - this.width / 2) / this.camera.tilePx,
      y: this.camera.y + (screenY - this.height / 2) / this.camera.tilePx,
    };
  }
}
