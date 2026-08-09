import {
  createPlayer,
  DEFAULT_PLANET,
  generatePlanet,
  PLAYER,
  setTile,
  stepPlayer,
  TICK_HZ,
  tileAt,
  wrapDelta,
} from "@game/shared";
import { loadAtlas } from "./assets";
import { createInput } from "./input";
import { createRenderer } from "./renderer";

// Local-only for now: the sim runs in-page at TICK_HZ and rendering
// interpolates between the last two ticks. The server arrives at
// build-order step 3; stepPlayer is already the code that ships.
//TODO: figure out real system, not this hardcoded temp logic
const canvas = document.getElementById("game") as HTMLCanvasElement;
const hud = document.getElementById("hud")!;

const world = generatePlanet(DEFAULT_PLANET);
const player = createPlayer(world, 60.5);
const input = createInput(canvas);
const renderer = createRenderer(canvas, world, await loadAtlas());

let zoom = 1;
addEventListener(
  "wheel",
  (e) => {
    zoom = Math.max(0.3, Math.min(4, zoom * Math.pow(1.0015, -e.deltaY)));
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
  const dt = Math.min(now - last, 250); // cap so a background tab doesn't spiral
  fps = fps * 0.95 + (1000 / Math.max(dt, 0.1)) * 0.05;
  last = now;
  acc += dt;
  while (acc >= msPerTick) {
    acc -= msPerTick;
    prevU = player.u;
    prevV = player.v;
    world.tick++;
    stepPlayer(world, player, input.sample());
  }

  const t = acc / msPerTick;
  const u = lerpU(prevU, player.u, t);
  const v = prevV + (player.v - prevV) * t;
  const cam = { u, v, zoom };

  // sprite tracks the collision box with a slight visual overhang
  const spriteH = PLAYER.height + 0.1;
  const spriteW = spriteH * (16 / 24);

  const entities = [
    {
      u,
      v: v - 0.05,
      widthTiles: spriteW,
      heightTiles: spriteH,
      sprite: renderer.playerSprite,
      flipX: player.facing < 0,
    },
  ];

  // TEMPORARY mining: client-side instant break at the cursor, reach-limited.
  // Real mining is server-authoritative with block HP and comes with step 5.
  const REACH = 3.5;
  const pt = input.pointer();
  const aim = renderer.screenToWorld(cam, pt.x, pt.y);
  const tu = Math.floor(aim.u);
  const tv = Math.floor(aim.v);
  if (tv >= 0 && tv < world.config.rows && tileAt(world, tu, tv) !== 0) {
    const du = wrapDelta(player.u, tu + 0.5, N);
    const dv = tv + 0.5 - player.v;
    if (Math.hypot(du, dv) <= REACH) {
      entities.push({
        u: tu + 0.5,
        v: tv + 0.5,
        widthTiles: 1,
        heightTiles: 1,
        sprite: renderer.cursorSprite,
        flipX: false,
      });
      if (input.sample().use && now - lastMine > 150) {
        setTile(world, tu, tv, 0);
        lastMine = now;
      }
    }
  }

  renderer.render(world, cam, entities, now);

  hud.textContent =
    `u ${player.u.toFixed(2)}  v ${player.v.toFixed(2)}  ` +
    `vu ${player.vu.toFixed(1)}  vv ${player.vv.toFixed(1)}  ` +
    `${player.hanging ? "hanging" : player.grounded ? "grounded" : "air"}  fps ${fps.toFixed(0)}\n` +
    `walk ${PLAYER.walkSpeed} t/s · jump ${PLAYER.jumpVelocity} · gravity ${PLAYER.gravity}`;

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
