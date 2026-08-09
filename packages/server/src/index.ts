import {
  DEFAULT_PLANET,
  generatePlanet,
  hashWorld,
  runSystems,
  TICK_HZ,
  type System,
} from "@game/shared";
import { MessageLog } from "./messageLog";

// Authoritative fixed-timestep loop. No clients or gameplay systems yet —
// this proves the loop, the determinism hash, and the message log shape.

const world = generatePlanet(DEFAULT_PLANET);
const log = new MessageLog();
const systems: System[] = [];

console.log(
  `planet: seed ${world.config.seed}, ${world.config.columns}×${world.config.rows} tiles, ` +
    `gen hash ${hashWorld(world).toString(16)}`,
);

function step(): void {
  world.tick++;
  runSystems(systems, world.tick);
  if (world.tick % (TICK_HZ * 5) === 0) {
    console.log(
      `tick ${world.tick} · hash ${hashWorld(world).toString(16)} · ${log.entries.length} messages logged`,
    );
  }
}

const msPerTick = 1000 / TICK_HZ;
let last = performance.now();
let acc = 0;

setInterval(() => {
  const now = performance.now();
  acc += now - last;
  last = now;
  while (acc >= msPerTick) {
    acc -= msPerTick;
    step();
  }
}, msPerTick / 2);
