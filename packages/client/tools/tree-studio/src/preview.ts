import type { TreeBlock, TreeSpecies } from "@game/shared/trees";
import { composeTree, compositeInk } from "../../../src/content/trees/treeComposite";
import type { PreviewFrame } from "./previewModel";

export class TreePreview {
  private frame: PreviewFrame | null = null;
  private species: TreeSpecies | null = null;
  private scale = 4;
  private panX = 0;
  private panY = 0;
  private structure = false;
  private dragging: { x: number; y: number } | null = null;
  private hovered: TreeBlock | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private status: (message: string) => void,
  ) {
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.scale = Math.max(1, Math.min(16, this.scale * (event.deltaY < 0 ? 1.2 : 0.8)));
      this.draw();
    }, { passive: false });
    canvas.addEventListener("pointerdown", (event) => {
      this.dragging = { x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", (event) => this.pointerMove(event));
    canvas.addEventListener("pointerup", () => this.dragging = null);
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  show(frame: PreviewFrame, species: TreeSpecies, structure: boolean): void {
    this.frame = frame;
    this.species = species;
    this.structure = structure;
    this.draw();
  }

  fit(): void {
    if (!this.frame) return;
    const composite = composeTree(this.frame.tree.blocks);
    const rect = this.canvas.getBoundingClientRect();
    this.scale = Math.max(1, Math.floor(Math.min(
      (rect.width - 80) / composite.width,
      (rect.height - 100) / composite.height,
    )));
    this.panX = 0;
    this.panY = 0;
    this.draw();
  }

  private pointerMove(event: PointerEvent): void {
    if (this.dragging) {
      this.panX += event.clientX - this.dragging.x;
      this.panY += event.clientY - this.dragging.y;
      this.dragging = { x: event.clientX, y: event.clientY };
      this.draw();
      return;
    }
    if (!this.frame) return;
    const point = this.canvasPoint(event);
    const transform = this.transform();
    const x = Math.floor((point.x - transform.x) / (transform.scale * 8)) + transform.originX;
    const y = Math.floor((point.y - transform.y) / (transform.scale * 8)) + transform.originY;
    this.hovered = this.frame.tree.blocks.find((block) => block.x === x && block.y === y) ?? null;
    if (!this.hovered) return this.status("isolated flat-ground preview · drag to pan · wheel to zoom");
    const details = Object.entries(this.hovered).map(([key, value]) =>
      `${key}=${typeof value === "object" ? JSON.stringify(value) : value}`).join(" · ");
    this.status(details);
  }

  private draw(): void {
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("tree preview canvas has no 2D context");
    const rect = this.canvas.getBoundingClientRect();
    const ratio = devicePixelRatio;
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.imageSmoothingEnabled = false;
    context.fillStyle = "#081013";
    context.fillRect(0, 0, rect.width, rect.height);
    this.drawGrid(context, rect.width, rect.height);
    if (!this.frame || !this.species) return;

    const composite = composeTree(this.frame.tree.blocks);
    const colors = this.structure
      ? structureInk(composite, this.frame.tree.blocks)
      : compositeInk(composite, this.species.colors);
    const transform = this.transform(composite.width, composite.height);
    context.fillStyle = "#11130e";
    const groundY = transform.y + (-composite.originY + 1) * 8 * transform.scale;
    context.fillRect(0, groundY, rect.width, rect.height - groundY);
    for (let y = 0; y < composite.height; y++) {
      for (let x = 0; x < composite.width; x++) {
        const color = colors[y * composite.width + x];
        if (!color) continue;
        context.fillStyle = color;
        context.fillRect(
          Math.round(transform.x + x * transform.scale),
          Math.round(transform.y + y * transform.scale),
          Math.ceil(transform.scale), Math.ceil(transform.scale),
        );
      }
    }
    context.strokeStyle = "rgba(255,196,82,.42)";
    context.beginPath(); context.moveTo(0, groundY + .5); context.lineTo(rect.width, groundY + .5); context.stroke();
  }

  private transform(width = 0, height = 0): { x: number; y: number; scale: number; originX: number; originY: number } {
    const rect = this.canvas.getBoundingClientRect();
    const composite = this.frame ? composeTree(this.frame.tree.blocks) : { originX: 0, originY: 0 };
    return {
      x: (rect.width - width * this.scale) / 2 + this.panX,
      y: (rect.height - height * this.scale) / 2 + this.panY,
      scale: this.scale, originX: composite.originX, originY: composite.originY,
    };
  }

  private drawGrid(context: CanvasRenderingContext2D, width: number, height: number): void {
    context.strokeStyle = "rgba(137,177,154,.045)";
    context.lineWidth = 1;
    for (let x = 0; x < width; x += 32) { context.beginPath(); context.moveTo(x + .5, 0); context.lineTo(x + .5, height); context.stroke(); }
    for (let y = 0; y < height; y += 32) { context.beginPath(); context.moveTo(0, y + .5); context.lineTo(width, y + .5); context.stroke(); }
  }

  private canvasPoint(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
}

function structureInk(
  composite: ReturnType<typeof composeTree>,
  blocks: readonly TreeBlock[],
): string[] {
  const colors: Record<TreeBlock["kind"], string> = {
    seed: "#f8cf63", wood: "#f08a4b", branch: "#dc6469", leaf: "#73d49a", root: "#71a8d8",
  };
  const output = composite.cells.map(() => "");
  for (const block of blocks) {
    const left = (block.x - composite.originX) * 8;
    const top = (block.y - composite.originY) * 8;
    for (let y = top; y < top + 8; y++) for (let x = left; x < left + 8; x++) {
      const index = y * composite.width + x;
      if (composite.cells[index] !== ".") output[index] = colors[block.kind];
    }
  }
  return output;
}
