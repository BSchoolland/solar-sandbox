// Atlas Studio server: serves the editor UI and owns the atlas files on disk.
// The browser edits per-sprite RGBA buffers; PUT /api/atlas repacks them into
// src/assets/atlas.{png,json} — the exact pair the game loads.
//
// PNG codec lives here (not in the browser) because canvas roundtrips are
// lossy for semi-transparent pixels (premultiplied alpha).
import { readdir, unlink } from "node:fs/promises";
import { BLOCK_SPRITE_GROUPS, ENTITY_SPRITES } from "../../src/atlasManifest";
import { decodePng, encodePng } from "../png";
import index from "./index.html";

const ASSETS = `${import.meta.dir}/../../src/assets`;
const PRACTICE = `${import.meta.dir}/practice`;
const REFS = `${PRACTICE}/refs`;
const PALETTES = `${import.meta.dir}/palettes`;
const MAX_SHEET_WIDTH = 256;

interface WireSprite {
  name: string;
  w: number;
  h: number;
  rgba: string; // base64
}

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const unb64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));

async function readAtlas(): Promise<{ tilePx: number; sprites: WireSprite[] }> {
  const meta = await Bun.file(`${ASSETS}/atlas.json`).json();
  const png = decodePng(new Uint8Array(await Bun.file(`${ASSETS}/atlas.png`).arrayBuffer()));
  if (png.width !== meta.width || png.height !== meta.height)
    throw new Error(`atlas.json says ${meta.width}×${meta.height} but atlas.png is ${png.width}×${png.height}`);

  const sprites: WireSprite[] = [];
  for (const [name, rect] of Object.entries(meta.sprites as Record<string, number[]>)) {
    const [x, y, w, h] = rect as [number, number, number, number];
    const rgba = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row++) {
      const src = ((y + row) * png.width + x) * 4;
      rgba.set(png.rgba.subarray(src, src + w * 4), row * w * 4);
    }
    sprites.push({ name, w, h, rgba: b64(rgba) });
  }
  return { tilePx: meta.tilePx, sprites };
}

// shelf-pack in the given order (keeps variants adjacent; waste is negligible)
async function writeAtlas(tilePx: number, sprites: { name: string; w: number; h: number; rgba: Uint8Array }[]) {
  const rects: Record<string, [number, number, number, number]> = {};
  let x = 0, y = 0, rowH = 0, width = 0;
  for (const s of sprites) {
    if (x > 0 && x + s.w > MAX_SHEET_WIDTH) {
      x = 0;
      y += rowH;
      rowH = 0;
    }
    rects[s.name] = [x, y, s.w, s.h];
    x += s.w;
    rowH = Math.max(rowH, s.h);
    width = Math.max(width, x);
  }
  const height = y + rowH;

  const sheet = new Uint8Array(width * height * 4);
  for (const s of sprites) {
    const [sx, sy] = rects[s.name]!;
    for (let row = 0; row < s.h; row++) {
      sheet.set(s.rgba.subarray(row * s.w * 4, (row + 1) * s.w * 4), ((sy + row) * width + sx) * 4);
    }
  }

  await Bun.write(`${ASSETS}/atlas.png`, encodePng(width, height, sheet));
  await Bun.write(
    `${ASSETS}/atlas.json`,
    JSON.stringify({ tilePx, width, height, sprites: rects }, null, 2) + "\n",
  );
  return { width, height };
}

const json = (data: unknown, status = 200) => Response.json(data, { status });

// ---------- practice workspace ----------
// One PNG per scratch sprite in tools/studio/practice/. Deliberately separate
// from the atlas: nothing here can ever reach the game.

const listPngs = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile() && e.name.endsWith(".png")).map((e) => e.name).sort();
};

async function readPractice(): Promise<{ sprites: WireSprite[] }> {
  const sprites: WireSprite[] = [];
  for (const file of await listPngs(PRACTICE)) {
    const png = decodePng(new Uint8Array(await Bun.file(`${PRACTICE}/${file}`).arrayBuffer()));
    sprites.push({ name: file.replace(/\.png$/, ""), w: png.width, h: png.height, rgba: b64(png.rgba) });
  }
  return { sprites };
}

async function writePractice(sprites: { name: string; w: number; h: number; rgba: Uint8Array }[]) {
  for (const s of sprites) {
    await Bun.write(`${PRACTICE}/${s.name}.png`, encodePng(s.w, s.h, s.rgba));
  }
  // drop files for sprites removed in the editor; refs/ is a subdirectory and
  // is never touched
  const keep = new Set(sprites.map((s) => `${s.name}.png`));
  for (const file of await listPngs(PRACTICE)) {
    if (keep.has(file)) continue;
    await unlink(`${PRACTICE}/${file}`);
    console.log(`practice: removed ${file}`);
  }
  return { count: sprites.length };
}

function parseSprites(body: { tilePx: number; sprites: WireSprite[] }) {
  if (!Number.isInteger(body.tilePx) || body.tilePx < 1) throw new Error("bad tilePx");
  if (!Array.isArray(body.sprites) || body.sprites.length === 0) throw new Error("no sprites");
  const seen = new Set<string>();
  return body.sprites.map((s) => {
    if (typeof s.name !== "string" || !/^[\w.-]+$/.test(s.name)) throw new Error(`bad sprite name ${JSON.stringify(s.name)}`);
    if (seen.has(s.name)) throw new Error(`duplicate sprite name ${s.name}`);
    seen.add(s.name);
    if (!Number.isInteger(s.w) || !Number.isInteger(s.h) || s.w < 1 || s.h < 1 || s.w > 256 || s.h > 256)
      throw new Error(`bad size ${s.w}×${s.h} for ${s.name}`);
    const rgba = unb64(s.rgba);
    if (rgba.length !== s.w * s.h * 4) throw new Error(`${s.name}: expected ${s.w * s.h * 4} bytes, got ${rgba.length}`);
    return { name: s.name, w: s.w, h: s.h, rgba };
  });
}

const server = Bun.serve({
  port: 5180,
  development: true,
  routes: {
    "/": index,
    "/api/atlas": {
      GET: async () => json(await readAtlas()),
      PUT: async (req) => {
        const body = await req.json();
        const sprites = parseSprites(body);
        const packed = await writeAtlas(body.tilePx, sprites);
        console.log(`saved atlas: ${packed.width}×${packed.height}, ${sprites.length} sprites`);
        return json(packed);
      },
    },
    // what the game requires of the atlas, straight from the block registry
    "/api/manifest": {
      GET: () =>
        json({
          blockGroups: BLOCK_SPRITE_GROUPS.map((g) => g.name),
          entitySprites: ENTITY_SPRITES,
        }),
    },
    // palettes live on disk so they are versioned with the project rather than
    // stranded in one browser's localStorage
    "/api/palettes": {
      GET: async () => {
        const entries = await readdir(PALETTES, { withFileTypes: true }).catch(() => []);
        const files = entries.filter((e) => e.isFile() && e.name.endsWith(".hex")).map((e) => e.name).sort();
        const palettes = [];
        for (const file of files) {
          palettes.push({ name: file.replace(/\.hex$/, ""), text: await Bun.file(`${PALETTES}/${file}`).text() });
        }
        return json({ palettes });
      },
    },
    "/api/practice": {
      GET: async () => json(await readPractice()),
      PUT: async (req) => {
        const body = await req.json();
        const sprites = parseSprites({ tilePx: 16, sprites: body.sprites });
        return json(await writePractice(sprites));
      },
    },
    "/api/practice/refs": {
      GET: async () => json({ refs: await listPngs(REFS) }),
      POST: async (req) => {
        const name = new URL(req.url).searchParams.get("name") ?? "";
        if (!/^[\w.-]+\.png$/.test(name)) return json({ error: "bad ref filename" }, 400);
        const bytes = new Uint8Array(await req.arrayBuffer());
        decodePng(bytes); // reject anything the studio can't actually show
        await Bun.write(`${REFS}/${name}`, bytes);
        return json({ name });
      },
    },
    "/api/practice/refs/:name": async (req) => {
      const { name } = req.params;
      if (!/^[\w.-]+\.png$/.test(name)) return json({ error: "bad ref filename" }, 400);
      const file = Bun.file(`${REFS}/${name}`);
      if (!(await file.exists())) return json({ error: "no such reference" }, 404);
      return new Response(file, { headers: { "Content-Type": "image/png" } });
    },
    // lossless import/export for external tools (Aseprite etc.)
    "/api/png/decode": {
      POST: async (req) => {
        const png = decodePng(new Uint8Array(await req.arrayBuffer()));
        return json({ w: png.width, h: png.height, rgba: b64(png.rgba) });
      },
    },
    "/api/png/encode": {
      POST: async (req) => {
        const { w, h, rgba } = await req.json();
        const bytes = unb64(rgba);
        if (bytes.length !== w * h * 4) return json({ error: "rgba length mismatch" }, 400);
        return new Response(encodePng(w, h, bytes), { headers: { "Content-Type": "image/png" } });
      },
    },
  },
  error(err) {
    console.error(err);
    return json({ error: String(err instanceof Error ? err.message : err) }, 400);
  },
});

console.log(`atlas studio: ${server.url}`);
console.log(`  atlas    ${ASSETS}/atlas.{png,json}`);
console.log(`  practice ${PRACTICE}/  (scratch work; refs in refs/)`);
