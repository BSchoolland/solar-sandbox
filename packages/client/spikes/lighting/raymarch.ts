import { wrapDelta } from "@game/shared";
import { paramDefaults, type LightEngine } from "./engines";

// Raymarched lighting: every tile asks "what can I actually see?" The sky
// term is a blend of rays fired at the sun (directional — cliffs cast
// shadows, cave mouths beam when the sun lines up) and a fan of ambient rays
// across the sky dome. Torches cast line-of-sight shadows. Unlike flood,
// light does not ooze around corners — and the lightmap depends on where the
// sun is (needsSun).
//
// Light travels straight in world xy, which is a *curve* in log-polar tile
// space. Long rays (sun, ambient) march as parabolas: constant sideways
// velocity plus centrifugal lift du²/Rt — the second-order approximation of
// a world-straight line, and the reason a grazing dawn ray escapes to space
// instead of hugging the surface forever. Torch rays are short and stay
// straight.

const PARAMS = [
  { key: "airKeep", label: "keep · air / tile", min: 0.9, max: 1, step: 0.005, def: 0.98 },
  { key: "solidKeep", label: "keep · solid / tile", min: 0.2, max: 0.9, step: 0.01, def: 0.5 },
  { key: "directness", label: "sun directness", min: 0, max: 1, step: 0.05, def: 0.65 },
  { key: "sunRays", label: "sun rays", min: 1, max: 5, step: 1, def: 1 },
  { key: "sunSpread", label: "sun spread (rad)", min: 0, max: 0.26, step: 0.01, def: 0 },
  { key: "ambientRays", label: "ambient rays", min: 2, max: 9, step: 1, def: 5 },
  { key: "maxDist", label: "ray length (tiles)", min: 16, max: 96, step: 4, def: 48 },
  { key: "torch", label: "torch strength", min: 0, max: 2, step: 0.05, def: 1 },
  { key: "torchRadius", label: "torch radius", min: 4, max: 24, step: 1, def: 12 },
  { key: "coreGlow", label: "core glow", min: 0, max: 2, step: 0.05, def: 0.6 },
];

const STEP = 0.5; // tiles per march step
const DEAD = 0.01; // transmittance below this is black — stop marching

export function createRaymarch(): LightEngine {
  let airDist = new Float32Array(0);

  return {
    name: "raymarch",
    needsSun: true,
    params: PARAMS,
    values: paramDefaults(PARAMS),

    compute(ctx) {
      const { world, u0, v0, wc, wr, sources, sunPhi, out } = ctx;
      const p = this.values;
      const N = world.config.columns;
      const rows = world.config.rows;
      const DTH = (2 * Math.PI) / N;
      const Rt = N / (2 * Math.PI); // planet radius in tiles
      const fAir = Math.pow(p.airKeep, STEP);
      const fSolid = Math.pow(p.solidKeep, STEP);

      const solidAt = (u: number, v: number): boolean => {
        if (v < 0) return false;
        if (v >= rows) return true;
        const c = ((Math.floor(u) % N) + N) % N;
        return world.tiles[Math.floor(v) * N + c] !== 0;
      };

      // alpha is the ray's angle from local up, toward +u
      const trace = (u: number, v: number, alpha: number): number => {
        const du = Math.sin(alpha);
        let dAlt = Math.cos(alpha);
        let trans = 1;
        for (let s = 0; s < p.maxDist; s += STEP) {
          u += du * STEP;
          v -= dAlt * STEP;
          dAlt += ((du * du) / Rt) * STEP;
          if (v < -0.5) return trans; // escaped to open sky
          if (v >= rows) return 0; // the core blocks everything
          trans *= solidAt(u, v) ? fSolid : fAir;
          if (trans < DEAD) return 0;
        }
        return trans;
      };

      // Chamfer distance from the nearest air cell: tiles buried deeper than
      // any ray can survive skip the marching entirely — most of the window
      // is deep rock, and this is what keeps the engine interactive.
      const cells = wc * wr;
      if (airDist.length !== cells) airDist = new Float32Array(cells);
      for (let y = 0; y < wr; y++) {
        const worldRow = v0 + y;
        for (let x = 0; x < wc; x++) {
          const air = worldRow < 0 || world.tiles[worldRow * N + ((u0 + x) % N)] === 0;
          airDist[y * wc + x] = air ? 0 : 9999;
        }
      }
      const wrapCols = wc === N;
      const settle = (c: number, n: number): void => {
        if (airDist[n] + 1 < airDist[c]) airDist[c] = airDist[n] + 1;
      };
      for (let round = 0; round < 2; round++) {
        for (let y = 0; y < wr; y++) {
          const row = y * wc;
          if (wrapCols) settle(row, row + wc - 1);
          for (let x = 1; x < wc; x++) settle(row + x, row + x - 1);
          if (wrapCols) settle(row + wc - 1, row);
          for (let x = wc - 2; x >= 0; x--) settle(row + x, row + x + 1);
        }
        for (let x = 0; x < wc; x++) {
          for (let y = 1; y < wr; y++) settle(y * wc + x, (y - 1) * wc + x);
          for (let y = wr - 2; y >= 0; y--) settle(y * wc + x, (y + 1) * wc + x);
        }
      }
      const cutoff = Math.min(24, Math.ceil(Math.log(DEAD) / Math.log(p.solidKeep)) + 1);

      out.fill(0);

      // sky: sun rays + ambient dome fan per reachable cell
      const sunRays = Math.round(p.sunRays);
      const ambientRays = Math.round(p.ambientRays);
      for (let y = 0; y < wr; y++) {
        for (let x = 0; x < wc; x++) {
          const i = y * wc + x;
          if (airDist[i] > cutoff) continue;
          const cu = u0 + x + 0.5;
          const cv = v0 + y + 0.5;
          const alphaSun = sunPhi - cu * DTH; // 0 = sun straight overhead

          let sun = 0;
          for (let k = 0; k < sunRays; k++) {
            const off = sunRays === 1 ? 0 : (k / (sunRays - 1) - 0.5) * 2 * p.sunSpread;
            sun += trace(cu, cv, alphaSun + off);
          }
          sun /= sunRays;

          let ambient = 0;
          for (let k = 0; k < ambientRays; k++) {
            const alpha = (k / (ambientRays - 1) - 0.5) * 2.6; // ±75° of local up
            ambient += trace(cu, cv, alpha);
          }
          ambient /= ambientRays;

          const a = ambient * (1 - p.directness) + sun * p.directness;
          out[i * 4 + 3] = Math.min(255, a * 255);
        }
      }

      // torches: straight line-of-sight rays, quadratic falloff to the radius
      for (const s of sources) {
        const radius = p.torchRadius;
        const yLo = Math.max(0, Math.floor(s.v - radius) - v0);
        const yHi = Math.min(wr - 1, Math.ceil(s.v + radius) - v0);
        for (let y = yLo; y <= yHi; y++) {
          for (let x = 0; x < wc; x++) {
            const i = y * wc + x;
            if (airDist[i] > cutoff) continue;
            const cu = u0 + x + 0.5;
            const cv = v0 + y + 0.5;
            const du = wrapDelta(cu, s.u, N);
            const dv = s.v - cv;
            const d = Math.hypot(du, dv);
            if (d > radius) continue;
            let trans = 1;
            if (d > 0.5) {
              const n = Math.ceil(d / STEP);
              const su = du / n;
              const sv = dv / n;
              let u = cu;
              let v = cv;
              for (let k = 0; k < n && trans >= DEAD; k++) {
                u += su;
                v += sv;
                trans *= solidAt(u, v) ? fSolid : fAir;
              }
            }
            const fall = (1 - d / radius) ** 2 * p.torch * trans;
            if (fall <= 0) continue;
            out[i * 4] = Math.min(255, out[i * 4] + s.color[0] * fall * 255);
            out[i * 4 + 1] = Math.min(255, out[i * 4 + 1] + s.color[1] * fall * 255);
            out[i * 4 + 2] = Math.min(255, out[i * 4 + 2] + s.color[2] * fall * 255);
          }
        }
      }

      // core glow: transmittance straight down to the core boundary
      if (p.coreGlow > 0) {
        for (let y = 0; y < wr; y++) {
          const worldRow = v0 + y;
          const depth = rows - worldRow;
          if (depth > 12) continue;
          for (let x = 0; x < wc; x++) {
            const i = y * wc + x;
            let trans = 1;
            for (let r = worldRow + 1; r < rows && trans >= DEAD; r++) {
              trans *= world.tiles[r * N + ((u0 + x) % N)] === 0 ? p.airKeep : p.solidKeep;
            }
            const glow = p.coreGlow * trans;
            if (glow * 255 < 1) continue;
            out[i * 4] = Math.min(255, out[i * 4] + glow * 255);
            out[i * 4 + 1] = Math.min(255, out[i * 4 + 1] + glow * 0.55 * 255);
            out[i * 4 + 2] = Math.min(255, out[i * 4 + 2] + glow * 0.28 * 255);
          }
        }
      }
    },
  };
}
