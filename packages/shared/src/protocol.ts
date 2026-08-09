import type { InputFrame } from "./input";
import type { PlanetConfig } from "./planet";

export const PROTOCOL_VERSION = 1;

export type ClientMessage =
  | { type: "hello"; v: number; name: string }
  | { type: "input"; v: number; tick: number; frame: InputFrame };

export type ServerMessage =
  | { type: "welcome"; v: number; planet: PlanetConfig; tick: number }
  | { type: "rejected"; v: number; reason: string };

export type Message = ClientMessage | ServerMessage;
