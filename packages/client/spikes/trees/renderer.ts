import { TEXELS, type Sprite, type SpriteLibrary } from "./sprites";
import { describeBlock } from "./treeArt";
import { composeTree } from "./treeComposite";
import { TILE, tileAt, type GridWorld } from "./world";
import type { Tree, TreeBlock } from "./tree";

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
    if (this.classicTrees) {
      this.drawClassicTrees(blocks, left, top);
      return;
    }

    if (blocks.size === 0) return;

    if (this.camera.tilePx < SPRITE_MIN_PX) {
      for (const block of blocks.values()) {
        const rect = this.tileRect(block.x, block.y, left, top);
        if (this.visible(rect)) {
          this.blit(this.sprites.forDescriptor(describeBlock(block, at)), rect);
        }
      }
      return;
    }

    const composite = composeTree([...blocks.values()]);
    const rect = this.tileSpanRect(
      composite.originX,
      composite.originY,
      composite.width / TEXELS,
      composite.height / TEXELS,
      left,
      top,
    );
    if (this.visible(rect)) this.blit(this.sprites.forComposite(composite), rect);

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
      context.fillStyle = block.kind === "branch"
        ? "#b0794e"
        : block.kind === "root"
          ? "#6d4530"
          : "#9a6846";
      if (block.kind !== "wood" && block.direction.x !== 0) {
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
    return this.tileSpanRect(x, y, 1, 1, left, top);
  }

  private tileSpanRect(
    x: number,
    y: number,
    width: number,
    height: number,
    left: number,
    top: number,
  ): ScreenRect {
    const sx = Math.floor((x - left) * this.camera.tilePx);
    const sy = Math.floor((y - top) * this.camera.tilePx);
    return {
      sx,
      sy,
      sw: Math.floor((x + width - left) * this.camera.tilePx) - sx,
      sh: Math.floor((y + height - top) * this.camera.tilePx) - sy,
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
