// Every rate and gameplay tunable lives here. Gameplay values are expressed
// per second and converted with perTick, so changing TICK_HZ never changes feel.
export const TICK_HZ = 60;
export const SNAPSHOT_HZ = 20;
export const STATE_SEND_HZ = 20;
export const INTERPOLATION_DELAY_MS = 100;

export const perTick = (perSecond: number): number => perSecond / TICK_HZ;

// How far (tiles, player center to tile center) mining reaches. The client
// uses it to aim, the server to validate.
export const MINE_REACH = 3.5;

// Player movement. Distances in tiles, times in seconds — the sim converts.
// Every one of these is a feel knob; tune by playing, not by faith.
export const PLAYER = {
  width: 0.5,
  height: 0.8,
  walkSpeed: 2,            // tiles/s
  sprintSpeed: 4,          // tiles/s while holding sprint
  groundAccel: 20,         // tiles/s²
  groundDecel: 10,
  airAccel: 10,
  airDecel: 5,
  gravity: 13,
  fallGravityMult: 1.4,    // falling is snappier than rising
  lowJumpGravityMult: 1.4, // rising without holding jump: cuts the jump short
  maxFallSpeed: 10,
  jumpVelocity: 6,      // apex ≈ v²/2g ≈ 2.3 tiles
  coyoteTicks: 6,          // grace period to jump after walking off a ledge
  jumpBufferTicks: 6,      // grace period to press jump before landing

  // ledge grab (Spelunky-style): falling + holding toward a wall grabs its top
  // corner when it passes near your hands
  grabProbe: 0.08,         // how far past the body edge to look for the wall
  grabWindowUp: 0.25,      // corner may be this far above the hands...
  grabWindowDown: 0.45,    // ...or this far below, and still catch
  regrabCooldownTicks: 10, // after dropping, ticks before another grab can happen
};
