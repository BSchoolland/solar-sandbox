import type { PlanetConfig } from "./planet";
import type { ScheduledTicks } from "./tick";

export interface WorldState {
  config: PlanetConfig;
  tick: number;
  tiles: Uint8Array; // rows * columns block ids, indexed row * columns + column
  scheduled: ScheduledTicks;
}

// Allocation only — filling it is worldgen's job.
export function createWorld(config: PlanetConfig): WorldState {
  return {
    config,
    tick: 0,
    tiles: new Uint8Array(config.rows * config.columns),
    scheduled: new Map(),
  };
}

export function wrapU(world: WorldState, u: number): number {
  const n = world.config.columns;
  return ((u % n) + n) % n;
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
}

// FNV-1a over tick + tiles. Not unique per state — it's a tripwire: two runs
// that should match but diverged will hash differently with p = 1 - 2^-32.
export function hashWorld(world: WorldState): number {
  let h = 0x811c9dc5;
  const mix = (byte: number) => {
    h ^= byte & 0xff;
    h = Math.imul(h, 0x01000193);
  };
  mix(world.tick);
  mix(world.tick >>> 8);
  mix(world.tick >>> 16);
  mix(world.tick >>> 24);
  for (let i = 0; i < world.tiles.length; i++) mix(world.tiles[i]);
  return h >>> 0;
}
