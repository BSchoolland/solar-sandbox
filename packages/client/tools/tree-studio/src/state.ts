import {
  TREE_SPECIES_DOCUMENT_VERSION,
  parseTreeSpecies,
  parseTreeSpeciesDocument,
  type TreeSpecies,
  type TreeSpeciesDocument,
} from "@game/shared/trees";

export type StudioMode = "species" | "practice";
export type StudioEvent = "document" | "selection" | "dirty" | "session";

const clone = <T>(value: T): T => structuredClone(value);
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

export class SpeciesDocument {
  selected = 0;
  private saved: TreeSpecies[];
  private undoStack: TreeSpecies[][] = [];
  private redoStack: TreeSpecies[][] = [];

  constructor(
    readonly mode: StudioMode,
    readonly species: TreeSpecies[],
    private emit: (event: StudioEvent) => void,
  ) {
    if (species.length === 0) throw new Error(`${mode} document must contain a tree species`);
    this.saved = clone(species);
  }

  get current(): TreeSpecies {
    const species = this.species[this.selected];
    if (!species) throw new Error(`no tree species at index ${this.selected}`);
    return species;
  }

  get dirty(): boolean {
    return !same(this.species, this.saved);
  }

  get savedCurrent(): TreeSpecies | null {
    return this.saved.find((species) => species.id === this.current.id) ?? null;
  }

  select(index: number): void {
    if (index < 0 || index >= this.species.length || index === this.selected) return;
    this.selected = index;
    this.emit("selection");
  }

  mutate(mutator: (species: TreeSpecies) => void): void {
    const before = clone(this.species);
    mutator(this.current);
    const duplicate = this.species.findIndex((species, index) =>
      index !== this.selected &&
      (species.id === this.current.id || species.key === this.current.key));
    if (duplicate >= 0) {
      this.species.splice(0, this.species.length, ...before);
      throw new Error("tree species id and key must be unique");
    }
    try {
      parseTreeSpecies(this.current);
    } catch (error) {
      this.species.splice(0, this.species.length, ...before);
      throw error;
    }
    this.pushUndo(before);
  }

  replaceCurrent(input: unknown): void {
    const parsed = parseTreeSpecies(input);
    const duplicate = this.species.findIndex((species, index) =>
      index !== this.selected && (species.id === parsed.id || species.key === parsed.key));
    if (duplicate >= 0) throw new Error(`tree species id and key must be unique`);
    const before = clone(this.species);
    this.species[this.selected] = clone(parsed);
    this.pushUndo(before);
  }

  add(source: TreeSpecies = this.current): void {
    const before = clone(this.species);
    const id = this.nextId();
    const key = this.uniqueKey(`${source.key}-copy`);
    const next = parseTreeSpecies({
      ...clone(source), id, key, name: `${source.name} Copy`,
      worldgenWeight: this.mode === "practice" ? 0 : source.worldgenWeight,
    });
    this.species.splice(this.selected + 1, 0, next);
    this.selected++;
    this.pushUndo(before, true);
  }

  deleteCurrent(): void {
    if (this.species.length === 1) throw new Error("refusing to delete the last tree species");
    const before = clone(this.species);
    this.species.splice(this.selected, 1);
    this.selected = Math.min(this.selected, this.species.length - 1);
    if (this.mode === "species" && !this.species.some((species) => species.worldgenWeight > 0)) {
      this.species.splice(0, this.species.length, ...before);
      throw new Error("at least one species must be active in world generation");
    }
    this.pushUndo(before, true);
  }

  revert(path?: readonly string[]): void {
    const saved = this.savedCurrent;
    if (!saved) throw new Error("this species has no saved version");
    if (!path) return this.replaceCurrent(saved);
    const before = clone(this.species);
    setAtPath(this.current, path, getAtPath(saved, path));
    parseTreeSpecies(this.current);
    this.pushUndo(before);
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.redoStack.push(clone(this.species));
    this.restore(previous);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(clone(this.species));
    this.restore(next);
  }

  markSaved(): void {
    this.saved = clone(this.species);
    this.emit("dirty");
  }

  toDocument(): TreeSpeciesDocument {
    return parseTreeSpeciesDocument({
      version: TREE_SPECIES_DOCUMENT_VERSION,
      species: this.species,
    });
  }

  nextId(): number {
    return Math.max(-1, ...this.species.map((species) => species.id)) + 1;
  }

  private uniqueKey(base: string): string {
    let key = base;
    let suffix = 2;
    while (this.species.some((species) => species.key === key)) key = `${base}-${suffix++}`;
    return key;
  }

  private pushUndo(before: TreeSpecies[], selection = false): void {
    if (same(before, this.species)) return;
    this.undoStack.push(before);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack.length = 0;
    this.emit("document");
    this.emit("dirty");
    if (selection) this.emit("selection");
  }

  private restore(snapshot: TreeSpecies[]): void {
    const selectedId = this.current.id;
    this.species.splice(0, this.species.length, ...clone(snapshot));
    const index = this.species.findIndex((species) => species.id === selectedId);
    this.selected = index >= 0 ? index : Math.min(this.selected, this.species.length - 1);
    this.emit("document");
    this.emit("selection");
    this.emit("dirty");
  }
}

export class TreeStudioState {
  age = 90;
  seed = 1;
  playing = false;
  structureView = false;
  baseline: TreeSpecies | null = null;
  private documents = new Map<StudioMode, SpeciesDocument>();
  private listeners = new Map<StudioEvent, Set<() => void>>();
  private active: SpeciesDocument;

  constructor(species: TreeSpecies[], practice: TreeSpecies[]) {
    this.active = this.create("species", species);
    this.create("practice", practice.length > 0 ? practice : [practiceFrom(species[0]!)]);
  }

  on(event: StudioEvent, listener: () => void): () => void {
    const listeners = this.listeners.get(event) ?? new Set();
    listeners.add(listener);
    this.listeners.set(event, listeners);
    return () => listeners.delete(listener);
  }

  get doc(): SpeciesDocument { return this.active; }
  get mode(): StudioMode { return this.active.mode; }
  get anyDirty(): boolean { return [...this.documents.values()].some((doc) => doc.dirty); }

  activate(mode: StudioMode): void {
    const document = this.documents.get(mode);
    if (!document) throw new Error(`no ${mode} document`);
    if (document === this.active) return;
    this.active = document;
    this.emit("selection");
    this.emit("document");
    this.emit("dirty");
  }

  forkToPractice(): void {
    const practice = this.documents.get("practice")!;
    const source = this.doc.current;
    practice.add(source);
    practice.replaceCurrent({
      ...clone(practice.current),
      id: practice.current.id,
      worldgenWeight: 0,
      key: `${source.key}-experiment-${practice.current.id}`,
      name: `${source.name} Experiment`,
    });
    this.activate("practice");
  }

  promoteToSpecies(): void {
    const main = this.documents.get("species")!;
    const source = this.doc.current;
    main.add(source);
    main.replaceCurrent({
      ...clone(main.current),
      id: main.current.id,
      worldgenWeight: Math.max(1, source.worldgenWeight),
      key: `${source.key}-species-${main.current.id}`,
      name: source.name.replace(/ Experiment$/, ""),
    });
    this.activate("species");
  }

  setSession(partial: Partial<Pick<TreeStudioState, "age" | "seed" | "playing" | "structureView">>): void {
    Object.assign(this, partial);
    this.emit("session");
  }

  pinBaseline(): void {
    this.baseline = clone(this.doc.current);
    this.emit("session");
  }

  private create(mode: StudioMode, species: TreeSpecies[]): SpeciesDocument {
    const document = new SpeciesDocument(mode, clone(species), (event) => this.emit(event));
    this.documents.set(mode, document);
    return document;
  }

  private emit(event: StudioEvent): void {
    for (const listener of this.listeners.get(event) ?? []) listener();
  }
}

function practiceFrom(species: TreeSpecies): TreeSpecies {
  return parseTreeSpecies({ ...clone(species), id: 0, key: "first-experiment", name: "First Experiment", worldgenWeight: 0 });
}

export function getAtPath(value: unknown, path: readonly string[]): unknown {
  let cursor = value as Record<string, unknown>;
  for (let index = 0; index < path.length; index++) {
    const next = cursor[path[index]!];
    if (index === path.length - 1) return next;
    cursor = next as Record<string, unknown>;
  }
  return cursor;
}

export function setAtPath(value: unknown, path: readonly string[], next: unknown): void {
  if (path.length === 0) throw new Error("cannot replace an empty path");
  let cursor = value as Record<string, unknown>;
  for (const key of path.slice(0, -1)) cursor = cursor[key] as Record<string, unknown>;
  cursor[path[path.length - 1]!] = next;
}
