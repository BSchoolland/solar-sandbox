export const TILE = {
  AIR: 0,
  GRASS: 1,
  SOIL: 2,
  STONE: 3,
} as const;

export type Tile = (typeof TILE)[keyof typeof TILE];

export interface GridWorld {
  width: number;
  height: number;
  tiles: Uint8Array;
}

export function createWorld(width: number, height: number): GridWorld {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`invalid world size ${width}x${height}`);
  }

  return {
    width,
    height,
    tiles: new Uint8Array(width * height),
  };
}

export function tileAt(world: GridWorld, x: number, y: number): Tile {
  return world.tiles[tileIndex(world, x, y)] as Tile;
}

export function setTile(world: GridWorld, x: number, y: number, tile: Tile): void {
  world.tiles[tileIndex(world, x, y)] = tile;
}

function tileIndex(world: GridWorld, x: number, y: number): number {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= world.width || y < 0 || y >= world.height) {
    throw new Error(`tile (${x}, ${y}) is outside ${world.width}x${world.height} world`);
  }

  return y * world.width + x;
}

export function createTestWorld(width = 96, height = 64): GridWorld {
  const world = createWorld(width, height);
  const surface = Math.floor(height * 0.55);

  for (let x = 0; x < width; x++) {
    setTile(world, x, surface, TILE.GRASS);

    for (let y = surface + 1; y < height; y++) {
      setTile(world, x, y, y < surface + 7 ? TILE.SOIL : TILE.STONE);
    }
  }

  return world;
}
