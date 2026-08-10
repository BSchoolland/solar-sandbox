import { nearest, type Palette } from "./palettes";

export interface Sprite {
  name: string;
  w: number;
  h: number;
  data: Uint8Array<ArrayBuffer>; // RGBA, straight (not premultiplied)
}

// Rec.709 luminance: the "squint test" as a pixel op — hue thrown away so
// only lightness structure remains.
export function spriteImageData(s: Sprite, valueOnly = false): ImageData {
  if (!valueOnly)
    return new ImageData(new Uint8ClampedArray(s.data.buffer, s.data.byteOffset, s.data.length), s.w, s.h);
  const gray = new Uint8ClampedArray(s.data.length);
  for (let i = 0; i < s.data.length; i += 4) {
    const v = (0.2126 * s.data[i]! + 0.7152 * s.data[i + 1]! + 0.0722 * s.data[i + 2]!) | 0;
    gray[i] = gray[i + 1] = gray[i + 2] = v;
    gray[i + 3] = s.data[i + 3]!;
  }
  return new ImageData(gray, s.w, s.h);
}

export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

export type Tool = "pencil" | "eraser" | "fill" | "picker";

// "atlas" edits the game's real sprite sheet; "practice" is a scratch
// workspace that never touches atlas.{png,json}.
export type Mode = "atlas" | "practice";

// What the game requires of the atlas, served from the block registry. The
// atlas document enforces it; practice is unconstrained.
export interface Manifest {
  blockGroups: string[];
  entitySprites: string[];
}

export const EMPTY_MANIFEST: Manifest = { blockGroups: [], entitySprites: [] };

export const isVariantOf = (spriteName: string, group: string): boolean =>
  spriteName.startsWith(`${group}.`) && /^\d+$/.test(spriteName.slice(group.length + 1));

// A document event means the art changed and would be lost unsaved; a session
// event means only the editing session around it did — "view" in particular is
// "redraw, the pixels are the same".
export type DocumentEvent = "sprites" | "selection" | "pixels" | "dirty";
export type SessionEvent = "document" | "tool" | "color" | "palette" | "view";
export type StudioEvent = DocumentEvent | SessionEvent;

interface UndoState {
  undo: Uint8Array<ArrayBuffer>[];
  redo: Uint8Array<ArrayBuffer>[];
}

const UNDO_LIMIT = 200;

// One editable set of sprites: the atlas, or the practice folder. Both stay
// loaded at once, each with its own selection, undo history and dirty flag.
export class SpriteDocument {
  selected = 0;
  dirty = false;

  private history = new Map<Sprite, UndoState>();
  private strokeSnapshot: Uint8Array<ArrayBuffer> | null = null;

  constructor(
    readonly mode: Mode,
    readonly tilePx: number,
    readonly sprites: Sprite[],
    private emit: (event: DocumentEvent) => void,
    readonly manifest: Manifest = EMPTY_MANIFEST,
  ) {}

  // sprites this document may not be left without
  private requiredBy(name: string): string | null {
    if (this.manifest.entitySprites.includes(name)) return `the game reads "${name}" by name`;
    const group = this.manifest.blockGroups.find((g) => isVariantOf(name, g));
    if (group && this.sprites.filter((s) => isVariantOf(s.name, group)).length === 1)
      return `block "${group}" would have no art left`;
    return null;
  }

  get sprite(): Sprite {
    const s = this.sprites[this.selected];
    if (!s) throw new Error(`no sprite at index ${this.selected}`);
    return s;
  }

  select(index: number): void {
    if (index === this.selected || index < 0 || index >= this.sprites.length) return;
    this.selected = index;
    this.emit("selection");
  }

  setDirty(dirty: boolean): void {
    if (this.dirty === dirty) return;
    this.dirty = dirty;
    this.emit("dirty");
  }

  // ---- painting (all mutation of sprite pixels goes through here) ----

  beginStroke(): void {
    this.strokeSnapshot = this.sprite.data.slice();
  }

  endStroke(): void {
    const before = this.strokeSnapshot;
    this.strokeSnapshot = null;
    if (!before) return;
    const s = this.sprite;
    if (before.every((v, i) => v === s.data[i])) return;
    const h = this.historyFor(s);
    h.undo.push(before);
    if (h.undo.length > UNDO_LIMIT) h.undo.shift();
    h.redo.length = 0;
    this.setDirty(true);
  }

  plot(x: number, y: number, c: Color): void {
    const s = this.sprite;
    if (x < 0 || y < 0 || x >= s.w || y >= s.h) return;
    const i = (y * s.w + x) * 4;
    s.data[i] = c.r;
    s.data[i + 1] = c.g;
    s.data[i + 2] = c.b;
    s.data[i + 3] = c.a;
    this.emit("pixels");
  }

  fill(x: number, y: number, c: Color): void {
    const s = this.sprite;
    if (x < 0 || y < 0 || x >= s.w || y >= s.h) return;
    const idx = (y * s.w + x) * 4;
    const target = s.data.slice(idx, idx + 4);
    const replacement = [c.r, c.g, c.b, c.a];
    if (target.every((v, i) => v === replacement[i])) return;
    const stack = [[x, y]] as [number, number][];
    while (stack.length > 0) {
      const [px, py] = stack.pop()!;
      if (px < 0 || py < 0 || px >= s.w || py >= s.h) continue;
      const i = (py * s.w + px) * 4;
      if (s.data[i] !== target[0] || s.data[i + 1] !== target[1] || s.data[i + 2] !== target[2] || s.data[i + 3] !== target[3])
        continue;
      s.data[i] = c.r;
      s.data[i + 1] = c.g;
      s.data[i + 2] = c.b;
      s.data[i + 3] = c.a;
      stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
    }
    this.emit("pixels");
  }

  pick(x: number, y: number): Color | null {
    const s = this.sprite;
    if (x < 0 || y < 0 || x >= s.w || y >= s.h) return null;
    const i = (y * s.w + x) * 4;
    return { r: s.data[i]!, g: s.data[i + 1]!, b: s.data[i + 2]!, a: s.data[i + 3]! };
  }

  undo(): void {
    const h = this.historyFor(this.sprite);
    const prev = h.undo.pop();
    if (!prev) return;
    h.redo.push(this.sprite.data.slice());
    this.sprite.data.set(prev);
    this.setDirty(true);
    this.emit("pixels");
  }

  redo(): void {
    const h = this.historyFor(this.sprite);
    const next = h.redo.pop();
    if (!next) return;
    h.undo.push(this.sprite.data.slice());
    this.sprite.data.set(next);
    this.setDirty(true);
    this.emit("pixels");
  }

  // ---- structural ops (not undoable; sidebar confirms destructive ones) ----

  addSprite(name: string, w: number, h: number, data?: Uint8Array<ArrayBuffer>, afterIndex?: number): void {
    if (this.sprites.some((s) => s.name === name)) throw new Error(`sprite ${name} already exists`);
    const sprite: Sprite = { name, w, h, data: data ?? new Uint8Array(w * h * 4) };
    const at = afterIndex !== undefined ? afterIndex + 1 : this.sprites.length;
    this.sprites.splice(at, 0, sprite);
    this.selected = at;
    this.setDirty(true);
    this.emit("sprites");
    this.emit("selection");
  }

  deleteSelected(): void {
    if (this.sprites.length <= 1) throw new Error("refusing to delete the last sprite");
    const required = this.requiredBy(this.sprite.name);
    if (required) throw new Error(`cannot delete ${this.sprite.name}: ${required}`);
    const [removed] = this.sprites.splice(this.selected, 1);
    if (removed) this.history.delete(removed);
    this.selected = Math.min(this.selected, this.sprites.length - 1);
    this.setDirty(true);
    this.emit("sprites");
    this.emit("selection");
  }

  rename(name: string): void {
    if (name === this.sprite.name) return;
    if (this.sprites.some((s) => s.name === name)) throw new Error(`sprite ${name} already exists`);
    const required = this.requiredBy(this.sprite.name);
    if (required) throw new Error(`cannot rename ${this.sprite.name}: ${required}`);
    this.sprite.name = name;
    this.setDirty(true);
    this.emit("sprites");
  }

  replacePixels(w: number, h: number, data: Uint8Array<ArrayBuffer>): void {
    const s = this.sprite;
    this.beginStroke();
    if (s.w === w && s.h === h) {
      s.data.set(data);
      this.endStroke();
    } else {
      // size change resets this sprite's history (snapshots would be the wrong size)
      s.w = w;
      s.h = h;
      s.data = data;
      this.strokeSnapshot = null;
      this.history.delete(s);
      this.setDirty(true);
    }
    this.emit("pixels");
    this.emit("selection"); // size may have changed; listeners refit
  }

  private historyFor(s: Sprite): UndoState {
    let h = this.history.get(s);
    if (!h) this.history.set(s, (h = { undo: [], redo: [] }));
    return h;
  }
}

// The editing session: which document is active, plus the preferences that
// outlive any one of them.
export class Studio {
  tool: Tool = "pencil";
  color: Color = { r: 255, g: 207, b: 92, a: 255 };
  mirrorX = false;
  valueView = false;
  palette: Palette | null = null;
  paletteLock = true;

  private documents = new Map<Mode, SpriteDocument>();
  private active: SpriteDocument;
  private listeners = new Map<StudioEvent, Set<() => void>>();

  constructor(
    mode: Mode,
    tilePx: number,
    sprites: Sprite[],
    readonly manifest: Manifest = EMPTY_MANIFEST,
  ) {
    this.active = this.create(mode, tilePx, sprites);
  }

  on(event: StudioEvent, fn: () => void): void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
  }

  get doc(): SpriteDocument {
    return this.active;
  }

  get anyDirty(): boolean {
    return [...this.documents.values()].some((d) => d.dirty);
  }

  isOpen(mode: Mode): boolean {
    return this.documents.has(mode);
  }

  // read from disk: replaces whatever was open for this mode
  open(mode: Mode, tilePx: number, sprites: Sprite[]): void {
    this.active = this.create(mode, tilePx, sprites);
    this.announceDocument();
  }

  activate(mode: Mode): void {
    const doc = this.documents.get(mode);
    if (!doc) throw new Error(`no ${mode} document is open`);
    if (doc === this.active) return;
    this.active = doc;
    this.announceDocument();
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.emit("tool");
  }

  // The one place palette lock is enforced: everything downstream paints with
  // an already-legal color, including the eyedropper.
  setColor(c: Color): void {
    this.color = this.palette && this.paletteLock ? nearest(this.palette, c) : c;
    this.emit("color");
  }

  setPalette(palette: Palette | null): void {
    this.palette = palette;
    if (palette && this.paletteLock) this.color = nearest(palette, this.color);
    this.emit("palette");
    this.emit("color");
  }

  setPaletteLock(lock: boolean): void {
    this.paletteLock = lock;
    if (lock && this.palette) this.color = nearest(this.palette, this.color);
    this.emit("palette");
    this.emit("color");
  }

  setValueView(on: boolean): void {
    this.valueView = on;
    this.emit("view");
  }

  setMirrorX(on: boolean): void {
    this.mirrorX = on;
    this.emit("view");
  }

  plot(x: number, y: number, c: Color): void {
    this.active.plot(x, y, c);
    if (this.mirrorX) this.active.plot(this.active.sprite.w - 1 - x, y, c);
  }

  private create(mode: Mode, tilePx: number, sprites: Sprite[]): SpriteDocument {
    const manifest = mode === "atlas" ? this.manifest : EMPTY_MANIFEST;
    const doc = new SpriteDocument(mode, tilePx, sprites, (event) => this.emit(event), manifest);
    this.documents.set(mode, doc);
    return doc;
  }

  private announceDocument(): void {
    this.emit("document");
    this.emit("sprites");
    this.emit("selection");
    this.emit("dirty");
  }

  private emit(event: StudioEvent): void {
    for (const fn of this.listeners.get(event) ?? []) fn();
  }
}

// `grass.0`, `grass.1` → group "grass"; plain names are their own group.
export function groupOf(name: string): { group: string; variant: number | null } {
  const m = /^(.*)\.(\d+)$/.exec(name);
  return m ? { group: m[1]!, variant: Number(m[2]) } : { group: name, variant: null };
}
