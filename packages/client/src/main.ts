import {
  createPlayer,
  MINE_REACH,
  perf,
  PLAYER,
  SERVER_PORT,
  STATE_SEND_HZ,
  stepPlayer,
  TICK_HZ,
  tileAt,
  wrapDelta,
} from "@game/shared";
import { loadAtlas } from "./assets";
import "./content";
import { createInput } from "./input";
import { connect, sampleRemote } from "./net";
import { createRenderer, MAX_ZOOM, MIN_ZOOM, type EntityDraw } from "./render/renderer";

// One client of the authoritative server (packages/server). The local sim
// steps only our own player — the client owns its own movement and reports
// it. The world is a mirror the server mutates; remote players are
// interpolated ghosts.
const canvas = document.getElementById("game") as HTMLCanvasElement;
const hud = document.getElementById("hud")!;

const params = new URLSearchParams(location.search);
const requestedPort = params.get("port");
const serverPort = requestedPort === null ? SERVER_PORT : Number(requestedPort);
if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65_535) {
  throw new Error(`invalid server port ${requestedPort}`);
}
const net = await connect(
  `ws://${location.hostname}:${serverPort}`,
  params.get("name") ?? "anon",
);
const world = net.world;
const player = createPlayer(world, Number(params.get("u") ?? 60.5));
const input = createInput(canvas);
const renderer = createRenderer(canvas, world, await loadAtlas());

setInterval(() => {
  if (net.connected) net.sendState(player);
}, 1000 / STATE_SEND_HZ);

let zoom = 1;
addEventListener(
  "wheel",
  (e) => {
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * Math.pow(1.0015, -e.deltaY)));
  },
  { passive: true },
);

const N = world.config.columns;
// shortest-path interpolation so the wrap seam doesn't cause a spin
const lerpU = (a: number, b: number, t: number): number => a + wrapDelta(a, b, N) * t;

const msPerTick = 1000 / TICK_HZ;
let last = performance.now();
let acc = 0;
let prevU = player.u;
let prevV = player.v;
let fps = 60;
let lastMine = 0;

function frame(now: number): void {
  perf.beginFrame();
  const dt = Math.min(now - last, 250); // cap so a background tab doesn't spiral
  fps = fps * 0.95 + (1000 / Math.max(dt, 0.1)) * 0.05;
  last = now;
  acc += dt;
  perf.begin("sim");
  while (acc >= msPerTick) {
    acc -= msPerTick;
    prevU = player.u;
    prevV = player.v;
    stepPlayer(world, player, input.sample());
  }
  perf.end("sim");

  const t = acc / msPerTick;
  const u = lerpU(prevU, player.u, t);
  const v = prevV + (player.v - prevV) * t;
  const cam = { u, v, zoom };

  // sprite tracks the collision box with a slight visual overhang
  const spriteH = PLAYER.height + 0.1;
  const spriteW = spriteH * (16 / 24);

  const entities: EntityDraw[] = [];
  for (const r of net.remotes.values()) {
    const pose = sampleRemote(r, now, N);
    if (!pose) continue; // joined but hasn't reported yet
    entities.push({
      u: pose.u,
      v: pose.v - 0.05,
      widthTiles: spriteW,
      heightTiles: spriteH,
      sprite: renderer.playerSprite,
      flipX: pose.facing < 0,
      tint: renderer.lightAt(pose.u, pose.v - 0.4),
    });
  }
  entities.push({
    u,
    v: v - 0.05,
    widthTiles: spriteW,
    heightTiles: spriteH,
    sprite: renderer.playerSprite,
    flipX: player.facing < 0,
    tint: renderer.lightAt(u, v - 0.4), // sample at the chest, not the feet
  });

  const pt = input.pointer();
  const aim = renderer.screenToWorld(cam, pt.x, pt.y);
  const tu = Math.floor(aim.u);
  const tv = Math.floor(aim.v);
  if (tv >= 0 && tv < world.config.rows && tileAt(world, tu, tv) !== 0) {
    const du = wrapDelta(player.u, tu + 0.5, N);
    const dv = tv + 0.5 - player.v;
    if (Math.hypot(du, dv) <= MINE_REACH) {
      entities.push({
        u: tu + 0.5,
        v: tv + 0.5,
        widthTiles: 1,
        heightTiles: 1,
        sprite: renderer.cursorSprite,
        flipX: false,
      });
      if (input.sample().use && now - lastMine > 150) {
        net.mine(tu, tv); // echo-only: the tile clears when the server's event returns
        lastMine = now;
      }
    }
  }

  renderer.render(world, cam, entities, now);
  perf.endFrame();
  frameCount++;
  if (frameCount === dumpAfter) console.log(`PERFDUMP ${JSON.stringify(perfReport())}`);

  const others = net.remotes.size;
  const warn =
    (net.connected ? "" : "  ⚠ DISCONNECTED") + (net.desynced ? "  ⚠ WORLD DESYNC" : "");
  hud.textContent =
    `u ${player.u.toFixed(2)}  v ${player.v.toFixed(2)}  ` +
    `vu ${player.vu.toFixed(1)}  vv ${player.vv.toFixed(1)}  ` +
    `${player.hanging ? "hanging" : player.grounded ? "grounded" : "air"}  fps ${fps.toFixed(0)}\n` +
    `tick ${world.tick} · ${others} other${others === 1 ? "" : "s"} online${warn}\n` +
    `${perf.summary()}\n${renderer.gpu.summary()}`;

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// F9 dumps aggregates as JSON; __perfReport is the same thing for tooling.
// ?perfdump=N logs it after N frames — the capture path for headless runs.
const perfReport = () => ({ glInfo: renderer.glInfo, cpu: perf.report(), gpu: renderer.gpu.report() });
const dumpAfter = Number(params.get("perfdump") ?? 0);
let frameCount = 0;
(window as { __perfReport?: typeof perfReport }).__perfReport = perfReport;
addEventListener("keydown", (e) => {
  if (e.code === "F9") console.log(JSON.stringify(perfReport(), null, 2));
});
