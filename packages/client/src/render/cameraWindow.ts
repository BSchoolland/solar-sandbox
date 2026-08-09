import { wrapDelta } from "@game/shared";
import type { Camera, Projection } from "./projection";

// The tile buffer covers a window of tiles around the camera, not the
// planet: render cost is O(screen) at any planet size, and frames where
// nothing changed skip the tile pass entirely.

export const SKY_ROWS = 34; // buffered rows above the surface so airborne sprites exist

// Zoom clamp is renderer law: the window is sized against MIN_ZOOM, so
// zooming out further than this would out-run the buffered tiles.
export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 4;

export function createCameraWindow(proj: Projection, tilePx: number, maxTextureSize: number) {
  const { N, ROWS, S } = proj;

  // Cover the screen diagonal at max zoom-out. Tile screen size scales with
  // the viewport (tilePx derives from it), so only the aspect ratio
  // matters; 1.3 is headroom for resizing to a wider window. Rows below the
  // camera are smaller on screen by S each, so depth coverage is counted
  // row by row, and column count is taken at the deepest (smallest) row.
  const halfDiagTiles =
    (Math.hypot(innerWidth, innerHeight) / 2 / (Math.min(innerWidth, innerHeight) / 13.5) / MIN_ZOOM) * 1.3;
  let below = 0;
  for (let covered = 0, size = 1; covered < halfDiagTiles && below < ROWS + SKY_ROWS; below++) {
    covered += size;
    size *= S;
  }
  let above = 0;
  for (let covered = 0, size = 1; covered < halfDiagTiles && above < ROWS + SKY_ROWS; above++) {
    covered += size;
    size /= S;
  }
  // MARGIN tiles of slack on every side: the window redraws only when the
  // camera drifts MARGIN/2 from its center or a tile changes, never per frame
  const MARGIN = 16;
  const WR = Math.min(ROWS + SKY_ROWS, below + above + 2 * MARGIN);
  const WC = Math.min(N, 2 * Math.ceil(halfDiagTiles / Math.pow(S, below) + MARGIN));
  const BW = WC * tilePx;
  const BH = WR * tilePx;
  if (BW > maxTextureSize || BH > maxTextureSize) {
    throw new Error(`camera window ${BW}x${BH}px exceeds MAX_TEXTURE_SIZE ${maxTextureSize}`);
  }

  const win = {
    WC,
    WR,
    BW,
    BH,
    // origin in tiles: u0 wraps around the planet, v0 may reach SKY_ROWS
    // above the surface. dirty forces the first draw.
    u0: 0,
    v0: -SKY_ROWS,
    dirty: true,

    markDirty(): void {
      win.dirty = true;
    },

    // True when the buffer must be redrawn this frame: a tile changed
    // (markDirty) or the camera-centered origin drifted half the margin
    // from the drawn one. Axes the window fully spans pin to a constant
    // origin and never drift. Integer origins keep the buffer
    // texel-aligned, so redraws never shift world-anchored pixels.
    update(cam: Camera): boolean {
      const wantU0 = WC === N ? 0 : (((Math.round(cam.u - WC / 2) % N) + N) % N);
      const wantV0 = Math.max(-SKY_ROWS, Math.min(Math.round(cam.v - WR / 2), ROWS - WR));
      const drifted =
        Math.abs(wrapDelta(win.u0, wantU0, N)) > MARGIN / 2 ||
        Math.abs(wantV0 - win.v0) > MARGIN / 2;
      if (!win.dirty && !drifted) return false;
      win.u0 = wantU0;
      win.v0 = wantV0;
      win.dirty = false;
      return true;
    },
  };
  return win;
}

export type CameraWindow = ReturnType<typeof createCameraWindow>;
