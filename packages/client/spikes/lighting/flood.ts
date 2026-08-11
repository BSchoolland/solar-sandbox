import { paramDefaults, type LightEngine } from "./engines";

// Terraria-family flood: light spreads cell to cell, multiplied by a keep
// factor at each step — near 1 through air, much lower through rock. Four
// channels flood together: RGB from local sources, A from the sky.
//
// Propagation is directional sweep relaxation (right, left, down, up), the
// classic trick: an in-place sweep carries light across the whole window in
// one pass along its direction, and a couple of rounds of all four settles
// diagonals. Cost is rounds × 4 × window cells — thousands, not millions.

const PARAMS = [
  { key: "skyAir", label: "sky keep · air", min: 0.8, max: 1, step: 0.005, def: 0.8 },
  { key: "skySolid", label: "sky keep · solid", min: 0.05, max: 0.95, step: 0.01, def: 0.3 },
  { key: "srcAir", label: "source keep · air", min: 0.7, max: 0.99, step: 0.005, def: 0.7 },
  { key: "srcSolid", label: "source keep · solid", min: 0.05, max: 0.95, step: 0.01, def: 0.3 },
  { key: "torch", label: "torch strength", min: 0, max: 2, step: 0.05, def: 1 },
  { key: "coreGlow", label: "core glow", min: 0, max: 2, step: 0.05, def: 0.6 },
  { key: "rounds", label: "sweep rounds", min: 1, max: 4, step: 1, def: 2 },
];

export function createFlood(): LightEngine {
  let solid = new Uint8Array(0);
  let sky = new Float32Array(0);
  let lr = new Float32Array(0);
  let lg = new Float32Array(0);
  let lb = new Float32Array(0);

  return {
    name: "flood",
    needsSun: false,
    params: PARAMS,
    values: paramDefaults(PARAMS),

    compute(ctx) {
      const { world, u0, v0, wc, wr, sources, out } = ctx;
      const p = this.values;
      const N = world.config.columns;
      const rows = world.config.rows;
      const cells = wc * wr;
      if (solid.length !== cells) {
        solid = new Uint8Array(cells);
        sky = new Float32Array(cells);
        lr = new Float32Array(cells);
        lg = new Float32Array(cells);
        lb = new Float32Array(cells);
      } else {
        sky.fill(0);
        lr.fill(0);
        lg.fill(0);
        lb.fill(0);
      }

      for (let y = 0; y < wr; y++) {
        const worldRow = v0 + y;
        for (let x = 0; x < wc; x++) {
          const i = y * wc + x;
          if (worldRow < 0) {
            solid[i] = 0;
            sky[i] = 1; // open sky above the surface
          } else {
            solid[i] = world.tiles[worldRow * N + ((u0 + x) % N)] === 0 ? 0 : 1;
          }
        }
        if (worldRow === rows - 1) {
          // the rock touching the core glows from below
          for (let x = 0; x < wc; x++) {
            const i = y * wc + x;
            lr[i] = p.coreGlow;
            lg[i] = p.coreGlow * 0.55;
            lb[i] = p.coreGlow * 0.28;
          }
        }
      }

      for (const s of sources) {
        const x = (((Math.floor(s.u) - u0) % N) + N) % N;
        const y = Math.floor(s.v) - v0;
        if (x >= wc || y < 0 || y >= wr) continue;
        const i = y * wc + x;
        lr[i] = Math.max(lr[i], s.color[0] * p.torch);
        lg[i] = Math.max(lg[i], s.color[1] * p.torch);
        lb[i] = Math.max(lb[i], s.color[2] * p.torch);
      }

      const relax = (c: number, n: number): void => {
        const keepSky = solid[c] ? p.skySolid : p.skyAir;
        const keepSrc = solid[c] ? p.srcSolid : p.srcAir;
        const s = sky[n] * keepSky;
        if (s > sky[c]) sky[c] = s;
        const r = lr[n] * keepSrc;
        if (r > lr[c]) lr[c] = r;
        const g = lg[n] * keepSrc;
        if (g > lg[c]) lg[c] = g;
        const b = lb[n] * keepSrc;
        if (b > lb[c]) lb[c] = b;
      };

      // horizontal sweeps wrap only when the window is the whole planet
      const wrap = wc === N;
      for (let round = 0; round < Math.round(p.rounds); round++) {
        for (let y = 0; y < wr; y++) {
          const row = y * wc;
          if (wrap) relax(row, row + wc - 1);
          for (let x = 1; x < wc; x++) relax(row + x, row + x - 1);
          if (wrap) relax(row + wc - 1, row);
          for (let x = wc - 2; x >= 0; x--) relax(row + x, row + x + 1);
        }
        for (let x = 0; x < wc; x++) {
          for (let y = 1; y < wr; y++) relax(y * wc + x, (y - 1) * wc + x);
          for (let y = wr - 2; y >= 0; y--) relax(y * wc + x, (y + 1) * wc + x);
        }
      }

      for (let i = 0; i < cells; i++) {
        out[i * 4] = Math.min(255, lr[i] * 255);
        out[i * 4 + 1] = Math.min(255, lg[i] * 255);
        out[i * 4 + 2] = Math.min(255, lb[i] * 255);
        out[i * 4 + 3] = Math.min(255, sky[i] * 255);
      }
    },
  };
}
