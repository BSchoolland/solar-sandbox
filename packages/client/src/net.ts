import {
  applyObjectChanges,
  createWorld,
  hashWorld,
  INTERPOLATION_DELAY_MS,
  PROTOCOL_VERSION,
  setObjects,
  setTile,
  TAG_TILE_SNAPSHOT,
  wrapDelta,
  type ClientMessage,
  type PlayerState,
  type ServerMessage,
  type WorldState,
} from "@game/shared";

// The client's side of the wire. The world here is a mirror: only server
// messages mutate it (setTile bumps rev, so the renderer follows for free).
// Remote players keep a short history of reports for sampleRemote to
// interpolate over.

export interface Remote {
  id: number;
  name: string;
  samples: { t: number; state: PlayerState }[]; // t = receipt time, performance.now()
}

export interface Net {
  readonly world: WorldState;
  readonly selfId: number;
  readonly remotes: Map<number, Remote>;
  readonly connected: boolean;
  readonly desynced: boolean;
  sendState(state: PlayerState): void;
  mine(u: number, v: number): void;
}

// Resolves once the world is fully mirrored (welcome + tile snapshot).
export function connect(url: string, name: string): Promise<Net> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    const remotes = new Map<number, Remote>();
    let world: WorldState | null = null;
    let selfId = -1;
    let connected = true;
    let desynced = false;
    let joined = false;

    const send = (msg: ClientMessage): void => ws.send(JSON.stringify(msg));

    ws.onopen = () => send({ type: "hello", v: PROTOCOL_VERSION, name });

    ws.onclose = (e) => {
      connected = false;
      const detail = `${e.code} ${e.reason || "(no reason)"}`;
      if (joined) console.error(`server connection closed: ${detail}`);
      else reject(new Error(`connection closed before joining: ${detail}`));
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return onSnapshot(ev.data as ArrayBuffer);
      const msg = JSON.parse(ev.data) as ServerMessage;
      switch (msg.type) {
        case "welcome":
          return onWelcome(msg);
        case "rejected":
          reject(new Error(`server rejected us: ${msg.reason}`));
          ws.close();
          return;
        case "join":
          remotes.set(msg.id, { id: msg.id, name: msg.name, samples: [] });
          return;
        case "leave":
          remotes.delete(msg.id);
          return;
        case "players":
          return onPlayers(msg);
        case "tile":
          if (!world) throw new Error("tile before welcome");
          setTile(world, msg.u, msg.v, msg.id);
          return;
        case "object":
          if (!world) throw new Error("object change before welcome");
          applyObjectChanges(world, msg.objectId, msg.changes);
          return;
        case "hash":
          return onHash(msg);
      }
      throw new Error(`unknown server message "${(msg as { type: string }).type}"`);
    };

    function onWelcome(msg: Msg<"welcome">): void {
      selfId = msg.id;
      world = createWorld(msg.planet);
      world.tick = msg.tick;
      setObjects(world, msg.objects);
      const now = performance.now();
      for (const p of msg.players) {
        remotes.set(p.id, {
          id: p.id,
          name: p.name,
          samples: p.state ? [{ t: now, state: p.state }] : [],
        });
      }
    }

    // The tagged binary frame after welcome; mirroring it completes the join.
    function onSnapshot(data: ArrayBuffer): void {
      const frame = new Uint8Array(data);
      if (frame.length === 0) throw new Error("empty binary frame");
      if (frame[0] !== TAG_TILE_SNAPSHOT) throw new Error(`unknown binary tag ${frame[0]}`);
      if (!world) throw new Error("tile snapshot before welcome");
      const tiles = frame.subarray(1);
      if (tiles.length !== world.tiles.length) {
        throw new Error(`snapshot is ${tiles.length} bytes, planet needs ${world.tiles.length}`);
      }
      world.tiles.set(tiles);
      world.rev++;
      joined = true;
      resolve({
        world,
        selfId,
        remotes,
        get connected() {
          return connected;
        },
        get desynced() {
          return desynced;
        },
        sendState: (state) => send({ type: "state", state }),
        mine: (u, v) => send({ type: "mine", u, v }),
      });
    }

    function onPlayers(msg: Msg<"players">): void {
      if (!world) throw new Error("players before welcome");
      world.tick = msg.tick;
      const now = performance.now();
      for (const p of msg.players) {
        if (p.id === selfId) continue; // our own echo; the local sim owns us
        const r = remotes.get(p.id);
        if (!r) throw new Error(`state for unknown player #${p.id}`);
        r.samples.push({ t: now, state: p.state });
        while (r.samples.length > 2 && r.samples[0].t < now - 1000) r.samples.shift();
      }
    }

    function onHash(msg: Msg<"hash">): void {
      if (!world) throw new Error("hash before welcome");
      world.tick = msg.tick;
      const mirror = hashWorld(world);
      if (mirror !== msg.hash) {
        desynced = true;
        console.error(
          `WORLD DESYNC at tick ${msg.tick}: server ${msg.hash.toString(16)}, mirror ${mirror.toString(16)}`,
        );
      }
    }
  });
}

type Msg<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>;

export interface RemotePose {
  u: number;
  v: number;
  facing: 1 | -1;
  hanging: boolean;
}

// Remote players render INTERPOLATION_DELAY_MS in the past, lerped between
// the two reports straddling that moment — 60fps motion out of 20Hz data.
// This is the entire lag-hiding story (ARCHITECTURE.md · Networking).
export function sampleRemote(r: Remote, now: number, columns: number): RemotePose | null {
  const s = r.samples;
  if (s.length === 0) return null;
  const pose = (st: PlayerState): RemotePose => ({
    u: st.u,
    v: st.v,
    facing: st.facing,
    hanging: st.hanging,
  });
  const t = now - INTERPOLATION_DELAY_MS;
  if (t <= s[0].t) return pose(s[0].state);
  const newest = s[s.length - 1];
  if (t >= newest.t) return pose(newest.state); // reports stopped arriving: hold the latest
  let i = 1;
  while (s[i].t < t) i++;
  const a = s[i - 1];
  const b = s[i];
  const k = (t - a.t) / (b.t - a.t);
  return {
    u: a.state.u + wrapDelta(a.state.u, b.state.u, columns) * k,
    v: a.state.v + (b.state.v - a.state.v) * k,
    facing: b.state.facing,
    hanging: b.state.hanging,
  };
}
