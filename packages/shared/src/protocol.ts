import type { PlanetConfig } from "./planet";
import type { PlayerState } from "./player";

export const PROTOCOL_VERSION = 1;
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
      id: number;
      players: RosterEntry[];
    }
  | { type: "rejected"; v: number; reason: string }
  | { type: "join"; id: number; name: string }
  | { type: "leave"; id: number }
  | { type: "players"; tick: number; players: { id: number; state: PlayerState }[] }
  | { type: "tile"; u: number; v: number; id: number }
  // Drift tripwire: the client hashes its mirror at this tick and screams on mismatch.
  | { type: "hash"; tick: number; hash: number };

export type Message = ClientMessage | ServerMessage;
