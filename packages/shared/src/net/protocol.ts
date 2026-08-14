import type { ObjectChanges, WorldObject } from "../world/objects";
import type { PlanetConfig } from "../world/planet";
import type { PlayerState } from "../player/player";

export const PROTOCOL_VERSION = 2;
export const SERVER_PORT = 3001;

// Binary frames identify themselves: byte 0 is the tag, the payload follows.
export const TAG_TILE_SNAPSHOT = 1;

// Client → server. `hello` must come first; the server kicks sockets that
// speak before introducing themselves.
export type ClientMessage =
  | { type: "hello"; v: number; name: string }
  // The client owns its own movement (the Terraria model): this is a report,
  // not a request, sent at STATE_SEND_HZ.
  | { type: "state"; state: PlayerState }
  // Echo-only mining: nothing changes locally until the server's `tile` returns.
  | { type: "mine"; u: number; v: number };

export interface RosterEntry {
  id: number;
  name: string;
  state: PlayerState | null; // null until that player's first report
}

// Server → client. `welcome` is followed by a TAG_TILE_SNAPSHOT binary frame
// carrying the full tile snapshot (rows × columns bytes). Every later tile
// change arrives as a `tile` event; the client never mutates its own mirror.
export type ServerMessage =
  | {
      type: "welcome";
      v: number;
      planet: PlanetConfig;
      tick: number;
      objects: WorldObject[];
      id: number;
      players: RosterEntry[];
    }
  | { type: "rejected"; v: number; reason: string }
  | { type: "join"; id: number; name: string }
  | { type: "leave"; id: number }
  | { type: "players"; tick: number; players: { id: number; state: PlayerState }[] }
  // The two ways the world changes: a tile at a coordinate, or an object
  // addressed by id. An object's payload is written and read by its kind alone;
  // the receiver dispatches on the kind it already has for that id.
  | { type: "tile"; u: number; v: number; id: number }
  | { type: "object"; objectId: number; changes: ObjectChanges }
  // Drift tripwire: the client hashes its mirror at this tick and screams on mismatch.
  | { type: "hash"; tick: number; hash: number };

export type Message = ClientMessage | ServerMessage;
