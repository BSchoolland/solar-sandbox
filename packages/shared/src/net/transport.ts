import type { Message } from "./protocol";

// The only surface the game sees of a network link. Two implementations:
// a real WebSocket, and this in-process loopback (solo play, tests).
export interface Transport {
  send(msg: Message): void;
  onMessage(handler: (msg: Message) => void): void;
  close(): void;
}

// Delivery is async (microtask) so loopback exercises the same ordering a
// real link would. Messages arriving before onMessage are buffered.
export function loopbackPair(): [Transport, Transport] {
  interface Endpoint extends Transport {
    receive(msg: Message): void;
  }

  const ends: Endpoint[] = [];

  const makeEndpoint = (peerIndex: number): Endpoint => {
    let handler: ((msg: Message) => void) | null = null;
    const backlog: Message[] = [];
    let closed = false;
    return {
      send(msg) {
        if (closed) return;
        void Promise.resolve().then(() => ends[peerIndex].receive(msg));
      },
      receive(msg) {
        if (closed) return;
        if (handler) handler(msg);
        else backlog.push(msg);
      },
      onMessage(h) {
        handler = h;
        while (backlog.length > 0) h(backlog.shift()!);
      },
      close() {
        closed = true;
      },
    };
  };

  ends.push(makeEndpoint(1), makeEndpoint(0));
  return [ends[0], ends[1]];
}
