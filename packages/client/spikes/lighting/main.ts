import {
  createPlayer,
  DEFAULT_PLANET,
  generatePlanet,
  mulberry32,
  perf,
  PLAYER,
  setTile,
  STONE,
  stepPlayer,
  TICK_HZ,
  tileAt,
  wrapDelta,
} from "@game/shared";
import { loadAtlas } from "../../src/assets";
import { createInput } from "../../src/input";
import { createCameraWindow, MAX_ZOOM, MIN_ZOOM, SKY_ROWS } from "../../src/render/cameraWindow";
import { createEntityPass, type EntityDraw } from "../../src/render/entityPass";
import { createAtlasTexture } from "../../src/render/glx";
import { createGpuTimers } from "../../src/render/gpuTimers";
import { createProjection } from "../../src/render/projection";
import { createTilePass } from "../../src/render/tilePass";
import type { LightSource } from "./engines";
import { createFlood } from "./flood";
import { createFullbright } from "./fullbright";
import { createRaymarch } from "./raymarch";
import { createLightWarp } from "./lightWarp";
import { createPanel, DEFAULT_SETTINGS } from "./panel";

// The lighting lab: the real renderer minus the network, plus a forked warp
// pass that samples two engine lightmaps side by side. Local world, free
// digging (no reach limit — it's a lab), torch placement, scrubbable sun.
//
//   bun run client → http://localhost:5173/lighting.html
//   ?seed= ?columns= ?rows= ?u=

const canvas = document.getElementById("game") as HTMLCanvasElement;
const hud = document.getElementById("hud")!;
const panelHost = document.getElementById("panel")!;

const params = new URLSearchParams(location.search);
const num = (key: string, fallback: number): number => {
  const v = Number(params.get(key) ?? fallback);
  if (!Number.isFinite(v)) throw new Error(`bad ?${key}=`);
  return v;
};
const world = generatePlanet({
  seed: num("seed", DEFAULT_PLANET.seed),
  columns: num("columns", DEFAULT_PLANET.columns),
  rows: num("rows", DEFAULT_PLANET.rows),
});
const N = world.config.columns;
const ROWS = world.config.rows;
const player = createPlayer(world, num("u", 60.5));
const input = createInput(canvas);
const atlas = await loadAtlas();

const glMaybe = canvas.getContext("webgl2", { antialias: false });
if (!glMaybe) throw new Error("WebGL2 not available");
const gl = glMaybe;
const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
const proj = createProjection(world.config);
const win = createCameraWindow(proj, atlas.tilePx, maxTex);
const atlasTex = createAtlasTexture(gl, atlas.image);
const tiles = createTilePass(gl, proj, win, atlas, atlasTex);
const warp = createLightWarp(gl, proj, win, canvas);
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

// ---- engines and their lightmap textures ----

const engines = [createFullbright(), createFlood(), createRaymarch()];
const settings = {
  ...DEFAULT_SETTINGS,
  sunT: num("sun", DEFAULT_SETTINGS.sunT),
  engine: num("engine", DEFAULT_SETTINGS.engine),
};
let paramsRev = 0;
const panel = createPanel(panelHost, engines, settings, () => paramsRev++);

function createLightTexture(): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, win.WC, win.WR, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}
const lightTex = createLightTexture();
const scratch = new Uint8Array(win.WC * win.WR * 4);
let lightKey = "";
let computeMs = 0;

const sources: LightSource[] = [];
let sourcesRev = 0;

function ensureLight(): void {
  const engine = engines[settings.engine];
  // sun-dependent engines recompute as the sun moves, in 1/200-day buckets
  const sun = engine.needsSun ? `:${Math.round(settings.sunT * 200)}` : "";
  const key = `${engine.name}:${world.rev}:${win.u0}:${win.v0}:${sourcesRev}:${paramsRev}${sun}`;
  if (lightKey === key) return;
  lightKey = key;
  const t0 = performance.now();
  engine.compute({
    world,
    u0: win.u0,
    v0: win.v0,
    wc: win.WC,
    wr: win.WR,
    sources,
    sunPhi: settings.sunT * 2 * Math.PI,
    out: scratch,
  });
  computeMs = performance.now() - t0;
  gl.bindTexture(gl.TEXTURE_2D, lightTex);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, win.WC, win.WR, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
}

// CPU twin of the shader's light path (skyLightColor + gamma + floor — keep
// in sync with lightWarp.ts) so entities sit in the same tonal world as the
// tiles behind them. Bilinear over the active lightmap, like the sampler.
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function skyLightColor(e: number): [number, number, number] {
  const night = [0.1, 0.12, 0.22];
  const noon = [1, 0.97, 0.92];
  const dawn = [1, 0.45, 0.22];
  const d = smoothstep(0, 0.35, e);
  const day = smoothstep(-0.1, 0.15, e);
  return [0, 1, 2].map((i) => {
    const dayCol = dawn[i] + (noon[i] - dawn[i]) * d;
    return night[i] + (dayCol - night[i]) * day;
  }) as [number, number, number];
}
function lightAt(u: number, v: number): [number, number, number] {
  const sx = Math.min(Math.max((((u - win.u0) % N) + N) % N - 0.5, 0), win.WC - 1.001);
  const sy = Math.min(Math.max(v - win.v0 - 0.5, 0), win.WR - 1.001);
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const bil = (c: number): number => {
    const t = (x: number, y: number) => scratch[(y * win.WC + x) * 4 + c] / 255;
    const top = t(x0, y0) * (1 - fx) + t(x0 + 1, y0) * fx;
    const bot = t(x0, y0 + 1) * (1 - fx) + t(x0 + 1, y0 + 1) * fx;
    return top * (1 - fy) + bot * fy;
  };
  const sky = skyLightColor(Math.cos(u * proj.DTH - settings.sunT * 2 * Math.PI));
  const a = bil(3);
  return [0, 1, 2].map((c) => {
    const light = Math.pow(bil(c) + sky[c] * a, settings.gamma);
    return settings.floorV + (1 - settings.floorV) * light;
  }) as [number, number, number];
}

// ---- lab interactions ----

const TORCH_COLORS: [string, [number, number, number]][] = [
  ["warm", [1.0, 0.75, 0.45]],
  ["cool", [0.55, 0.7, 1.0]],
  ["green", [0.5, 1.0, 0.55]],
  ["magenta", [1.0, 0.4, 0.9]],
];
let torchIdx = 0;

// ?torches=N scatters demo torches in caves near spawn — headless screenshots
// can't click, and a lit cave is the shot that matters
{
  const rng = mulberry32(world.config.seed);
  for (let placed = 0, tries = 0; placed < num("torches", 0) && tries < 4000; tries++) {
    const u = Math.floor(player.u + (rng() * 2 - 1) * 18);
    const v = 4 + Math.floor(rng() * (ROWS - 8));
    if (tileAt(world, u, v) !== 0) continue;
    sources.push({ u: u + 0.5, v: v + 0.5, color: TORCH_COLORS[placed % 4][1] });
    placed++;
  }
}

let zoom = 1;
addEventListener(
  "wheel",
  (e) => {
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * Math.pow(1.0015, -e.deltaY)));
  },
  { passive: true },
);

let fly = false;
let flyU = player.u;
let flyV = player.v;
let placing = false;
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  if (e.button === 2) placing = true;
});
addEventListener("pointerup", (e) => {
  if (e.button === 2) placing = false;
});

const aimTile = (): { tu: number; tv: number } => {
  const pt = input.pointer();
  const cam = camera();
  const aim = proj.screenToWorld(cam, pt.x, pt.y, canvas);
  return { tu: Math.floor(aim.u), tv: Math.floor(aim.v) };
};

addEventListener("keydown", (e) => {
  const digit = e.code.startsWith("Digit") ? Number(e.code.slice(5)) - 1 : -1;
  if (digit >= 0 && digit < engines.length) panel.setEngine(digit);
  if (e.code === "KeyF") {
    fly = !fly;
    if (fly) {
      const cam = camera();
      flyU = cam.u;
      flyV = cam.v;
    }
  }
  if (e.code === "KeyC") torchIdx = (torchIdx + 1) % TORCH_COLORS.length;
  if (e.code === "KeyT") {
    const { tu, tv } = aimTile();
    const hit = sources.findIndex(
      (s) => Math.hypot(wrapDelta(s.u, tu + 0.5, N), s.v - (tv + 0.5)) < 0.75,
    );
    if (hit >= 0) sources.splice(hit, 1);
    else sources.push({ u: tu + 0.5, v: tv + 0.5, color: TORCH_COLORS[torchIdx][1] });
    sourcesRev++;
  }
});

// ---- frame loop ----

const lerpU = (a: number, b: number, t: number): number => a + wrapDelta(a, b, N) * t;
const msPerTick = 1000 / TICK_HZ;
let drawnRev = world.rev;
let last = performance.now();
let acc = 0;
let prevU = player.u;
let prevV = player.v;
let fps = 60;
let lastAction = 0;
let simT = 0; // interp fraction of the current tick

function camera(): { u: number; v: number; zoom: number } {
  if (fly) return { u: flyU, v: flyV, zoom };
  return { u: lerpU(prevU, player.u, simT), v: prevV + (player.v - prevV) * simT, zoom };
}

function frame(now: number): void {
  perf.beginFrame();
  const dt = Math.min(now - last, 250);
  fps = fps * 0.95 + (1000 / Math.max(dt, 0.1)) * 0.05;
  last = now;
  acc += dt;
  perf.begin("sim");
  while (acc >= msPerTick) {
    acc -= msPerTick;
    const frameInput = input.sample();
    if (fly) {
      const speed = (30 / zoom) * (1 / TICK_HZ);
      flyU = (((flyU + frameInput.moveX * speed) % N) + N) % N;
      flyV += (frameInput.moveY - (frameInput.jump ? 1 : 0)) * speed;
      flyV = Math.max(-SKY_ROWS + 1, Math.min(ROWS - 1, flyV));
    } else {
      prevU = player.u;
      prevV = player.v;
      stepPlayer(world, player, frameInput);
    }
  }
  perf.end("sim");
  simT = acc / msPerTick;

  if (settings.playing) {
    settings.sunT = (settings.sunT + dt / 1000 / settings.daySeconds) % 1;
    panel.syncSun();
  }

  const { tu, tv } = aimTile();
  const aimInWorld = tv >= 0 && tv < ROWS;
  if (aimInWorld && now - lastAction > 80) {
    if (input.sample().use && tileAt(world, tu, tv) !== 0) {
      setTile(world, tu, tv, 0);
      lastAction = now;
    } else if (placing && tileAt(world, tu, tv) === 0) {
      setTile(world, tu, tv, STONE.id);
      lastAction = now;
    }
  }

  const cam = camera();
  gpu.poll();
  if (world.rev !== drawnRev) {
    drawnRev = world.rev;
    win.markDirty();
  }
  if (win.update(cam)) {
    gpu.begin("tiles");
    tiles.draw(world);
    gpu.end();
  }
  perf.begin("light");
  ensureLight();
  perf.end("light");

  const frameCam = proj.frame(cam, canvas.width);
  gpu.begin("warp");
  warp.draw(
    frameCam,
    tiles.texture,
    lightTex,
    {
      sunPhi: settings.sunT * 2 * Math.PI,
      chunky: settings.chunky ? 1 : 0,
      floorV: settings.floorV,
      quant: settings.quant,
      dither: settings.dither,
      gamma: settings.gamma,
    },
    now,
  );
  gpu.end();

  const spriteH = PLAYER.height + 0.1;
  const spriteW = spriteH * (16 / 24);
  const drawU = fly ? player.u : cam.u;
  const drawV = fly ? player.v : cam.v;
  const draws: EntityDraw[] = [
    {
      u: drawU,
      v: drawV - 0.05,
      widthTiles: spriteW,
      heightTiles: spriteH,
      sprite: atlas.sprite("player"),
      flipX: player.facing < 0,
      tint: lightAt(drawU, drawV - 0.4), // sample at the chest, not the feet
    },
  ];
  for (const s of sources) {
    draws.push({
      u: s.u,
      v: s.v,
      widthTiles: 0.55,
      heightTiles: 0.55,
      sprite: atlas.sprite("cursor"),
      flipX: false,
    });
  }
  if (aimInWorld) {
    draws.push({
      u: tu + 0.5,
      v: tv + 0.5,
      widthTiles: 1,
      heightTiles: 1,
      sprite: atlas.sprite("cursor"),
      flipX: false,
    });
  }
  gpu.begin("entities");
  for (const d of draws) entities.draw(frameCam, d);
  gpu.end();
  perf.endFrame();

  const elev = Math.cos(cam.u * proj.DTH - settings.sunT * 2 * Math.PI);
  const engine = engines[settings.engine];
  hud.textContent =
    `u ${cam.u.toFixed(2)}  v ${cam.v.toFixed(2)}  fps ${fps.toFixed(0)}` +
    `  ${fly ? "FLY" : player.hanging ? "hanging" : player.grounded ? "grounded" : "air"}\n` +
    `sun elev ${elev.toFixed(2)} · torch ${TORCH_COLORS[torchIdx][0]} (${sources.length} placed)\n` +
    `[${settings.engine + 1}] ${engine.name} · compute ${computeMs.toFixed(2)}ms\n` +
    `${perf.summary()}\n${gpu.summary()}\n` +
    `LMB dig · RMB place · T torch · C torch color · F fly · 1-${engines.length} engine · wheel zoom`;

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
