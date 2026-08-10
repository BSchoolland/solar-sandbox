import {
  createPlayer,
  createWorld,
  EMPTY_INPUT,
  hashWorld,
  MINE_REACH,
  mulberry32,
  PROTOCOL_VERSION,
  SERVER_PORT,
  setTile,
  STATE_SEND_HZ,
  stepPlayer,
  TAG_TILE_SNAPSHOT,
  TICK_HZ,
  tileAt,
  wrapDelta,
  type ClientMessage,
  type InputFrame,
  type PlayerState,
  type ServerMessage,
  type WorldState,
} from "@game/shared";

// Headless chaos players for multiplayer testing. Each bot joins the real
// server, runs the real movement sim on its own world mirror, and acts on
// seeded rng: wander, sprint, jump, dig random blocks in reach. Run alongside
// a real client to watch them:
//
//   bun run bots            # 3 bots
//   bun run bots --n=8 --seed=42 --url=ws://localhost:3001

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const num = (name: string, fallback: number): number => {
  const value = Number(arg(name, String(fallback)));
  if (!Number.isFinite(value)) throw new Error(`bad --${name}`);
  return value;
};

const URL = arg("url", `ws://localhost:${SERVER_PORT}`);
const COUNT = num("n", 3);
const SEED = num("seed", 1);

// Dig targets stay well inside MINE_REACH: the server validates against a
// report up to one send interval old, so leave room for that drift.
const DIG_REACH = MINE_REACH - 0.5;

function spawnBot(name: string, seed: number): void {
  const rng = mulberry32(seed);
  const ws = new WebSocket(URL);
  ws.binaryType = "arraybuffer";
  const send = (msg: ClientMessage): void => ws.send(JSON.stringify(msg));

  let world: WorldState | null = null;
  let player: PlayerState | null = null;
  const input: InputFrame = { ...EMPTY_INPUT };
  let intentTicks = 0;
  let jumpTicks = 0;
  let digTicks = 0;
  const timers: Timer[] = [];

  ws.onopen = () => send({ type: "hello", v: PROTOCOL_VERSION, name });
  ws.onclose = (e) => {
    console.error(`${name}: closed ${e.code} ${e.reason || "(no reason)"}`);
    for (const t of timers) clearInterval(t);
  };

  ws.onmessage = (ev) => {
    if (typeof ev.data !== "string") return onSnapshot(new Uint8Array(ev.data as ArrayBuffer));
    const msg = JSON.parse(ev.data) as ServerMessage;
    switch (msg.type) {
      case "welcome":
        world = createWorld(msg.planet);
        world.tick = msg.tick;
        return;
      case "rejected":
        throw new Error(`${name} rejected: ${msg.reason}`);
      case "tile":
        if (!world) throw new Error("tile before welcome");
        setTile(world, msg.u, msg.v, msg.id);
        return;
      case "hash": {
        if (!world) throw new Error("hash before welcome");
        world.tick = msg.tick;
        const mirror = hashWorld(world);
        if (mirror !== msg.hash) {
          console.error(`${name}: WORLD DESYNC at tick ${msg.tick}`);
        }
        return;
      }
      case "join":
      case "leave":
      case "players":
        return; // bots don't care who else is around
    }
    throw new Error(`unknown server message "${(msg as { type: string }).type}"`);
  };

  function onSnapshot(frame: Uint8Array): void {
    if (frame[0] !== TAG_TILE_SNAPSHOT) throw new Error(`unknown binary tag ${frame[0]}`);
    if (!world) throw new Error("snapshot before welcome");
    world.tiles.set(frame.subarray(1));
    player = createPlayer(world, rng() * world.config.columns);
    console.log(`${name}: spawned at u ${player.u.toFixed(1)}`);
    send({ type: "state", state: player }); // report before the first dig can fire

    const msPerTick = 1000 / TICK_HZ;
    let last = performance.now();
    let acc = 0;
    timers.push(
      setInterval(() => {
        const now = performance.now();
        acc += now - last;
        last = now;
        while (acc >= msPerTick) {
          acc -= msPerTick;
          tick();
        }
      }, msPerTick / 2),
      setInterval(() => send({ type: "state", state: player! }), 1000 / STATE_SEND_HZ),
    );
  }

  function tick(): void {
    if (!world || !player) throw new Error("tick before spawn");
    if (intentTicks-- <= 0) rollIntent();
    input.jump = jumpTicks-- > 0;
    stepPlayer(world, player, input);
    if (digTicks-- <= 0) dig();
  }

  function rollIntent(): void {
    intentTicks = 15 + Math.floor(rng() * 75); // hold a plan for 0.25–1.5s
    const r = rng();
    input.moveX = r < 0.4 ? 1 : r < 0.8 ? -1 : 0;
    input.sprint = rng() < 0.3;
    if (rng() < 0.5) jumpTicks = 6 + Math.floor(rng() * 12);
  }

  function dig(): void {
    digTicks = 30 + Math.floor(rng() * 60); // one dig attempt every 0.5–1.5s
    if (!world || !player) throw new Error("dig before spawn");
    for (let attempt = 0; attempt < 8; attempt++) {
      const tu = Math.floor(player.u + (rng() * 2 - 1) * DIG_REACH);
      const tv = Math.floor(player.v + (rng() * 2 - 1) * DIG_REACH);
      if (tv < 0 || tv >= world.config.rows) continue;
      if (tileAt(world, tu, tv) === 0) continue;
      const du = wrapDelta(player.u, tu + 0.5, world.config.columns);
      const dv = tv + 0.5 - player.v;
      if (Math.hypot(du, dv) > DIG_REACH) continue;
      send({ type: "mine", u: ((tu % world.config.columns) + world.config.columns) % world.config.columns, v: tv });
      return;
    }
  }
}

for (let i = 1; i <= COUNT; i++) spawnBot(`bot-${i}`, SEED * 1000 + i);
console.log(`${COUNT} bot(s) heading for ${URL} — ctrl-c to stop`);
