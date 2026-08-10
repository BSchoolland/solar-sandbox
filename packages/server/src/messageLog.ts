import type { ClientMessage } from "@game/shared";

// Tick-stamped inbound messages: starting state + this log replayed through
// the sim reproduces a session byte for byte (see ARCHITECTURE.md).
export interface LoggedMessage {
  tick: number;
  clientId: number;
  msg: ClientMessage;
}

export class MessageLog {
  readonly entries: LoggedMessage[] = [];

  record(tick: number, clientId: number, msg: ClientMessage): void {
    this.entries.push({ tick, clientId, msg });
  }
}
