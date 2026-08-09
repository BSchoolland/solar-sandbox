// Deterministic sim benchmark — profiling the sim outside the browser:
//   bun run bench                                  timings only
//   bun --cpu-prof packages/shared/bench/sim.ts    also writes a .cpuprofile
//     into the cwd (JSON stack samples, same format Chrome uses)
// Same seed + same input pattern, so the final hash must match across runs.

import {
  createPlayer,
  DEFAULT_PLANET,
  EMPTY_INPUT,
  generatePlanet,
  hashWorld,
  stepPlayer,
  TICK_HZ,
} from "../src";

// Present in Bun; shared deliberately claims no DOM lib.
declare const performance: { now(): number };
declare const console: { log(message: string): void };

const TICKS = 10 * 60 * TICK_HZ; // ten minutes of play

const t0 = performance.now();
const world = generatePlanet(DEFAULT_PLANET);
const genMs = performance.now() - t0;

const player = createPlayer(world, 60.5);
const input = { ...EMPTY_INPUT };

const t1 = performance.now();
for (let t = 0; t < TICKS; t++) {
  input.moveX = t % 400 < 300 ? 1 : -1;
  input.jump = t % 90 < 10;
  input.sprint = t % 300 < 150;
  world.tick++;
  stepPlayer(world, player, input);
}
const simMs = performance.now() - t1;

const cfg = world.config;
console.log(`worldgen  ${cfg.columns}x${cfg.rows} in ${genMs.toFixed(2)}ms`);
console.log(
  `sim       ${TICKS} ticks in ${simMs.toFixed(1)}ms — ` +
    `${Math.round(TICKS / (simMs / 1000)).toLocaleString()} ticks/s`,
);
// Printing the result makes runs comparable and keeps the loop from being
// optimized away.
console.log(
  `result    hash ${hashWorld(world).toString(16)}  ` +
    `player u=${player.u.toFixed(3)} v=${player.v.toFixed(3)}`,
);
