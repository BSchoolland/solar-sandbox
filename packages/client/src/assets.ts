import { BLOCK_SPRITE_GROUPS, ENTITY_SPRITES, isVariantOf } from "./atlasManifest";
import atlasMeta from "./assets/atlas.json";
import atlasUrl from "./assets/atlas.png";

// The atlas is a plain PNG + JSON pair produced by any tool — currently
// tools/generate-atlas.ts, later hand-made art or the in-game editor.
// Sprite naming convention: blocks are `${block.name}.${variant}`, entities
// are plain names ("player", "cursor").

export type UVRect = [number, number, number, number];

export interface GameAtlas {
  image: HTMLImageElement;
  tilePx: number;
  blockVariants: Map<number, UVRect[]>;
  sprite(name: string): UVRect;
}

const INSET = 0.02; // sample just inside sprite borders so neighbors never bleed

export async function loadAtlas(): Promise<GameAtlas> {
  const image = new Image();
  image.src = atlasUrl;
  await image.decode();

  const { width, height, tilePx } = atlasMeta;
  const rects = atlasMeta.sprites as Record<string, number[]>;
  const uv = (r: number[]): UVRect => [
    (r[0]! + INSET) / width,
    (r[1]! + INSET) / height,
    (r[0]! + r[2]! - INSET) / width,
    (r[1]! + r[3]! - INSET) / height,
  ];

  // Variant numbers are identities, not an ordering — tilePass picks one by
  // hash — so gaps are legal and deleting a variant never orphans a block.
  // Sorted numerically so a tile keeps the same variant across loads.
  const blockVariants = new Map<number, UVRect[]>();
  for (const group of BLOCK_SPRITE_GROUPS) {
    const index = (name: string) => Number(name.slice(group.name.length + 1));
    const names = Object.keys(rects)
      .filter((name) => isVariantOf(name, group.name))
      .sort((a, b) => index(a) - index(b));
    if (names.length === 0) throw new Error(`atlas has no ${group.name}.N sprites for block "${group.name}"`);
    blockVariants.set(group.id, names.map((name) => uv(rects[name]!)));
  }
  for (const name of ENTITY_SPRITES) {
    if (!rects[name]) throw new Error(`atlas is missing the "${name}" sprite`);
  }

  return {
    image,
    tilePx,
    blockVariants,
    sprite(name) {
      const r = rects[name];
      if (!r) throw new Error(`no sprite named ${name} in the atlas`);
      return uv(r);
    },
  };
}
