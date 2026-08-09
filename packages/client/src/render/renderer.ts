import { perf, type WorldState } from "@game/shared";
import type { GameAtlas } from "../assets";
import { createCameraWindow } from "./cameraWindow";
import { createEntityPass, type EntityDraw } from "./entityPass";
import { createAtlasTexture } from "./glx";
import { createGpuTimers } from "./gpuTimers";
import { createProjection, type Camera } from "./projection";
import { createTilePass } from "./tilePass";
import { createWarpPass } from "./warpPass";

// The pipeline established by spikes/render-spike.html:
//   1. tilePass: stamp tiles axis-aligned into a flat camera-window texture
//   2. warpPass: one fragment-shader pass warps it to the screen
//   3. entityPass: dynamic entities at screen resolution on top
// World-anchored raw-nearest pixels; the camera counter-rotates, so texels
// near screen center stay axis-aligned. cameraWindow decides when pass 1
// runs; projection owns the log-polar math the passes share.

export { MAX_ZOOM, MIN_ZOOM } from "./cameraWindow";
export type { Camera } from "./projection";
export type { EntityDraw } from "./entityPass";

export function createRenderer(canvas: HTMLCanvasElement, world: WorldState, atlas: GameAtlas) {
  const glMaybe = canvas.getContext("webgl2", { antialias: false });
  if (!glMaybe) throw new Error("WebGL2 not available");
  const gl = glMaybe;

  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const proj = createProjection(world.config);
  const win = createCameraWindow(proj, atlas.tilePx, maxTex);
  const atlasTex = createAtlasTexture(gl, atlas.image);
  const tiles = createTilePass(gl, proj, win, atlas, atlasTex);
  const warp = createWarpPass(gl, proj, win, canvas);
  const entities = createEntityPass(gl, proj, canvas, atlasTex);
  const gpu = createGpuTimers(gl);

  function resize(): void {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    win.markDirty();
  }
  addEventListener("resize", resize);
  resize();

  // every setTile bumps world.rev, so a stale tile buffer is impossible —
  // no caller has to remember to invalidate anything
  let drawnRev = world.rev;

  const dbgExt = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    playerSprite: atlas.sprite("player"),
    cursorSprite: atlas.sprite("cursor"),
    gpu,
    glInfo: {
      gpu: dbgExt ? (gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) as string) : "masked",
      maxTextureSize: maxTex,
      timerQueries: gpu.available,
    },
    screenToWorld(cam: Camera, clientX: number, clientY: number): { u: number; v: number } {
      return proj.screenToWorld(cam, clientX, clientY, canvas);
    },
    render(w: WorldState, cam: Camera, ents: EntityDraw[], now: number): void {
      gpu.poll();
      if (w.rev !== drawnRev) {
        drawnRev = w.rev;
        win.markDirty();
      }
      if (win.update(cam)) {
        gpu.begin("tiles");
        tiles.draw(w);
        gpu.end();
      }
      const frame = proj.frame(cam, canvas.width);
      gpu.begin("warp");
      warp.draw(frame, tiles.texture, now);
      gpu.end();
      gpu.begin("entities");
      perf.begin("entities");
      for (const e of ents) entities.draw(frame, e);
      perf.end("entities");
      gpu.end();
    },
  };
}
