import { perf, type WorldState } from "@game/shared";
import type { GameAtlas } from "../assets";
import { createCameraWindow } from "./cameraWindow";
import { createEntityPass, type EntityDraw } from "./entityPass";
import { createAtlasTexture } from "./glx";
import { createGpuTimers } from "./gpuTimers";
import { worldLightMaterials } from "./lightMaterials";
import { createLightmap, sunPhiAt, type LightSource } from "./lighting";
import { createProjection, type Camera } from "./projection";
import { createTilePass } from "./tilePass";
import { createWarpPass } from "./warpPass";
import { createWorldObjectLayers, syncWorldObjectLayers } from "./worldObjects";

// The pipeline established by spikes/render-spike.html:
//   1. tilePass: stamp tiles axis-aligned into a flat camera-window texture
//   2. warpPass: one fragment-shader pass warps it to the screen
//   3. entityPass: dynamic entities at screen resolution on top
// World objects (trees today) own passes of their own, registered as content
// and stamped into the same window texture between steps 1 and 2.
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

  const objectLayers = createWorldObjectLayers(
    { gl, proj, win, tilePx: atlas.tilePx },
    world.config,
  );
  syncWorldObjectLayers(objectLayers, world);
  const lightmap = createLightmap(
    world.config,
    win.WC,
    win.WR,
    worldLightMaterials(world, objectLayers.map((layer) => layer.lighting)),
  );
  const lightTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, lightTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, win.WC, win.WR, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // No light sources exist yet — torches arrive with items (build order 4).
  // When they do, mutating this array must also mark the window dirty.
  const sources: LightSource[] = [];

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
  let syncedObjectRev = world.objectRev;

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
    // world light at a position, e.g. to tint an entity via EntityDraw.tint
    lightAt(u: number, v: number): [number, number, number] {
      return lightmap.lightAt(u, v, win.u0, win.v0, sunPhiAt(world.tick));
    },
    render(w: WorldState, cam: Camera, ents: EntityDraw[], now: number): void {
      gpu.poll();
      if (w.objectRev !== syncedObjectRev) {
        syncedObjectRev = w.objectRev;
        syncWorldObjectLayers(objectLayers, w);
      }
      if (w.rev !== drawnRev) {
        drawnRev = w.rev;
        win.markDirty();
      }
      // every light-relevant change (tiles, window origin) redraws the
      // window, so the lightmap recomputes exactly when the tile pass does
      if (win.update(cam)) {
        gpu.begin("tiles");
        tiles.draw(w);
        for (const layer of objectLayers) layer.pass.draw(layer.objects, tiles.framebuffer);
        gpu.end();
        perf.begin("light");
        lightmap.compute(win.u0, win.v0, sources);
        gl.bindTexture(gl.TEXTURE_2D, lightTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, win.WC, win.WR, gl.RGBA, gl.UNSIGNED_BYTE, lightmap.out);
        perf.end("light");
      }
      const frame = proj.frame(cam, canvas.width);
      gpu.begin("warp");
      warp.draw(frame, tiles.texture, lightTex, sunPhiAt(w.tick), now);
      gpu.end();
      gpu.begin("entities");
      perf.begin("entities");
      for (const e of ents) entities.draw(frame, e);
      perf.end("entities");
      gpu.end();
    },
  };
}
