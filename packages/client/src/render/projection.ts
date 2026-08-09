import { ringRatio, type PlanetConfig } from "@game/shared";

// The log-polar projection for one planet: tile space (u, v) <-> world xy.
// Nothing outside src/render may reason in world xy — all game logic lives
// in tile space; the round planet is purely this projection.

// surface radius in world units; arbitrary render-side scale
const R = 1000;

export interface Camera {
  u: number;
  v: number;
  zoom: number; // user zoom multiplier
}

// the camera resolved for one frame, in world terms
export interface CameraFrame {
  th: number; // camera angle (radians)
  x: number; // camera position in world xy
  y: number;
  zoomDev: number; // device px per world unit
}

export function createProjection(config: PlanetConfig) {
  const N = config.columns;
  const ROWS = config.rows;
  const S = ringRatio(N);
  const LNS = Math.log(S);
  const DTH = (2 * Math.PI) / N;
  const CORE_R = R * Math.pow(S, ROWS);

  const radAt = (v: number): number => R * Math.pow(S, v);

  // zoom follows depth: a tile is ~1/13.5 of the short viewport edge at
  // zoom 1, at every depth
  function frame(cam: Camera, canvasWidth: number): CameraFrame {
    const rp = radAt(cam.v);
    const th = cam.u * DTH;
    const tilePx = Math.min(innerWidth, innerHeight) / 13.5;
    const zoomDev = ((tilePx / (DTH * rp)) * cam.zoom * canvasWidth) / innerWidth;
    return { th, x: Math.cos(th) * rp, y: Math.sin(th) * rp, zoomDev };
  }

  // the warp's forward map, run backward: client px -> tile coordinates
  function screenToWorld(
    cam: Camera,
    clientX: number,
    clientY: number,
    canvas: HTMLCanvasElement,
  ): { u: number; v: number } {
    const f = frame(cam, canvas.width);
    const dpr = canvas.width / innerWidth;
    const dx = (clientX * dpr - canvas.width / 2) / f.zoomDev;
    const dy = (clientY * dpr - canvas.height / 2) / f.zoomDev;
    const ang = Math.PI / 2 + f.th;
    const x = f.x + Math.cos(ang) * dx - Math.sin(ang) * dy;
    const y = f.y + Math.sin(ang) * dx + Math.cos(ang) * dy;
    const r = Math.hypot(x, y);
    const v = Math.log(r / R) / LNS;
    const theta = Math.atan2(y, x);
    const u = (((theta / DTH) % N) + N) % N; // into [0, N), like all positions
    return { u, v };
  }

  return { N, ROWS, S, LNS, DTH, R, CORE_R, radAt, frame, screenToWorld };
}

export type Projection = ReturnType<typeof createProjection>;
