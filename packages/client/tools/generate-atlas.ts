// Generates the placeholder sprite atlas: src/assets/atlas.png + atlas.json.
// Run with `bun run gen-atlas` from packages/client.
//
// The game only ever loads the PNG + JSON pair — it never runs this script.
// Hand-made art replaces the PNG through the same format; this whole file is
// disposable placeholder tooling.
import { deflateSync } from "node:zlib";
import { DIRT, GRASS, mulberry32, STONE } from "@game/shared";

const TILE = 16;
const rnd = mulberry32(987654321);

// ---------- pixel sheet ----------
type RGB = [number, number, number];
const rgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const shade = (c: RGB, f: number): RGB => [
  Math.min(255, (c[0] * f) | 0),
  Math.min(255, (c[1] * f) | 0),
  Math.min(255, (c[2] * f) | 0),
];

class Sheet {
  readonly data: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8Array(width * height * 4);
  }
  set(x: number, y: number, c: RGB, a = 255): void {
    const i = (y * this.width + x) * 4;
    this.data[i] = c[0];
    this.data[i + 1] = c[1];
    this.data[i + 2] = c[2];
    this.data[i + 3] = a;
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, a = 255): void {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) this.set(xx, yy, c, a);
  }
  outline(x: number, y: number, w: number, h: number, c: RGB, a = 255): void {
    for (let xx = x; xx < x + w; xx++) {
      this.set(xx, y, c, a);
      this.set(xx, y + h - 1, c, a);
    }
    for (let yy = y; yy < y + h; yy++) {
      this.set(x, yy, c, a);
      this.set(x + w - 1, yy, c, a);
    }
  }
}

// ---------- tile art ----------
// The look established by spikes/render-spike.html: deliberately detailed
// (grains, dither, 1px outlines) so rendering artifacts have edges to show on.

// scatter darker and lighter grains over the base fill
function speckle(s: Sheet, ox: number, base: RGB): void {
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const r = rnd();
      if (r < 0.1) s.set(ox + x, y, shade(base, 0.82));
      else if (r < 0.16) s.set(ox + x, y, shade(base, 1.15));
    }
}

// checkerboard-darken the bottom three rows for a hint of depth
function ditherBottom(s: Sheet, ox: number, base: RGB): void {
  for (let y = TILE - 3; y < TILE; y++)
    for (let x = y & 1; x < TILE; x += 2) s.set(ox + x, y, shade(base, 0.75));
}

// grass height random-walks between 2 and 5 px across the tile, with
// occasional darker blades hanging one px below the cap
function grassCap(s: Sheet, ox: number): void {
  const light = rgb("#6bc86b");
  const mid = rgb("#54b356");
  const blade = rgb("#3d8f44");
  let h = 3;
  for (let x = 0; x < TILE; x++) {
    h = Math.max(2, Math.min(5, h + ((rnd() * 3) | 0) - 1));
    for (let y = 0; y < h; y++) s.set(ox + x, y, rnd() < 0.25 ? light : mid);
    if (rnd() < 0.2) s.set(ox + x, h, blade);
  }
}

// one fissure random-walking from top to bottom
function crack(s: Sheet, ox: number, edge: RGB): void {
  let x = 3 + ((rnd() * 10) | 0);
  for (let y = 1; y < TILE - 2; y++) {
    s.set(ox + x, y, edge);
    x = Math.max(1, Math.min(TILE - 2, x + ((rnd() * 3) | 0) - 1));
  }
}

function groundTile(
  s: Sheet,
  ox: number,
  base: RGB,
  edge: RGB,
  opts: { grass?: boolean; cracks?: boolean },
): void {
  s.rect(ox, 0, TILE, TILE, base);
  speckle(s, ox, base);
  ditherBottom(s, ox, base);
  if (opts.grass) grassCap(s, ox);
  if (opts.cracks) crack(s, ox, edge);
  s.outline(ox, 0, TILE, TILE, edge);
  if (opts.grass) s.rect(ox, 0, TILE, 1, rgb("#2e6b33"));
}

// ---------- entity art ----------
// 16×24 astronaut, drawn facing right (the renderer flips for left)
function playerSprite(s: Sheet, ox: number): void {
  const body = rgb("#ffcf5c"), outline = rgb("#7a5a14"), visor = rgb("#39445f");
  const glint = rgb("#bfe3ff"), boot = rgb("#5a5f73");
  s.rect(ox + 3, 0, 10, 11, outline); // helmet
  s.rect(ox + 4, 11, 8, 9, outline);  // torso
  s.rect(ox + 4, 20, 3, 4, outline);  // legs
  s.rect(ox + 9, 20, 3, 4, outline);
  s.rect(ox + 4, 1, 8, 9, body);
  s.rect(ox + 5, 11, 6, 8, body);
  s.rect(ox + 7, 3, 4, 5, visor);     // visor toward facing direction
  s.rect(ox + 9, 4, 1, 2, glint);
  s.rect(ox + 4, 21, 3, 3, boot);
  s.rect(ox + 9, 21, 3, 3, boot);
}

// translucent square outline marking the mining target
function cursorSprite(s: Sheet, ox: number): void {
  s.rect(ox, 0, TILE, TILE, [255, 255, 255], 26);
  s.outline(ox, 0, TILE, TILE, [255, 255, 255], 230);
}

// ---------- sprite layout: one horizontal strip ----------
interface Entry {
  name: string;
  w: number;
  h: number;
  draw(s: Sheet, ox: number): void;
}
const entries: Entry[] = [];
const groundVariants = (name: string, bases: string[], edge: string, opts: { grass?: boolean; cracks?: boolean }) =>
  bases.forEach((base, i) =>
    entries.push({
      name: `${name}.${i}`,
      w: TILE,
      h: TILE,
      draw: (s, ox) => groundTile(s, ox, rgb(base), rgb(edge), opts),
    }),
  );

groundVariants(GRASS.name, ["#5fbf60", "#54b356", "#6bc86b"], "#2e6b33", { grass: true });
groundVariants(DIRT.name, ["#8a5a3b", "#7d5136", "#946345"], "#4a2d1c", {});
groundVariants(STONE.name, ["#8c8f9c", "#7f828f", "#989ba8", "#84879a"], "#43465a", { cracks: true });
entries.push({ name: "player", w: TILE, h: 24, draw: playerSprite });
entries.push({ name: "cursor", w: TILE, h: TILE, draw: cursorSprite });

const width = entries.reduce((sum, e) => sum + e.w, 0);
const height = Math.max(...entries.map((e) => e.h));
const sheet = new Sheet(width, height);
const sprites: Record<string, [number, number, number, number]> = {};
let x = 0;
for (const e of entries) {
  e.draw(sheet, x);
  sprites[e.name] = [x, 0, e.w, e.h];
  x += e.w;
}

// ---------- PNG encoding (no deps: node:zlib + CRC32 is all PNG needs) ----------
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

function encodePng(s: Sheet): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, s.width);
  dv.setUint32(4, s.height);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace

  // raw scanlines, each prefixed with filter byte 0 (None)
  const stride = s.width * 4;
  const raw = new Uint8Array(s.height * (stride + 1));
  for (let y = 0; y < s.height; y++) {
    raw.set(s.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let o = 0;
  for (const p of parts) {
    png.set(p, o);
    o += p.length;
  }
  return png;
}

// ---------- write ----------
const outDir = `${import.meta.dir}/../src/assets`;
await Bun.write(`${outDir}/atlas.png`, encodePng(sheet));
await Bun.write(
  `${outDir}/atlas.json`,
  JSON.stringify({ tilePx: TILE, width, height, sprites }, null, 2) + "\n",
);
console.log(`atlas: ${width}×${height}, ${entries.length} sprites -> ${outDir}/atlas.{png,json}`);
