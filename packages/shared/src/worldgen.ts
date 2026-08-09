import { AIR, DIRT, GRASS, STONE } from "./blocks";
import type { PlanetConfig } from "./planet";
import { hash2 } from "./rng";
import { createWorld, type WorldState } from "./world";

// The generation pipeline. Deterministic from the seed — a joining client
// regenerates terrain locally and receives only deltas. Placeholder bands +
// hash caves for now; the real pipeline (biomes, ores, structures) grows here.
export function generatePlanet(config: PlanetConfig): WorldState {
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
