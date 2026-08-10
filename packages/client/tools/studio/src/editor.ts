import type { Color, Studio } from "./state";
import { spriteImageData } from "./state";

// The editor canvas: zoom/pan viewport over the selected sprite, pointer
// painting, grid + checkerboard. All drawing happens in device pixels so
// sprite pixels land exactly on screen pixels at any DPR.

const ZOOMS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
const TRANSPARENT: Color = { r: 0, g: 0, b: 0, a: 0 };

export class Editor {
  private ctx: CanvasRenderingContext2D;
  private scratch = document.createElement("canvas");
  private scratchCtx: CanvasRenderingContext2D;

  private zoom = 16; // device px per sprite px
  private panX = 0;
  private panY = 0;

  private stroking = false;
  private strokeColor: Color = TRANSPARENT;
  private lastPx: { x: number; y: number } | null = null;
  private panning = false;
  private panStart = { x: 0, y: 0, panX: 0, panY: 0 };
  private spaceHeld = false;
  private raf = 0;

  // copy-study: reference art drawn under the sprite, plus hold-Tab to slam it
  // on top at full opacity. The A/B flip is what exposes errors a side-by-side
  // comparison hides.
  reference: HTMLImageElement | null = null;
  referenceOpacity = 0.5;
  private flipped = false;

  onHover: (pos: { x: number; y: number } | null) => void = () => {};
  onZoomChange: (zoom: number) => void = () => {};

  constructor(
    private canvas: HTMLCanvasElement,
    private studio: Studio,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.scratchCtx = this.scratch.getContext("2d")!;

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();

    studio.on("pixels", () => this.invalidate());
    studio.on("view", () => this.invalidate());
    studio.on("selection", () => this.fit());

    canvas.addEventListener("pointerdown", (e) => this.pointerDown(e));
    canvas.addEventListener("pointermove", (e) => this.pointerMove(e));
    canvas.addEventListener("pointerup", (e) => this.pointerUp(e));
    canvas.addEventListener("pointerleave", () => this.onHover(null));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("wheel", (e) => this.wheel(e), { passive: false });

    window.addEventListener("keydown", (e) => {
      if (isTyping(e)) return;
      if (e.code === "Space") {
        this.spaceHeld = true;
        canvas.style.cursor = "grab";
        e.preventDefault();
      } else if (e.code === "Tab" && this.reference && !this.flipped) {
        this.flipped = true;
        this.invalidate();
        e.preventDefault();
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.spaceHeld = false;
        canvas.style.cursor = "";
      } else if (e.code === "Tab" && this.flipped) {
        this.flipped = false;
        this.invalidate();
      }
    });
  }

  fit(): void {
    const s = this.studio.doc.sprite;
    const target = Math.min((this.canvas.width * 0.7) / s.w, (this.canvas.height * 0.7) / s.h);
    this.zoom = ZOOMS.filter((z) => z <= target).at(-1) ?? ZOOMS[0]!;
    this.panX = Math.round((this.canvas.width - s.w * this.zoom) / 2);
    this.panY = Math.round((this.canvas.height - s.h * this.zoom) / 2);
    this.lastPx = null;
    this.onZoomChange(this.zoom);
    this.invalidate();
  }

  invalidate(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  private resize(): void {
    const parent = this.canvas.parentElement!;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(parent.clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(parent.clientHeight * dpr));
    this.canvas.style.width = `${parent.clientWidth}px`;
    this.canvas.style.height = `${parent.clientHeight}px`;
    this.fit();
  }

  private toDevice(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const dpr = window.devicePixelRatio || 1;
    return { x: e.offsetX * dpr, y: e.offsetY * dpr };
  }

  private toPixel(e: PointerEvent): { x: number; y: number } {
    const d = this.toDevice(e);
    return { x: Math.floor((d.x - this.panX) / this.zoom), y: Math.floor((d.y - this.panY) / this.zoom) };
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const d = this.toDevice(e);
    const dir = e.deltaY < 0 ? 1 : -1;
    const i = ZOOMS.indexOf(this.zoom);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + dir))]!;
    if (next === this.zoom) return;
    // keep the sprite point under the cursor fixed
    this.panX = Math.round(d.x - ((d.x - this.panX) / this.zoom) * next);
    this.panY = Math.round(d.y - ((d.y - this.panY) / this.zoom) * next);
    this.zoom = next;
    this.onZoomChange(this.zoom);
    this.invalidate();
  }

  private pointerDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || this.spaceHeld) {
      this.panning = true;
      const d = this.toDevice(e);
      this.panStart = { x: d.x, y: d.y, panX: this.panX, panY: this.panY };
      this.canvas.style.cursor = "grabbing";
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;

    const p = this.toPixel(e);
    const studio = this.studio;

    if (e.altKey || studio.tool === "picker") {
      const c = studio.doc.pick(p.x, p.y);
      if (c) studio.setColor(c);
      return;
    }
    if (studio.tool === "fill" && e.button === 0) {
      studio.doc.beginStroke();
      studio.doc.fill(p.x, p.y, studio.color);
      studio.doc.endStroke();
      return;
    }

    this.strokeColor = e.button === 2 || studio.tool === "eraser" ? TRANSPARENT : studio.color;
    this.stroking = true;
    studio.doc.beginStroke();
    if (e.shiftKey && this.lastPx) {
      this.line(this.lastPx, p, this.strokeColor);
    } else {
      studio.plot(p.x, p.y, this.strokeColor);
    }
    this.lastPx = p;
  }

  private pointerMove(e: PointerEvent): void {
    if (this.panning) {
      const d = this.toDevice(e);
      this.panX = this.panStart.panX + Math.round(d.x - this.panStart.x);
      this.panY = this.panStart.panY + Math.round(d.y - this.panStart.y);
      this.invalidate();
      return;
    }
    const p = this.toPixel(e);
    const s = this.studio.doc.sprite;
    this.onHover(p.x >= 0 && p.y >= 0 && p.x < s.w && p.y < s.h ? p : null);
    if (!this.stroking) return;
    if (this.lastPx) this.line(this.lastPx, p, this.strokeColor);
    else this.studio.plot(p.x, p.y, this.strokeColor);
    this.lastPx = p;
  }

  private pointerUp(e: PointerEvent): void {
    this.canvas.releasePointerCapture(e.pointerId);
    if (this.panning) {
      this.panning = false;
      this.canvas.style.cursor = this.spaceHeld ? "grab" : "";
      return;
    }
    if (this.stroking) {
      this.stroking = false;
      this.studio.doc.endStroke();
    }
  }

  private line(from: { x: number; y: number }, to: { x: number; y: number }, c: Color): void {
    let { x: x0, y: y0 } = from;
    const { x: x1, y: y1 } = to;
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.studio.plot(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  private draw(): void {
    const { ctx, canvas, zoom, panX, panY } = this;
    const s = this.studio.doc.sprite;
    const w = s.w * zoom, h = s.h * zoom;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;

    // checkerboard under the sprite only
    const cell = 8;
    ctx.save();
    ctx.beginPath();
    ctx.rect(panX, panY, w, h);
    ctx.clip();
    ctx.fillStyle = "#1c2231";
    ctx.fillRect(panX, panY, w, h);
    ctx.fillStyle = "#141927";
    for (let cy = 0; cy * cell < h; cy++) {
      for (let cx = cy & 1; cx * cell < w; cx += 2) {
        ctx.fillRect(panX + cx * cell, panY + cy * cell, cell, cell);
      }
    }
    ctx.restore();

    // reference underlay, stretched to the sprite's box so proportions match
    if (this.reference && !this.flipped) {
      ctx.save();
      ctx.globalAlpha = this.referenceOpacity;
      ctx.drawImage(this.reference, panX, panY, w, h);
      ctx.restore();
    }

    // sprite pixels via a 1:1 scratch canvas
    if (this.scratch.width !== s.w || this.scratch.height !== s.h) {
      this.scratch.width = s.w;
      this.scratch.height = s.h;
    }
    this.scratchCtx.clearRect(0, 0, s.w, s.h);
    this.scratchCtx.putImageData(spriteImageData(s, this.studio.valueView), 0, 0);
    ctx.drawImage(this.scratch, panX, panY, w, h);

    if (this.reference && this.flipped) ctx.drawImage(this.reference, panX, panY, w, h);

    // grid
    if (zoom >= 8) {
      ctx.strokeStyle = "rgba(255,255,255,0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < s.w; x++) {
        ctx.moveTo(panX + x * zoom + 0.5, panY);
        ctx.lineTo(panX + x * zoom + 0.5, panY + h);
      }
      for (let y = 1; y < s.h; y++) {
        ctx.moveTo(panX, panY + y * zoom + 0.5);
        ctx.lineTo(panX + w, panY + y * zoom + 0.5);
      }
      ctx.stroke();

      // tile boundaries for multi-tile sprites
      const t = this.studio.doc.tilePx;
      if (s.w > t || s.h > t) {
        ctx.strokeStyle = "rgba(255,207,92,0.25)";
        ctx.beginPath();
        for (let x = t; x < s.w; x += t) {
          ctx.moveTo(panX + x * zoom + 0.5, panY);
          ctx.lineTo(panX + x * zoom + 0.5, panY + h);
        }
        for (let y = t; y < s.h; y += t) {
          ctx.moveTo(panX, panY + y * zoom + 0.5);
          ctx.lineTo(panX + w, panY + y * zoom + 0.5);
        }
        ctx.stroke();
      }
    }

    // mirror axis
    if (this.studio.mirrorX) {
      ctx.strokeStyle = "rgba(107,200,107,0.5)";
      ctx.setLineDash([zoom / 2, zoom / 2]);
      ctx.beginPath();
      ctx.moveTo(panX + (s.w / 2) * zoom + 0.5, panY);
      ctx.lineTo(panX + (s.w / 2) * zoom + 0.5, panY + h);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // border
    ctx.strokeStyle = "#2b3450";
    ctx.strokeRect(panX - 0.5, panY - 0.5, w + 1, h + 1);
  }
}

export function isTyping(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable;
}
