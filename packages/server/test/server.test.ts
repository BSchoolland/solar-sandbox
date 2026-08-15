import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  applyObjectChanges,
  createWorld,
  DEFAULT_PLANET,
  hashWorld,
  PROTOCOL_VERSION,
  setObjects,
  TAG_TILE_SNAPSHOT,
  tileAt,
  type PlayerState,
  type ServerMessage,
} from "@game/shared";
import { createGameServer, type GameServer } from "../src/server";

// Integration through the real thing: createGameServer on a random port,
// real WebSockets, JSON + binary frames exactly as the browser client sees them.

type Inbound = ServerMessage | Uint8Array;

function testClient(port: number) {
  const ws = new WebSocket(`ws://localhost:${port}`);
  ws.binaryType = "arraybuffer";
  const queue: Inbound[] = [];
  const waiters: ((m: Inbound) => void)[] = [];
  ws.onmessage = (ev) => {
    const item: Inbound =
      typeof ev.data === "string"
        ? (JSON.parse(ev.data) as ServerMessage)
        : new Uint8Array(ev.data as ArrayBuffer);
    const w = waiters.shift();
    if (w) w(item);
    else queue.push(item);
  };
  const next = (): Promise<Inbound> =>
    queue.length > 0 ? Promise.resolve(queue.shift()!) : new Promise((r) => waiters.push(r));
  // skips unrelated traffic (players relays, other tests' joins/leaves)
  const until = async <T extends ServerMessage["type"]>(type: T) => {
    for (;;) {
      const m = await next();
      if (!(m instanceof Uint8Array) && m.type === type) {
        return m as Extract<ServerMessage, { type: T }>;
      }
    }
  };
  const send = (msg: unknown): void => {
    ws.send(JSON.stringify(msg));
  };
  const opened = new Promise<void>((r) => {
    ws.onopen = () => r();
  });
  return { ws, next, until, send, opened };
}

async function join(port: number, name: string) {
  const c = testClient(port);
  await c.opened;
  c.send({ type: "hello", v: PROTOCOL_VERSION, name });
  const welcome = await c.until("welcome");
  const snapshot = (await c.next()) as Uint8Array;
  return { ...c, welcome, snapshot };
}

const report = (u: number, v: number): PlayerState => ({
  u,
  v,
  vu: 0,
  vv: 0,
  grounded: true,
  hanging: false,
  facing: 1,
  coyoteTicks: 0,
  jumpBufferTicks: 0,
  regrabTicks: 0,
  prevJump: false,
});

let game: GameServer;
beforeAll(() => {
  game = createGameServer(DEFAULT_PLANET, 0); // port 0: pick a free one
});
afterAll(() => game.stop());

test("welcome + snapshot mirror the server world", async () => {
  const c = await join(game.port, "alpha");
  expect(c.welcome.planet).toEqual(DEFAULT_PLANET);
  expect(c.welcome.id).toBeGreaterThan(0);
  expect(c.snapshot).toBeInstanceOf(Uint8Array);
  expect(c.snapshot[0]).toBe(TAG_TILE_SNAPSHOT);
  expect(c.snapshot.subarray(1)).toEqual(game.world.tiles);
  c.ws.close();
});

test("wrong protocol version is rejected", async () => {
  const c = testClient(game.port);
  await c.opened;
  c.send({ type: "hello", v: 999, name: "relic" });
  const rejected = await c.until("rejected");
  expect(rejected.reason).toContain("protocol");
});

test("players see each other join and move", async () => {
  const a = await join(game.port, "alice");
  const b = await join(game.port, "bob");
  const joined = await a.until("join");
  expect(joined).toEqual({ type: "join", id: b.welcome.id, name: "bob" });
  expect(b.welcome.players).toContainEqual({ id: a.welcome.id, name: "alice", state: null });

  b.send({ type: "state", state: report(10.5, 8) });
  for (;;) {
    const relay = await a.until("players");
    const entry = relay.players.find((p) => p.id === b.welcome.id);
    if (!entry) continue; // relay from before the report landed
    expect(entry.state.u).toBe(10.5);
    expect(entry.state.v).toBe(8);
    break;
  }

  b.ws.close();
  const left = await a.until("leave");
  expect(left.id).toBe(b.welcome.id);
  a.ws.close();
});

test("mining is echo-only and server-authoritative", async () => {
  const a = await join(game.port, "miner");
  let row = 0;
  while (tileAt(game.world, 30, row) === 0) row++;

  a.send({ type: "state", state: report(30.5, row - 0.4) });
  a.send({ type: "mine", u: 30, v: row });
  const echo = await a.until("tile");
  expect(echo).toEqual({ type: "tile", u: 30, v: row, id: 0 });
  expect(tileAt(game.world, 30, row)).toBe(0);
  a.ws.close();
});

test("scheduled tree growth converges through protocol deltas", async () => {
  const isolated = createGameServer(DEFAULT_PLANET, 0);
  const client = await join(isolated.port, "arborist");
  try {
    const mirror = createWorld(client.welcome.planet);
    mirror.tick = client.welcome.tick;
    setObjects(mirror, client.welcome.objects);
    mirror.tiles.set(client.snapshot.subarray(1));

    let sawGrowth = false;
    for (;;) {
      const inbound = await client.next();
      if (inbound instanceof Uint8Array) {
        throw new Error("unexpected binary frame after initial snapshot");
      }
      if (inbound.type === "object") {
        expect((inbound.changes as unknown[]).length).toBeGreaterThan(0);
        applyObjectChanges(mirror, inbound.objectId, inbound.changes);
        sawGrowth = true;
        continue;
      }
      if (inbound.type !== "hash" || !sawGrowth) continue;

      mirror.tick = inbound.tick;
      expect(hashWorld(mirror)).toBe(inbound.hash);
      break;
    }
  } finally {
    client.ws.close();
    isolated.stop();
  }
}, 10_000);

test("out-of-reach mining kicks the client and changes nothing", async () => {
  const a = await join(game.port, "cheater");
  let row = 0;
  while (tileAt(game.world, 100, row) === 0) row++;

  a.send({ type: "state", state: report(30.5, 5) }); // nowhere near column 100
  a.send({ type: "mine", u: 100, v: row });
  await new Promise<void>((r) => {
    a.ws.onclose = () => r();
  });
  expect(tileAt(game.world, 100, row)).not.toBe(0);
});
