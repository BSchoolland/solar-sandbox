import { describe, expect, test } from "bun:test";
import { DEFAULT_TREE_SPECIES } from "@game/shared/trees";
import { EDITABLE_TREE_PATHS, TREE_FIELDS } from "../tree-studio/src/fields";
import { PreviewTimeline } from "../tree-studio/src/previewModel";
import { SpeciesDocument, TreeStudioState } from "../tree-studio/src/state";

const species = () => structuredClone(DEFAULT_TREE_SPECIES);

describe("Tree Studio fields", () => {
  test("covers every editable species value exactly once", () => {
    const paths = TREE_FIELDS.map((field) => field.path.join(".")).sort();
    expect(paths).toEqual(EDITABLE_TREE_PATHS);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe("Tree Studio documents", () => {
  test("tracks changes, undo, redo, and saved snapshots", () => {
    const events: string[] = [];
    const document = new SpeciesDocument("species", [species()], (event) => events.push(event));
    document.mutate((entry) => { entry.name = "Copper Crown"; });
    expect(document.current.name).toBe("Copper Crown");
    expect(document.dirty).toBe(true);
    document.undo();
    expect(document.current.name).toBe(DEFAULT_TREE_SPECIES.name);
    document.redo();
    expect(document.current.name).toBe("Copper Crown");
    document.markSaved();
    expect(document.dirty).toBe(false);
    expect(events).toContain("document");
  });

  test("keeps main and practice documents isolated", () => {
    const studio = new TreeStudioState([species()], [{ ...species(), worldgenWeight: 0 }]);
    studio.activate("practice");
    studio.doc.mutate((entry) => { entry.name = "Strange Plot"; });
    studio.activate("species");
    expect(studio.doc.current.name).toBe(DEFAULT_TREE_SPECIES.name);
    expect(studio.doc.dirty).toBe(false);
  });

  test("promotion allocates a stable unused id and active weight", () => {
    const studio = new TreeStudioState([species()], [{ ...species(), worldgenWeight: 0 }]);
    studio.activate("practice");
    studio.promoteToSpecies();
    expect(studio.mode).toBe("species");
    expect(studio.doc.current.id).toBe(1);
    expect(studio.doc.current.worldgenWeight).toBeGreaterThan(0);
  });
});

describe("Tree Studio preview", () => {
  test("builds deterministic cached timeline frames", () => {
    const first = new PreviewTimeline(DEFAULT_TREE_SPECIES, 12345);
    const second = new PreviewTimeline(DEFAULT_TREE_SPECIES, 12345);
    expect(first.growTo(120)).toEqual(second.growTo(120));
    expect(first.growTo(60)).toBe(first.frames[60]);
  });

  test("seed changes the grown structure", () => {
    const first = new PreviewTimeline(DEFAULT_TREE_SPECIES, 1).growTo(120);
    const second = new PreviewTimeline(DEFAULT_TREE_SPECIES, 2).growTo(120);
    expect(first.tree.blocks).not.toEqual(second.tree.blocks);
  });
});
