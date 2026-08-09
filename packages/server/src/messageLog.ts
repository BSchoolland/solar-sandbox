import type { ClientMessage } from "@game/shared";

// Tick-stamped inbound messages: starting state + this log replayed through
// the sim reproduces a session byte for byte (see ARCHITECTURE.md).
export interface LoggedMessage {
  tick: number;
  from: string;
  msg: ClientMessage;
}

export class MessageLog {
  readonly entries: LoggedMessage[] = [];

  record(tick: number, from: string, msg: ClientMessage): void {
    this.entries.push({ tick, from, msg });
  }
}
