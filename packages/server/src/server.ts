import {
  applyObjectChanges,
  DEFAULT_PLANET,
  drainScheduled,
  generatePlanetState,
  hashWorld,
  MINE_REACH,
  objectById,
  PROTOCOL_VERSION,
  runSystems,
  schedule,
  SERVER_PORT,
  setTile,
  SNAPSHOT_HZ,
  TAG_TILE_SNAPSHOT,
  TICK_HZ,
  tileAt,
  wrapDelta,
  type ClientMessage,
  type PlanetConfig,
  type PlayerState,
  type RosterEntry,
  type ServerMessage,
  type System,
  type WorldState,
} from "@game/shared";
import type { ServerWebSocket } from "bun";
import { MessageLog } from "./messageLog";

// The authoritative process: owns the world, ticks it, and is the only code
// that ever mutates tiles. Clients own their own movement and report it;
// everything else flows server → client as events.

interface SocketData {
  id: number;
}

interface Client {
  id: number;
  name: string;
  ws: ServerWebSocket<SocketData>;
  state: PlayerState | null; // last report; null until the first one
}

// A mine request is validated against a report up to one send interval old
// (plus network jitter), so the reach check gets this much extra rope.
const REACH_SLACK = 0.5;

export interface GameServer {
  world: WorldState;
  log: MessageLog;
  port: number;
  clientCount(): number;
  stop(): void;
}

export function createGameServer(
  planet: PlanetConfig = DEFAULT_PLANET,
  port: number = SERVER_PORT,
): GameServer {
  const generated = generatePlanetState(planet);
  const world = generated.world;
  const simulations = generated.simulations;
  const log = new MessageLog(); // unbounded — fine for dev-length sessions
  const clients = new Map<number, Client>();
  let nextId = 1;

  const pack = (msg: ServerMessage): string => JSON.stringify(msg);
  const broadcast = (msg: ServerMessage): void => {
    server.publish("game", pack(msg));
  };

  function handle(ws: ServerWebSocket<SocketData>, msg: ClientMessage): void {
    log.record(world.tick, ws.data.id, msg);
    if (msg.type === "hello") return handleHello(ws, msg);

    const client = clients.get(ws.data.id);
    if (!client) throw new Error(`"${msg.type}" before hello`);
    switch (msg.type) {
      case "state":
        return handleState(client, msg.state);
      case "mine":
        return handleMine(client, msg.u, msg.v);
    }
    throw new Error(`unknown message type "${(msg as { type: string }).type}"`);
  }

  function handleHello(ws: ServerWebSocket<SocketData>, msg: { v: number; name: string }): void {
    const id = ws.data.id;
    if (msg.v !== PROTOCOL_VERSION) {
      ws.send(
        pack({
          type: "rejected",
          v: PROTOCOL_VERSION,
          reason: `client speaks protocol ${msg.v}, server speaks ${PROTOCOL_VERSION}`,
        }),
      );
      ws.close(1002, "protocol mismatch");
      return;
    }
    const others: RosterEntry[] = [...clients.values()].map((c) => ({
      id: c.id,
      name: c.name,
      state: c.state,
    }));
    clients.set(id, { id, name: msg.name, ws, state: null });
    ws.send(
      pack({
        type: "welcome",
        v: PROTOCOL_VERSION,
        planet: world.config,
        tick: world.tick,
        objects: world.objects,
        id,
        players: others,
      }),
    );
    const snapshot = new Uint8Array(1 + world.tiles.length);
    snapshot[0] = TAG_TILE_SNAPSHOT;
    snapshot.set(world.tiles, 1);
    ws.send(snapshot);
    ws.subscribe("game");
    ws.publish("game", pack({ type: "join", id, name: msg.name }));
    console.log(`#${id} "${msg.name}" joined (${clients.size} online)`);
  }

  function handleState(client: Client, state: PlayerState): void {
    if (![state.u, state.v, state.vu, state.vv].every(Number.isFinite)) {
      throw new Error("non-finite player state");
    }
    client.state = state;
  }

  function handleMine(client: Client, u: number, v: number): void {
    if (!Number.isInteger(u) || !Number.isInteger(v)) throw new Error("non-integer mine target");
    if (v < 0 || v >= world.config.rows) throw new Error(`mine row ${v} out of range`);
    if (!client.state) throw new Error("mine before first state report");
    const du = wrapDelta(client.state.u, u + 0.5, world.config.columns);
    const dv = v + 0.5 - client.state.v;
    const dist = Math.hypot(du, dv);
    if (dist > MINE_REACH + REACH_SLACK) {
      throw new Error(`mine at distance ${dist.toFixed(2)}, reach is ${MINE_REACH}`);
    }
    if (tileAt(world, u, v) === 0) return; // two miners raced; the winner's echo already went out
    setTile(world, u, v, 0);
    broadcast({ type: "tile", u, v, id: 0 });
  }

  // Due work goes to whichever content module owns the target; what the work
  // means is the module's business, and the changes it reports are opaque here.
  function runScheduledWork(): void {
    for (const due of drainScheduled(world.scheduled, world.tick)) {
      if (due.target.type !== "object") {
        throw new Error(`nothing handles scheduled ${due.target.type} work yet`);
      }
      const object = objectById(world, due.target.objectId);
      const simulation = simulations.get(object.kind);
      if (!simulation) throw new Error(`no simulation for object kind "${object.kind}"`);

      const result = simulation.tick(world, object, due.kind);
      if (result.changes) {
        applyObjectChanges(world, object.id, result.changes);
        broadcast({ type: "object", objectId: object.id, changes: result.changes });
      }
      if (result.next) {
        schedule(world.scheduled, result.next.atTick, due.target, result.next.tickKind);
      }
    }
  }

  const systems: System[] = [
    {
      name: "relayPlayers",
      cadence: TICK_HZ / SNAPSHOT_HZ,
      run: () => {
        const players = [...clients.values()].flatMap((c) =>
          c.state ? [{ id: c.id, state: c.state }] : [],
        );
        broadcast({ type: "players", tick: world.tick, players });
      },
    },
    {
      name: "hashTripwire",
      cadence: TICK_HZ * 5,
      run: () => broadcast({ type: "hash", tick: world.tick, hash: hashWorld(world) }),
    },
  ];

  const msPerTick = 1000 / TICK_HZ;
  let last = performance.now();
  let acc = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    acc += now - last;
    last = now;
    while (acc >= msPerTick) {
      acc -= msPerTick;
      world.tick++;
      runScheduledWork();
      runSystems(systems, world.tick);
    }
  }, msPerTick / 2);

  const server = Bun.serve<SocketData>({
    port,
    fetch(req, srv) {
      if (srv.upgrade(req, { data: { id: nextId++ } })) return;
      return new Response(`solar-sandbox server · ${clients.size} online · tick ${world.tick}\n`);
    },
    websocket: {
      message(ws, raw) {
        try {
          if (typeof raw !== "string") throw new Error("binary frame from client");
          handle(ws, JSON.parse(raw) as ClientMessage);
        } catch (err) {
          // fail loud but surgically: the offender dies, the server stays up
          console.error(`#${ws.data.id} kicked:`, err);
          ws.close(1008, String(err));
        }
      },
      close(ws) {
        const client = clients.get(ws.data.id);
        if (!client) return; // never completed hello
        clients.delete(client.id);
        broadcast({ type: "leave", id: client.id });
        console.log(`#${client.id} "${client.name}" left (${clients.size} online)`);
      },
    },
  });

  if (server.port === undefined) throw new Error("server bound without a TCP port");
  return {
    world,
    log,
    port: server.port,
    clientCount: () => clients.size,
    stop() {
      clearInterval(timer);
      server.stop(true);
    },
  };
}
