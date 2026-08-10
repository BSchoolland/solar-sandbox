import { DEFAULT_PLANET, hashWorld } from "@game/shared";
import { createGameServer } from "./server";

// --columns= --rows= --seed= override the planet: the perf-testing knob that
// used to be the client's ?columns= URL param, now server-owned like the world.
const arg = (name: string, fallback: number): number => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const value = Number(hit.slice(name.length + 3));
  if (!Number.isFinite(value)) throw new Error(`bad --${name}: ${hit}`);
  return value;
};

const game = createGameServer({
  seed: arg("seed", DEFAULT_PLANET.seed),
  columns: arg("columns", DEFAULT_PLANET.columns),
  rows: arg("rows", DEFAULT_PLANET.rows),
});

const { config } = game.world;
console.log(
  `ws://localhost:${game.port} · planet seed ${config.seed}, ${config.columns}×${config.rows} tiles · ` +
    `gen hash ${hashWorld(game.world).toString(16)}`,
);

setInterval(() => {
  console.log(
    `tick ${game.world.tick} · hash ${hashWorld(game.world).toString(16)} · ` +
      `${game.clientCount()} online · ${game.log.entries.length} messages logged`,
  );
}, 5000);
