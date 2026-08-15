import type { WorldState } from "./world";

// Everything in the world that is not a tile. Core knows an object's identity
// and its kind; every other field belongs to the kind and core never reads it.
// Content modules (trees today, plants and machines later) live entirely behind
// this interface — see ARCHITECTURE.md · Engine and content modules.
export interface WorldObject {
  readonly id: number;
  readonly kind: string;
}

// A kind-owned, JSON-serializable description of how one object changed. Core
// carries it from server to client and hands it back to the kind; only the kind
// that produced it can read it.
export type ObjectChanges = object;

// When an object next needs simulating, and which of the kind's scheduled-tick
// kinds is due then.
export interface ObjectWakeup {
  atTick: number;
  tickKind: number;
}

export interface ObjectTickResult {
  // null when the object did nothing worth telling anyone about.
  changes: ObjectChanges | null;
  // null when the object has no further work, and so costs nothing until
  // something wakes it.
  next: ObjectWakeup | null;
}

// One kind's simulator for one world. Owns the kind's authoritative simulation
// state — stored energy, RNG state, derived indexes — none of which is synced,
// hashed, or visible to core. Server-side only: clients never simulate.
export interface ObjectSimulation {
  tick(world: WorldState, object: WorldObject, tickKind: number): ObjectTickResult;
}

export interface WorldObjectKind {
  readonly kind: string;

  // Worldgen: place this kind's objects into a world whose terrain is finished,
  // schedule their first work, and return the simulation that will drive them.
  populate(world: WorldState): ObjectSimulation;

  // Deep copy, so a world never aliases state it does not own.
  clone(object: WorldObject): WorldObject;

  // Fold `changes` into `object` and return the result. Server-authored changes
  // that do not fit are a bug on our side, not untrusted input: throw.
  applyChanges(object: WorldObject, changes: ObjectChanges): WorldObject;

  // hashWorld's per-object contribution: mix every synced field, in a stable
  // order. Anything left out stops being covered by the desync tripwire.
  hash(object: WorldObject, mix: (value: number) => void): void;
}

const KINDS = new Map<string, WorldObjectKind>();

// Content modules register here; core never imports them. packages/shared's
// content.ts is the one file that names them all.
export function registerWorldObjectKind(kind: WorldObjectKind): void {
  if (KINDS.has(kind.kind)) throw new Error(`world object kind "${kind.kind}" is already registered`);
  KINDS.set(kind.kind, kind);
}

// The boundary check for anything arriving over the wire or out of a save.
export function worldObjectKind(kind: string): WorldObjectKind {
  const registered = KINDS.get(kind);
  if (!registered) throw new Error(`no world object kind registered for "${kind}"`);
  return registered;
}

export function worldObjectKinds(): readonly WorldObjectKind[] {
  return [...KINDS.values()];
}
