import type { WorldState } from "@game/shared";

// The spike's core contract. Every engine fills the same lightmap, so the
// harness can run any two side by side and the warp needs one sampling path.
//
// The lightmap is one RGBA texel per camera-window tile:
//   RGB — light arriving from local sources (torches, the core)
//   A   — sky transmittance: how much of the sky's light reaches this tile
// The warp turns A into color per pixel: total = RGB + skyColor(sun, theta) * A.
// That split is why time of day animates without recomputing anything here.

export interface LightSource {
  u: number;
  v: number;
  color: [number, number, number];
}

export interface LightContext {
  world: WorldState;
  u0: number; // camera-window origin and size, in tiles
  v0: number;
  wc: number;
  wr: number;
  sources: LightSource[];
  sunPhi: number; // only meaningful to engines with needsSun
  out: Uint8Array; // RGBA per window tile, row-major from (u0, v0)
}

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  def: number;
}

export interface LightEngine {
  name: string;
  // True when the lightmap bakes the sun's *position* (directional shadows),
  // so moving the sun must trigger a recompute. Engines that only bake
  // transmittance stay valid all day.
  needsSun: boolean;
  params: ParamSpec[];
  values: Record<string, number>;
  compute(ctx: LightContext): void;
}

export const paramDefaults = (params: ParamSpec[]): Record<string, number> =>
  Object.fromEntries(params.map((p) => [p.key, p.def]));
