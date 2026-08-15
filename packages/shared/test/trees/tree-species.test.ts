import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TREE_SPECIES,
  TREE_SPECIES_DOCUMENT,
  parseTreeSpeciesDocument,
  selectTreeSpecies,
  serializeTreeSpeciesDocument,
} from "../../src/content/trees";

const clone = (): any => structuredClone(TREE_SPECIES_DOCUMENT);

describe("tree species data", () => {
  test("loads the checked-in default species", () => {
    expect(DEFAULT_TREE_SPECIES).toMatchObject({
      id: 0,
      key: "default",
      worldgenWeight: 1,
      attemptIntervalSeconds: 2,
    });
  });

  test("serializes in canonical reviewed form", () => {
    expect(serializeTreeSpeciesDocument(clone())).toBe(
      `${JSON.stringify(TREE_SPECIES_DOCUMENT, null, 2)}\n`,
    );
  });

  test("rejects missing and unknown growth fields", () => {
    const missing = clone();
    delete missing.species[0].growth.maxRootDepth;
    expect(() => parseTreeSpeciesDocument(missing)).toThrow("missing maxRootDepth");

    const extra = clone();
    extra.species[0].growth.futureKnob = 1;
    expect(() => parseTreeSpeciesDocument(extra)).toThrow("unknown field futureKnob");
  });

  test("rejects duplicate ids and keys", () => {
    const duplicateId = clone();
    duplicateId.species.push({ ...structuredClone(duplicateId.species[0]), key: "other" });
    expect(() => parseTreeSpeciesDocument(duplicateId)).toThrow("duplicate tree species id 0");

    const duplicateKey = clone();
    duplicateKey.species.push({ ...structuredClone(duplicateKey.species[0]), id: 1 });
    expect(() => parseTreeSpeciesDocument(duplicateKey)).toThrow("duplicate tree species key default");
  });

  test("rejects inactive registries, incomplete habits, and bad colors", () => {
    const inactive = clone();
    inactive.species[0].worldgenWeight = 0;
    expect(() => parseTreeSpeciesDocument(inactive)).toThrow("active worldgen species");

    const habits = clone();
    delete habits.species[0].habits.extendTrunk;
    expect(() => parseTreeSpeciesDocument(habits)).toThrow("missing extendTrunk");

    const colors = clone();
    colors.species[0].colors.bark = "brown";
    expect(() => parseTreeSpeciesDocument(colors)).toThrow("six-digit hex color");
  });

  test("delegates growth invariants to Tree", () => {
    const invalid = clone();
    invalid.species[0].growth.branchStrength = invalid.species[0].growth.woodStrength;
    expect(() => parseTreeSpeciesDocument(invalid)).toThrow(
      "branchStrength must be lower than woodStrength",
    );
  });

  test("selects active species by deterministic weights", () => {
    const second = { ...DEFAULT_TREE_SPECIES, id: 1, key: "other", worldgenWeight: 3 };
    expect(selectTreeSpecies([DEFAULT_TREE_SPECIES, second], 0.249)).toBe(DEFAULT_TREE_SPECIES);
    expect(selectTreeSpecies([DEFAULT_TREE_SPECIES, second], 0.25)).toBe(second);
    expect(selectTreeSpecies([{ ...DEFAULT_TREE_SPECIES, worldgenWeight: 0 }, second], 0)).toBe(second);
  });
});
