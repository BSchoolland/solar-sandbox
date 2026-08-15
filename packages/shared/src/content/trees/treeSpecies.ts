import document from "./data/tree-species.json";
import {
  DEFAULT_TREE_HABITS,
  TREE_GROWTH_KEYS,
  TREE_HABIT_KEYS,
  Tree,
  type TreeGrowthConfig,
  type TreeHabitConfig,
} from "./tree";

export const TREE_SPECIES_DOCUMENT_VERSION = 1;

export const TREE_COLOR_KEYS = [
  "bark",
  "barkGrain",
  "foliage",
  "foliageTip",
  "canopy",
  "canopyRim",
  "moss",
  "mossShadow",
  "root",
  "rootShadow",
  "mineral",
] as const;

export type TreeColorKey = typeof TREE_COLOR_KEYS[number];
export type TreeColors = Readonly<Record<TreeColorKey, string>>;

export interface TreeSpecies {
  id: number;
  key: string;
  name: string;
  worldgenWeight: number;
  attemptIntervalSeconds: number;
  startingEnergy: number;
  maxStoredEnergy: number;
  growth: Readonly<TreeGrowthConfig>;
  habits: TreeHabitConfig;
  colors: TreeColors;
}

export interface TreeSpeciesDocument {
  version: number;
  species: readonly TreeSpecies[];
}

const DOCUMENT_KEYS = ["version", "species"] as const;
const SPECIES_KEYS = [
  "id",
  "key",
  "name",
  "worldgenWeight",
  "attemptIntervalSeconds",
  "startingEnergy",
  "maxStoredEnergy",
  "growth",
  "habits",
  "colors",
] as const;

export function parseTreeSpeciesDocument(input: unknown): TreeSpeciesDocument {
  const record = requireRecord("tree species document", input);
  requireExactKeys("tree species document", record, DOCUMENT_KEYS);
  requireInteger("tree species document version", record.version, 1);
  if (record.version !== TREE_SPECIES_DOCUMENT_VERSION) {
    throw new Error(`unsupported tree species document version ${record.version}`);
  }
  if (!Array.isArray(record.species) || record.species.length === 0) {
    throw new Error("tree species document must contain at least one species");
  }

  const species = record.species.map((candidate, index) =>
    parseTreeSpecies(candidate, `tree species ${index}`)
  );
  const ids = new Set<number>();
  const keys = new Set<string>();
  let activeWeight = 0;
  for (const entry of species) {
    if (ids.has(entry.id)) throw new Error(`duplicate tree species id ${entry.id}`);
    if (keys.has(entry.key)) throw new Error(`duplicate tree species key ${entry.key}`);
    ids.add(entry.id);
    keys.add(entry.key);
    activeWeight += entry.worldgenWeight;
  }
  if (activeWeight <= 0) {
    throw new Error("tree species document must contain an active worldgen species");
  }

  return Object.freeze({
    version: TREE_SPECIES_DOCUMENT_VERSION,
    species: Object.freeze(species),
  });
}

export function serializeTreeSpecies(species: unknown): string {
  return `${JSON.stringify(parseTreeSpecies(species), null, 2)}\n`;
}

export function serializeTreeSpeciesDocument(input: unknown): string {
  const parsed = parseTreeSpeciesDocument(input);
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export function parseTreeSpecies(input: unknown, context = "tree species"): TreeSpecies {
  const record = requireRecord(context, input);
  requireExactKeys(context, record, SPECIES_KEYS);

  const id = requireInteger(`${context} id`, record.id, 0);
  const key = requireString(`${context} key`, record.key);
  if (!/^[a-z][a-z0-9-]*$/.test(key)) {
    throw new Error(`${context} key must use lowercase letters, numbers, and hyphens`);
  }
  const name = requireString(`${context} name`, record.name);
  const worldgenWeight = requireNumber(`${context} worldgenWeight`, record.worldgenWeight, 0);
  const attemptIntervalSeconds = requireNumber(
    `${context} attemptIntervalSeconds`,
    record.attemptIntervalSeconds,
    Number.MIN_VALUE,
  );
  const startingEnergy = requireNumber(`${context} startingEnergy`, record.startingEnergy, 0);
  const maxStoredEnergy = requireNumber(`${context} maxStoredEnergy`, record.maxStoredEnergy, 0);
  const growth = parseGrowth(record.growth, context);
  const habits = parseHabits(record.habits, context);
  const colors = parseColors(record.colors, context);

  new Tree({
    desiredSize: 1,
    energyProductionPerSecond: 0,
    energy: startingEnergy,
    growth,
    habits,
    blocks: [{ kind: "seed", x: 0, y: 0 }],
  });

  return Object.freeze({
    id,
    key,
    name,
    worldgenWeight,
    attemptIntervalSeconds,
    startingEnergy,
    maxStoredEnergy,
    growth: Object.freeze(growth),
    habits: Object.freeze(habits),
    colors: Object.freeze(colors),
  });
}

function parseGrowth(input: unknown, context: string): TreeGrowthConfig {
  const record = requireRecord(`${context} growth`, input);
  requireExactKeys(`${context} growth`, record, TREE_GROWTH_KEYS);
  return Object.fromEntries(
    TREE_GROWTH_KEYS.map((key) => [key, requireNumber(`${context} growth.${key}`, record[key])]),
  ) as unknown as TreeGrowthConfig;
}

function parseHabits(input: unknown, context: string): TreeHabitConfig {
  const record = requireRecord(`${context} habits`, input);
  requireExactKeys(`${context} habits`, record, TREE_HABIT_KEYS);
  return Object.fromEntries(
    TREE_HABIT_KEYS.map((key) => [
      key,
      requireNumber(`${context} habits.${key}`, record[key], 0),
    ]),
  ) as unknown as TreeHabitConfig;
}

function parseColors(input: unknown, context: string): TreeColors {
  const record = requireRecord(`${context} colors`, input);
  requireExactKeys(`${context} colors`, record, TREE_COLOR_KEYS);
  return Object.fromEntries(
    TREE_COLOR_KEYS.map((key) => {
      const color = requireString(`${context} colors.${key}`, record[key]);
      if (!/^#[0-9a-f]{6}$/i.test(color)) {
        throw new Error(`${context} colors.${key} must be a six-digit hex color`);
      }
      return [key, color.toLowerCase()];
    }),
  ) as unknown as TreeColors;
}

function requireRecord(context: string, value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${context} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requireExactKeys(
  context: string,
  record: Record<string, unknown>,
  keys: readonly string[],
): void {
  const expected = new Set(keys);
  for (const key of keys) {
    if (!(key in record)) throw new Error(`${context} is missing ${key}`);
  }
  const extra = Object.keys(record).find((key) => !expected.has(key));
  if (extra) throw new Error(`${context} has unknown field ${extra}`);
}

function requireString(context: string, value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${context} must be a non-empty string`);
  }
  return value;
}

function requireNumber(context: string, value: unknown, minimum?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${context} must be a finite number`);
  }
  if (minimum !== undefined && value < minimum) {
    throw new Error(`${context} must be at least ${minimum}`);
  }
  return value;
}

function requireInteger(context: string, value: unknown, minimum: number): number {
  const number = requireNumber(context, value, minimum);
  if (!Number.isInteger(number)) throw new Error(`${context} must be an integer`);
  return number;
}

export const TREE_SPECIES_DOCUMENT = parseTreeSpeciesDocument(document);
export const TREE_SPECIES = TREE_SPECIES_DOCUMENT.species;

const TREE_SPECIES_BY_ID = new Map(TREE_SPECIES.map((species) => [species.id, species]));
const TREE_SPECIES_BY_KEY = new Map(TREE_SPECIES.map((species) => [species.key, species]));

export const DEFAULT_TREE_SPECIES = TREE_SPECIES[0]!;

export function treeSpeciesById(id: number): TreeSpecies {
  const species = TREE_SPECIES_BY_ID.get(id);
  if (!species) throw new Error(`no tree species registered for id ${id}`);
  return species;
}

export function treeSpeciesByKey(key: string): TreeSpecies {
  const species = TREE_SPECIES_BY_KEY.get(key);
  if (!species) throw new Error(`no tree species registered for key ${key}`);
  return species;
}

export function selectTreeSpecies(
  species: readonly TreeSpecies[],
  random: number,
): TreeSpecies {
  if (!Number.isFinite(random) || random < 0 || random >= 1) {
    throw new Error("tree species selection random value must be in [0, 1)");
  }
  const active = species.filter((entry) => entry.worldgenWeight > 0);
  const total = active.reduce((sum, entry) => sum + entry.worldgenWeight, 0);
  if (total <= 0) throw new Error("cannot select from tree species with no worldgen weight");
  let ticket = random * total;
  for (const entry of active) {
    ticket -= entry.worldgenWeight;
    if (ticket < 0) return entry;
  }
  throw new Error("tree species selection ticket escaped its weight range");
}

export { DEFAULT_TREE_HABITS };
