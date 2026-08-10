import { AIR, BLOCKS } from "@game/shared";

// What the atlas must contain for the game to render, in one place. assets.ts
// enforces it at load; the studio reads it over HTTP so the editor cannot
// produce an atlas the game rejects. Nothing else may hardcode sprite names.

export interface BlockSpriteGroup {
  id: number;
  name: string;
}

// A block draws one of several interchangeable variants named `${name}.${n}`.
// Numbers only need to be distinct — gaps are legal.
export const BLOCK_SPRITE_GROUPS: BlockSpriteGroup[] = BLOCKS.filter(
  (block) => block && block.id !== AIR.id,
).map((block) => ({ id: block.id, name: block.name }));

// Sprites the renderer looks up by exact name.
export const ENTITY_SPRITES = ["player", "cursor"];

export const isVariantOf = (spriteName: string, group: string): boolean =>
  spriteName.startsWith(`${group}.`) && /^\d+$/.test(spriteName.slice(group.length + 1));
