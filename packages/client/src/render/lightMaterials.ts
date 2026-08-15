import { blockById, type WorldState } from "@game/shared";
import type { WorldObjectLighting } from "./worldObjects";

// What light meets at a world position. Lighting works from this alone, so it
// never has to know that terrain lives in a tile array while objects are a
// separate layer that can occupy sky rows.

export const LIGHT_MATERIAL_NAMES = ["air", "solid", "wood", "foliage"] as const;

export type LightMaterialName = (typeof LIGHT_MATERIAL_NAMES)[number];

// Index into LIGHT_MATERIAL_NAMES: materials travel through the lightmap in
// typed arrays, one entry per window cell.
export type LightMaterialId = number;

export const LIGHT_MATERIAL = Object.fromEntries(
  LIGHT_MATERIAL_NAMES.map((name, index) => [name, index]),
) as Record<LightMaterialName, LightMaterialId>;

// u is any column (the caller need not normalize it); v may be a sky row.
export type LightMaterialField = (u: number, v: number) => LightMaterialId;

export function worldLightMaterials(
  world: WorldState,
  objects: readonly WorldObjectLighting[],
): LightMaterialField {
  const { columns, rows } = world.config;
  return (u, v) => {
    const column = ((u % columns) + columns) % columns;
    if (v >= 0 && v < rows && blockById(world.tiles[v * columns + column]!).solid) {
      return LIGHT_MATERIAL.solid;
    }
    for (const layer of objects) {
      const material = layer.materialAt(column, v);
      if (material !== null) return material;
    }
    return LIGHT_MATERIAL.air;
  };
}
