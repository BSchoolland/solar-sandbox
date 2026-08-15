import { PLAYER, TICK_HZ } from "../config";
import type { InputFrame } from "./input";
import { isSolidAt, type WorldState } from "../world/world";

// Positions are the player's center in tile space; +v is down, so "up" is
// negative and jumping sets a negative vv. Velocities are tiles/second.
// All fields are plain data — this state goes over the wire.
export interface PlayerState {
  u: number;
  v: number;
  vu: number;
  vv: number;
  grounded: boolean;
  hanging: boolean;
  facing: 1 | -1;
  coyoteTicks: number;
  jumpBufferTicks: number;
  regrabTicks: number;
  prevJump: boolean;
}

const DT = 1 / TICK_HZ;
const HALF_W = PLAYER.width / 2;
const HALF_H = PLAYER.height / 2;

// Inset used when scanning tiles along one axis, so flush contact on the
// OTHER axis doesn't read as overlap. Example: standing exactly on a floor,
// the body's bottom edge sits at the floor row's boundary — without the
// inset, horizontal scans would include the floor row and read it as a wall.
const EPS = 1e-4;

// Spawns standing on the first solid tile below the sky at this column.
export function createPlayer(world: WorldState, u: number): PlayerState {
  let ground = 0;
  while (ground < world.config.rows && !isSolidAt(world, u, ground)) ground++;
  return {
    u,
    v: ground - HALF_H,
    vu: 0,
    vv: 0,
    grounded: true,
    hanging: false,
    facing: 1,
    coyoteTicks: 0,
    jumpBufferTicks: 0,
    regrabTicks: 0,
    prevJump: false,
  };
}

// Moves value toward target by at most delta, without overshooting.
const approach = (value: number, target: number, delta: number): number =>
  value < target ? Math.min(value + delta, target) : Math.max(value - delta, target);

export function stepPlayer(world: WorldState, p: PlayerState, input: InputFrame): void {
  if (p.hanging) {
    stepHanging(world, p, input);
    if (p.hanging) return; // still on the ledge: nothing else moves
  }

  // horizontal intent: accelerate toward the input's target speed
  const speed = input.sprint ? PLAYER.sprintSpeed : PLAYER.walkSpeed;
  const accel =
    input.moveX !== 0
      ? (p.grounded ? PLAYER.groundAccel : PLAYER.airAccel)
      : (p.grounded ? PLAYER.groundDecel : PLAYER.airDecel);
  p.vu = approach(p.vu, input.moveX * speed, accel * DT);
  if (input.moveX > 0.01) p.facing = 1;
  else if (input.moveX < -0.01) p.facing = -1;

  // jump: presses are buffered for a few ticks, and coyote ticks keep the
  // ground "reachable" briefly after leaving it — press and support only
  // need to overlap, not coincide
  if (input.jump && !p.prevJump) p.jumpBufferTicks = PLAYER.jumpBufferTicks;
  p.prevJump = input.jump;
  if (p.jumpBufferTicks > 0 && p.coyoteTicks > 0) {
    p.vv = -PLAYER.jumpVelocity;
    p.jumpBufferTicks = 0;
    p.coyoteTicks = 0;
    p.grounded = false;
  }

  // gravity, three regimes:
  //   rising, jump held      -> 1x       (full arc)
  //   rising, jump released  -> lowJump  (cuts the hop short)
  //   falling                -> fall     (snappier down than up)
  const rising = p.vv < 0;
  const gravityScale = rising
    ? (input.jump ? 1 : PLAYER.lowJumpGravityMult)
    : PLAYER.fallGravityMult;
  p.vv = Math.min(p.vv + PLAYER.gravity * gravityScale * DT, PLAYER.maxFallSpeed);

  moveAlongU(world, p);
  moveAlongV(world, p);
  tryGrabLedge(world, p, input);

  p.coyoteTicks = p.grounded ? PLAYER.coyoteTicks : Math.max(0, p.coyoteTicks - 1);
  if (p.jumpBufferTicks > 0) p.jumpBufferTicks--;
  if (p.regrabTicks > 0) p.regrabTicks--;

  const n = world.config.columns;
  p.u = ((p.u % n) + n) % n; // keep u in [0, columns)
}

// Hanging is a frozen state: only jump (launch up), down (let go), or the
// ledge itself disappearing can end it.
function stepHanging(world: WorldState, p: PlayerState, input: InputFrame): void {
  p.vu = 0;
  p.vv = 0;
  if (input.jump && !p.prevJump) p.jumpBufferTicks = PLAYER.jumpBufferTicks;
  p.prevJump = input.jump;

  // re-check the ledge every tick — it can be mined out from under your hands
  const wallColumn = Math.floor(p.u + p.facing * (HALF_W + PLAYER.grabProbe));
  const ledgeRow = Math.floor(p.v - HALF_H + 0.25);
  const ledgeGone =
    !isSolidAt(world, wallColumn, ledgeRow) || isSolidAt(world, wallColumn, ledgeRow - 1);

  if (p.jumpBufferTicks > 0) {
    p.hanging = false;
    p.jumpBufferTicks = 0;
    p.vv = -PLAYER.jumpVelocity;
  } else if (input.moveY > 0.5 || ledgeGone) {
    p.hanging = false;
    p.regrabTicks = PLAYER.regrabCooldownTicks;
  }
}

// Axis-separated collision: move along one axis, then scan the tiles the
// body's LEADING edge now overlaps; on the first solid one, place the body
// flush against the face it hit and stop.
function moveAlongU(world: WorldState, p: PlayerState): void {
  p.u += p.vu * DT;
  const dir = Math.sign(p.vu);
  if (dir === 0) return;
  const edge = p.u + dir * HALF_W;
  const topRow = Math.floor(p.v - HALF_H + EPS);
  const bottomRow = Math.floor(p.v + HALF_H - EPS);
  for (let row = topRow; row <= bottomRow; row++) {
    if (!isSolidAt(world, edge, row)) continue;
    // flush: body edge exactly on the tile boundary it ran into
    p.u = dir > 0 ? Math.floor(edge) - HALF_W : Math.floor(edge) + 1 + HALF_W;
    p.vu = 0;
    return;
  }
}

function moveAlongV(world: WorldState, p: PlayerState): void {
  p.v += p.vv * DT;
  p.grounded = false;
  const dir = p.vv >= 0 ? 1 : -1; // at rest, gravity means "down" is the live direction
  const edge = p.v + dir * HALF_H;
  const leftColumn = Math.floor(p.u - HALF_W + EPS);
  const rightColumn = Math.floor(p.u + HALF_W - EPS);
  for (let column = leftColumn; column <= rightColumn; column++) {
    if (!isSolidAt(world, column, edge)) continue;
    p.v = dir > 0 ? Math.floor(edge) - HALF_H : Math.floor(edge) + 1 + HALF_H;
    if (dir > 0) p.grounded = true;
    p.vv = 0;
    return;
  }
}

// Falling while holding toward a wall: if a ledge corner (solid tile with
// air above it) passes near the hands, snap flush against the wall face and
// hang, hands at the corner.
//
//            hands = top of the body        ██  <- air above corner: required
//   body ->  ▒▒ --- grabWindowUp ------->   ██  <- the corner tile
//            ▒▒ --- grabWindowDown ---->    ██
//
// A corner "catches" when its top edge lies inside that window.
function tryGrabLedge(world: WorldState, p: PlayerState, input: InputFrame): void {
  if (p.grounded || p.hanging || p.vv < 0 || p.regrabTicks > 0) return;
  const dir = input.moveX > 0.3 ? 1 : input.moveX < -0.3 ? -1 : 0;
  if (dir === 0) return; // grabs are deliberate: must be steering into the wall

  const wallColumn = Math.floor(p.u + dir * (HALF_W + PLAYER.grabProbe));
  const handsY = p.v - HALF_H;
  const windowTop = handsY - PLAYER.grabWindowUp;
  const windowBottom = handsY + PLAYER.grabWindowDown;

  for (let row = Math.floor(windowTop); row <= Math.floor(windowBottom); row++) {
    const cornerY = row; // a tile's top edge is at its row coordinate
    if (cornerY < windowTop || cornerY > windowBottom) continue;
    if (!isSolidAt(world, wallColumn, row) || isSolidAt(world, wallColumn, row - 1)) continue;

    // flush against the wall face, hands level with the corner
    const snapU = dir > 0 ? wallColumn - HALF_W : wallColumn + 1 + HALF_W;
    const snapV = cornerY + HALF_H;
    if (!boxFree(world, snapU, snapV)) continue;

    p.u = snapU;
    p.v = snapV;
    p.vu = 0;
    p.vv = 0;
    p.hanging = true;
    p.facing = dir;
    p.coyoteTicks = 0;
    return;
  }
}

// Is the body's box entirely in non-solid space at this position?
function boxFree(world: WorldState, u: number, v: number): boolean {
  const left = u - HALF_W + EPS;
  const right = u + HALF_W - EPS;
  const top = v - HALF_H + EPS;
  const bottom = v + HALF_H - EPS;
  for (let row = Math.floor(top); row <= Math.floor(bottom); row++) {
    for (let column = Math.floor(left); column <= Math.floor(right); column++) {
      if (isSolidAt(world, column, row)) return false;
    }
  }
  return true;
}
