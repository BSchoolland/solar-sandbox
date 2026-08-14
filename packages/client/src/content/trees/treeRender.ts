import type { WorldObject } from "@game/shared";
import { asTree, TREE_KIND, TreeOccupancy } from "@game/shared/trees";
import { LIGHT_MATERIAL, type LightMaterialId } from "../../render/lightMaterials";
import type { WorldObjectLighting, WorldObjectRenderKind } from "../../render/worldObjects";
import { createTreePass } from "./treePass";

// The tree kind's half of the client render interface.
export const TREE_RENDER_KIND: WorldObjectRenderKind = {
  kind: TREE_KIND,

  lighting: (planet) => new TreeLighting(planet.columns),

  pass: ({ gl, proj, win, tilePx }) => {
    const pass = createTreePass(gl, proj, win, tilePx);
    return {
      draw: (objects, framebuffer) => pass.draw(objects.map(asTree), framebuffer),
    };
  },
};

// Trunks and branches shade the world; canopies filter it. Same index the
// server grows through, rebuilt here from synced blocks.
class TreeLighting implements WorldObjectLighting {
  private readonly occupancy: TreeOccupancy;

  constructor(columns: number) {
    this.occupancy = new TreeOccupancy(columns);
  }

  sync(objects: readonly WorldObject[]): void {
    this.occupancy.rebuild(objects.map(asTree));
  }

  materialAt(u: number, v: number): LightMaterialId | null {
    const occupied = this.occupancy.blockAt(u, v);
    if (!occupied) return null;
    return occupied.block.kind === "leaf" ? LIGHT_MATERIAL.foliage : LIGHT_MATERIAL.wood;
  }
}
