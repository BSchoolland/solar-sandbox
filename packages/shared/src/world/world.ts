import { AIR, blockById } from "./blocks";
import {
  worldObjectKind,
  type ObjectChanges,
  type WorldObject,
} from "./objects";
import type { PlanetConfig } from "./planet";
import type { ScheduledTicks } from "./tick";

export interface WorldState {
  config: PlanetConfig;
  tick: number;
  tiles: Uint8Array; // rows * columns block ids, indexed row * columns + column
  objects: WorldObject[];
  // One id space for every kind, so a scheduled tick or an `object` message
  // names exactly one thing. Only the server hands ids out.
  nextObjectId: number;
  // Counts visible world mutations in this process. Caches compare it to notice
  // changes — never serialized, synced, or hashed.
  rev: number;
  objectRev: number;
  scheduled: ScheduledTicks;
}

// Allocation only — filling it is worldgen's job.
export function createWorld(config: PlanetConfig): WorldState {
  return {
    config,
    tick: 0,
    tiles: new Uint8Array(config.rows * config.columns),
    objects: [],
    nextObjectId: 1,
    rev: 0,
    objectRev: 0,
    scheduled: new Map(),
  };
}

export function wrapU(world: WorldState, u: number): number {
  const n = world.config.columns;
  return ((u % n) + n) % n;
}

// Shortest signed horizontal distance from a to b around the wrap, in
// [-n/2, n/2). ALL relative-u math (reach, aim, lerp, AI) goes through this —
// code that subtracts u's directly is wrap-buggy by construction.
export function wrapDelta(from: number, to: number, n: number): number {
  return ((((to - from) % n) + n * 1.5) % n) - n / 2;
}

export function tileIndex(world: WorldState, u: number, v: number): number {
  if (v < 0 || v >= world.config.rows) {
    throw new Error(`row ${v} out of range 0..${world.config.rows - 1}`);
  }
  return v * world.config.columns + wrapU(world, u);
}

export function tileAt(world: WorldState, u: number, v: number): number {
  return world.tiles[tileIndex(world, u, v)];
}

// Later: fires neighbor-changed events. Every tile mutation goes through here.
export function setTile(world: WorldState, u: number, v: number, id: number): void {
  world.tiles[tileIndex(world, u, v)] = id;
  world.rev++;
}

// Mirrors a snapshot of every object in the world. Unknown kinds throw here:
// this is where wire data stops being wire data.
export function setObjects(world: WorldState, objects: readonly WorldObject[]): void {
  world.objects = objects.map((object) => worldObjectKind(object.kind).clone(object));
  world.rev++;
  world.objectRev++;
}

// Worldgen's way in. The id comes from core so two kinds can never collide.
export function addObject(
  world: WorldState,
  create: (id: number) => WorldObject,
): WorldObject {
  const object = create(world.nextObjectId++);
  world.objects.push(object);
  world.rev++;
  world.objectRev++;
  return object;
}

export function objectById(world: WorldState, id: number): WorldObject {
  const object = world.objects.find((candidate) => candidate.id === id);
  if (!object) throw new Error(`no world object with id ${id}`);
  return object;
}

export function applyObjectChanges(
  world: WorldState,
  objectId: number,
  changes: ObjectChanges,
): WorldObject {
  const index = world.objects.findIndex((object) => object.id === objectId);
  if (index < 0) throw new Error(`no world object with id ${objectId}`);
  const current = world.objects[index]!;
  const updated = worldObjectKind(current.kind).applyChanges(current, changes);
  world.objects[index] = updated;
  world.rev++;
  world.objectRev++;
  return updated;
}

// The topmost solid row of a column — the ground only while every column is a
// single solid run. Overhangs and floating islands will want a query that scans
// from a given row instead.
export function topSolidRowAt(world: WorldState, u: number): number {
  const column = wrapU(world, u);
  for (let v = 0; v < world.config.rows; v++) {
    if (world.tiles[v * world.config.columns + column] !== AIR.id) return v;
  }
  throw new Error(`column ${column} has no solid row`);
}

// Collision query. Accepts fractional coordinates; above the surface is open
// sky, below the last row is the core, which is ground.
export function isSolidAt(world: WorldState, u: number, v: number): boolean {
  const row = Math.floor(v);
  if (row < 0) return false;
  if (row >= world.config.rows) return true;
  const n = world.config.columns;
  const c = ((Math.floor(u) % n) + n) % n;
  return blockById(world.tiles[row * n + c]).solid;
}

// FNV-1a over the state mirrored to clients. Not unique per state — it's a
// tripwire: two runs that should match but diverged will hash differently with
// p = 1 - 2^-32. Objects contribute their own synced fields; core mixes only
// what it can see.
export function hashWorld(world: WorldState): number {
  let h = 0x811c9dc5;
  const mixByte = (byte: number) => {
    h ^= byte & 0xff;
    h = Math.imul(h, 0x01000193);
  };
  const mixInt = (value: number) => {
    mixByte(value);
    mixByte(value >>> 8);
    mixByte(value >>> 16);
    mixByte(value >>> 24);
  };

  mixInt(world.tick);
  mixInt(world.tiles.length);
  for (let i = 0; i < world.tiles.length; i++) mixByte(world.tiles[i]!);
  mixInt(world.objects.length);
  for (const object of world.objects) {
    mixInt(object.id);
    for (let i = 0; i < object.kind.length; i++) mixByte(object.kind.charCodeAt(i));
    worldObjectKind(object.kind).hash(object, mixInt);
  }
  return h >>> 0;
}
