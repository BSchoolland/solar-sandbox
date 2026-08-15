import { AIR, DIRT, GRASS, STONE } from "./blocks";
import { worldObjectKinds, type ObjectSimulation } from "./objects";
import type { PlanetConfig } from "./planet";
import { hash2 } from "../util/rng";
import { createWorld, type WorldState } from "./world";

export interface GeneratedPlanet {
  world: WorldState;
  // The simulations the server ticks this world's objects with, by kind.
  simulations: Map<string, ObjectSimulation>;
}

// The generation pipeline. Deterministic from the seed — a joining client
// receives the generated terrain and object snapshots from the authoritative
// server.
export function generatePlanet(config: PlanetConfig): WorldState {
  return generatePlanetState(config).world;
}

export function generatePlanetState(config: PlanetConfig): GeneratedPlanet {
  const world = generateTerrain(config);
  const simulations = new Map<string, ObjectSimulation>();
  for (const kind of worldObjectKinds()) {
    simulations.set(kind.kind, kind.populate(world));
  }
  world.rev = 0;
  world.objectRev = 0;
  return { world, simulations };
}

function generateTerrain(config: PlanetConfig): WorldState {
  const world = createWorld(config);
  const { columns, rows, seed } = config;
  const dirtDepth = 5;
  for (let row = 0; row < rows; row++) {
    for (let c = 0; c < columns; c++) {
      let id = row === 0 ? GRASS.id : row < dirtDepth ? DIRT.id : STONE.id;
      const cave = hash2(seed ^ (row * 7 + 3), c);
      if (row > 3 && row < rows - 3 && cave % 97 < 4) id = AIR.id;
      world.tiles[row * columns + c] = id;
    }
  }
  return world;
}
