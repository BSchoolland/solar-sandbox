import { describe, expect, test } from "bun:test";
import { groupOf, isVariantOf, Studio, type Color, type Sprite, type StudioEvent } from "../studio/src/state";

const RED: Color = { r: 255, g: 0, b: 0, a: 255 };
const BLUE: Color = { r: 0, g: 0, b: 255, a: 255 };

const sprite = (name: string, w = 4, h = 4): Sprite => ({ name, w, h, data: new Uint8Array(w * h * 4) });

function studioWith(w = 4, h = 4): Studio {
  return new Studio("atlas", 16, [sprite("t", w, h)]);
}

const px = (s: Studio, x: number, y: number) => {
  const sp = s.doc.sprite;
  return [...sp.data.slice((y * sp.w + x) * 4, (y * sp.w + x) * 4 + 4)];
};

const record = (s: Studio, events: StudioEvent[]): string[] => {
  const seen: string[] = [];
  for (const e of events) s.on(e, () => seen.push(e));
  return seen;
};

describe("painting", () => {
  test("plot writes rgba; out of bounds is a no-op", () => {
    const s = studioWith();
    s.plot(1, 2, RED);
    expect(px(s, 1, 2)).toEqual([255, 0, 0, 255]);
    s.plot(-1, 0, RED);
    s.plot(4, 4, RED);
  });

  test("mirrorX plots both sides", () => {
    const s = studioWith();
    s.setMirrorX(true);
    s.plot(0, 1, RED);
    expect(px(s, 0, 1)).toEqual([255, 0, 0, 255]);
    expect(px(s, 3, 1)).toEqual([255, 0, 0, 255]);
  });

  test("fill floods only the connected same-color region", () => {
    const s = studioWith();
    // vertical red wall at x=1 splits the sprite
    for (let y = 0; y < 4; y++) s.plot(1, y, RED);
    s.doc.fill(0, 0, BLUE);
    expect(px(s, 0, 3)).toEqual([0, 0, 255, 255]);
    expect(px(s, 1, 0)).toEqual([255, 0, 0, 255]);
    expect(px(s, 2, 0)).toEqual([0, 0, 0, 0]);
  });

  test("undo/redo restores pixels stroke by stroke", () => {
    const s = studioWith();
    s.doc.beginStroke();
    s.plot(0, 0, RED);
    s.doc.endStroke();
    s.doc.beginStroke();
    s.plot(0, 0, BLUE);
    s.doc.endStroke();
    s.doc.undo();
    expect(px(s, 0, 0)).toEqual([255, 0, 0, 255]);
    s.doc.undo();
    expect(px(s, 0, 0)).toEqual([0, 0, 0, 0]);
    s.doc.redo();
    expect(px(s, 0, 0)).toEqual([255, 0, 0, 255]);
  });

  test("a stroke that changes nothing adds no undo entry", () => {
    const s = studioWith();
    s.doc.beginStroke();
    s.doc.endStroke();
    expect(s.doc.dirty).toBe(false);
  });
});

describe("structure", () => {
  test("addSprite rejects duplicate names, deleteSelected keeps one sprite", () => {
    const s = studioWith();
    expect(() => s.doc.addSprite("t", 4, 4)).toThrow("already exists");
    expect(() => s.doc.deleteSelected()).toThrow("last sprite");
    s.doc.addSprite("u", 4, 4);
    s.doc.deleteSelected();
    expect(s.doc.sprites.map((sp) => sp.name)).toEqual(["t"]);
  });

  test("groupOf splits variant names", () => {
    expect(groupOf("grass.2")).toEqual({ group: "grass", variant: 2 });
    expect(groupOf("player")).toEqual({ group: "player", variant: null });
  });
});

describe("manifest", () => {
  const MANIFEST = { blockGroups: ["grass", "stone"], entitySprites: ["player"] };
  const withManifest = () =>
    new Studio("atlas", 16, [sprite("grass.0"), sprite("grass.1"), sprite("stone.0"), sprite("player")], MANIFEST);

  test("deleting the last variant of a block is refused", () => {
    const s = withManifest();
    s.doc.select(2); // stone.0, the only stone
    expect(() => s.doc.deleteSelected()).toThrow('block "stone" would have no art left');
    s.doc.select(0); // grass.0, one of two
    s.doc.deleteSelected();
    expect(s.doc.sprites.map((sp) => sp.name)).toEqual(["grass.1", "stone.0", "player"]);
  });

  test("deleting or renaming a sprite the renderer reads by name is refused", () => {
    const s = withManifest();
    s.doc.select(3); // player
    expect(() => s.doc.deleteSelected()).toThrow('the game reads "player" by name');
    expect(() => s.doc.rename("hero")).toThrow('the game reads "player" by name');
  });

  test("renaming the last variant of a block is refused", () => {
    const s = withManifest();
    s.doc.select(2);
    expect(() => s.doc.rename("stone")).toThrow('block "stone" would have no art left');
  });

  test("practice documents carry no obligations", () => {
    const s = withManifest();
    s.open("practice", 16, [sprite("grass.0"), sprite("player")]);
    s.doc.select(1);
    s.doc.deleteSelected();
    expect(s.doc.sprites.map((sp) => sp.name)).toEqual(["grass.0"]);
  });

  test("isVariantOf accepts only name.N", () => {
    expect(isVariantOf("stone.0", "stone")).toBe(true);
    expect(isVariantOf("stone.12", "stone")).toBe(true);
    expect(isVariantOf("stone", "stone")).toBe(false);
    expect(isVariantOf("stone.a", "stone")).toBe(false);
    expect(isVariantOf("sandstone.0", "stone")).toBe(false);
  });
});

describe("documents", () => {
  test("switching documents keeps pixels, selection, dirty flag and history", () => {
    const s = studioWith();
    s.doc.beginStroke();
    s.plot(0, 0, RED);
    s.doc.endStroke();
    expect(s.doc.dirty).toBe(true);

    s.open("practice", 16, [sprite("study-1"), sprite("study-2")]);
    expect(s.doc.mode).toBe("practice");
    expect(s.doc.dirty).toBe(false);
    s.doc.select(1);
    s.plot(2, 2, BLUE);

    s.activate("atlas");
    expect(s.doc.mode).toBe("atlas");
    expect(s.doc.dirty).toBe(true);
    expect(px(s, 0, 0)).toEqual([255, 0, 0, 255]);
    s.doc.undo();
    expect(px(s, 0, 0)).toEqual([0, 0, 0, 0]);

    s.activate("practice");
    expect(s.doc.selected).toBe(1);
    expect(px(s, 2, 2)).toEqual([0, 0, 255, 255]);
  });

  test("anyDirty covers the document that is not active", () => {
    const s = studioWith();
    s.open("practice", 16, [sprite("study-1")]);
    expect(s.anyDirty).toBe(false);
    s.doc.beginStroke();
    s.plot(0, 0, RED);
    s.doc.endStroke();
    s.activate("atlas");
    expect(s.doc.dirty).toBe(false);
    expect(s.anyDirty).toBe(true);
  });

  test("preferences survive a document switch", () => {
    const s = studioWith();
    s.setTool("fill");
    s.setColor(RED);
    s.setValueView(true);
    s.setMirrorX(true);
    s.open("practice", 16, [sprite("study-1")]);
    expect(s.tool).toBe("fill");
    expect(s.color).toEqual(RED);
    expect(s.valueView).toBe(true);
    expect(s.mirrorX).toBe(true);
  });

  test("activating a mode that was never opened throws", () => {
    const s = studioWith();
    expect(s.isOpen("practice")).toBe(false);
    expect(() => s.activate("practice")).toThrow("no practice document is open");
  });

  test("open re-reads a mode already in memory", () => {
    const s = studioWith();
    s.plot(0, 0, RED);
    s.open("atlas", 16, [sprite("t")]);
    expect(px(s, 0, 0)).toEqual([0, 0, 0, 0]);
  });
});

describe("events", () => {
  test("value view is a view change, not a document change", () => {
    const s = studioWith();
    const seen = record(s, ["view", "pixels", "dirty"]);
    s.setValueView(true);
    s.setMirrorX(true);
    expect(seen).toEqual(["view", "view"]);
  });

  test("painting reports a document change", () => {
    const s = studioWith();
    const seen = record(s, ["view", "pixels", "dirty"]);
    s.doc.beginStroke();
    s.plot(0, 0, RED);
    s.doc.endStroke();
    expect(seen).toEqual(["pixels", "dirty"]);
  });

  test("a document switch re-announces list, selection and dirty state", () => {
    const s = studioWith();
    const seen = record(s, ["document", "sprites", "selection", "dirty"]);
    s.open("practice", 16, [sprite("study-1")]);
    expect(seen).toEqual(["document", "sprites", "selection", "dirty"]);
  });
});
