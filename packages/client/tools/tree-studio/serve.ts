import {
  TREE,
  TREE_SPECIES_DOCUMENT,
  parseTreeSpecies,
  parseTreeSpeciesDocument,
  serializeTreeSpecies,
  serializeTreeSpeciesDocument,
} from "@game/shared/trees";
import { readdir, unlink } from "node:fs/promises";
import index from "./index.html";

const SPECIES_FILE = `${import.meta.dir}/../../../shared/src/data/tree-species.json`;
const PRACTICE = `${import.meta.dir}/practice`;

const json = (data: unknown, status = 200): Response => Response.json(data, { status });

async function listPracticeFiles(): Promise<string[]> {
  const entries = await readdir(PRACTICE, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();
}

async function readPractice(): Promise<unknown[]> {
  const entries = [];
  for (const file of await listPracticeFiles()) {
    entries.push(parseTreeSpecies(
      await Bun.file(`${PRACTICE}/${file}`).json(),
      `practice file ${file}`,
    ));
  }
  return entries;
}

async function writePractice(input: unknown): Promise<{ count: number }> {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error("practice workspace must contain at least one species");
  }

  const keep = new Set<string>();
  for (const candidate of input) {
    const species = parseTreeSpecies(candidate, "practice tree species");
    const file = `${species.key}.json`;
    keep.add(file);
    await Bun.write(
      `${PRACTICE}/${file}`,
      serializeTreeSpecies(species),
    );
  }

  for (const file of await listPracticeFiles()) {
    if (!keep.has(file)) await unlink(`${PRACTICE}/${file}`);
  }
  return { count: keep.size };
}

const server = Bun.serve({
  port: 5181,
  development: true,
  routes: {
    "/": index,
    "/api/species": {
      GET: async () => json(parseTreeSpeciesDocument(await Bun.file(SPECIES_FILE).json())),
      PUT: async (request) => {
        const body = await request.json();
        const serialized = serializeTreeSpeciesDocument(body);
        await Bun.write(SPECIES_FILE, serialized);
        console.log(`saved tree species: ${parseTreeSpeciesDocument(body).species.length}`);
        return json({ count: parseTreeSpeciesDocument(body).species.length });
      },
    },
    "/api/practice": {
      GET: async () => json({ species: await readPractice() }),
      PUT: async (request) => json(await writePractice((await request.json()).species)),
    },
    "/api/manifest": {
      GET: () => json({
        version: TREE_SPECIES_DOCUMENT.version,
        worldgenAttempts: TREE.worldgenAttempts,
        minimumSpacing: TREE.minimumSpacing,
      }),
    },
  },
  error(error) {
    console.error(error);
    return json({ error: error instanceof Error ? error.message : String(error) }, 400);
  },
});

console.log(`tree studio: ${server.url}`);
console.log(`  species  ${SPECIES_FILE}`);
console.log(`  practice ${PRACTICE}/`);
