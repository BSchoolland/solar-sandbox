// The sim consumes InputFrames and never knows whether one came from
// keyboard, gamepad, or the network.
export interface InputFrame {
  moveX: number;    // -1..1
  moveY: number;    // -1..1
  aimX: number;     // unit vector from the player toward the aim point
  aimY: number;
  jump: boolean;
  sprint: boolean;
  use: boolean;     // mine / place / interact, resolved by the held item
  hotbar: number;   // selected slot
}

export const EMPTY_INPUT: InputFrame = {
  moveX: 0,
  moveY: 0,
  aimX: 0,
  aimY: 1,
  jump: false,
  sprint: false,
  use: false,
  hotbar: 0,
};
