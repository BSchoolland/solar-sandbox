import { BLOCKS } from "@game/shared";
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

  const blockVariants = new Map<number, UVRect[]>();
  for (const block of BLOCKS) {
    const variants: UVRect[] = [];
    for (let i = 0; rects[`${block.name}.${i}`]; i++) variants.push(uv(rects[`${block.name}.${i}`]!));
    if (variants.length > 0) blockVariants.set(block.id, variants);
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
