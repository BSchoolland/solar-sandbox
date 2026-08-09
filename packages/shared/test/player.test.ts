import { describe, expect, test } from "bun:test";
import {
  createPlayer,
  DEFAULT_PLANET,
  EMPTY_INPUT,
  generatePlanet,
  PLAYER,
  setTile,
  STONE,
  stepPlayer,
  TICK_HZ,
  type InputFrame,
  type PlayerState,
  type WorldState,
} from "../src/index";

const input = (over: Partial<InputFrame> = {}): InputFrame => ({ ...EMPTY_INPUT, ...over });

const steps = (world: WorldState, p: PlayerState, n: number, frame: InputFrame) => {
  for (let i = 0; i < n; i++) stepPlayer(world, p, frame);
};

describe("walking and jumping", () => {
  const world = generatePlanet(DEFAULT_PLANET);
  const p = createPlayer(world, 60.5);
  const groundV = p.v;

  test("spawns grounded at a sane height", () => {
    expect(p.grounded).toBe(true);
    expect(p.v).toBeGreaterThan(-2);
    expect(p.v).toBeLessThan(10);
  });

  test("falls back to the ground after being lifted", () => {
    p.v -= 5;
    p.grounded = false;
    steps(world, p, TICK_HZ * 2, input());
    expect(p.grounded).toBe(true);
    expect(p.v).toBeCloseTo(groundV, 6);
  });

  test("walks right at walk speed and faces right", () => {
    steps(world, p, TICK_HZ, input({ moveX: 1 }));
    expect(p.vu).toBe(PLAYER.walkSpeed);
    expect(p.facing).toBe(1);
  });

  test("sprints at sprint speed", () => {
    steps(world, p, TICK_HZ, input({ moveX: 1, sprint: true }));
    expect(p.vu).toBe(PLAYER.sprintSpeed);
  });

  test("decelerates to a stop", () => {
    steps(world, p, TICK_HZ, input());
    expect(p.vu).toBe(0);
  });

  test("jump apex matches v²/2g and lands", () => {
    p.u = 60.5;
    let minV = p.v;
    for (let i = 0; i < TICK_HZ * 2; i++) {
      stepPlayer(world, p, input({ jump: true }));
      minV = Math.min(minV, p.v);
    }
    const apex = groundV - minV;
    const expected = (PLAYER.jumpVelocity * PLAYER.jumpVelocity) / (2 * PLAYER.gravity);
    expect(Math.abs(apex - expected)).toBeLessThan(0.25);
    expect(p.grounded).toBe(true);
  });

  test("short hop is strictly shorter than a full jump", () => {
    steps(world, p, 5, input()); // clear held-jump state
    const full = (PLAYER.jumpVelocity * PLAYER.jumpVelocity) / (2 * PLAYER.gravity);
    let minV = p.v;
    for (let i = 0; i < TICK_HZ * 2; i++) {
      stepPlayer(world, p, input({ jump: i < 4 }));
      minV = Math.min(minV, p.v);
    }
    expect(groundV - minV).toBeLessThan(full - 0.1);
  });

  test("wraps across the seam walking left", () => {
    const p2 = createPlayer(world, 1.5);
    steps(world, p2, TICK_HZ * 3, input({ moveX: -1 }));
    expect(p2.u).toBeGreaterThanOrEqual(0);
    expect(p2.u).toBeLessThan(world.config.columns);
    expect(p2.u).toBeGreaterThan(200);
  });
});

describe("collision", () => {
  const world = generatePlanet(DEFAULT_PLANET);

  test("a wall stops horizontal movement", () => {
    // carve a 2-tall pocket underground with stone all around
    const pu = 100;
    for (let du = -1; du <= 1; du++)
      for (let r = 8; r <= 12; r++) setTile(world, pu + du, r, STONE.id);
    setTile(world, pu, 9, 0);
    setTile(world, pu, 10, 0);
    const p = createPlayer(world, pu + 0.5);
    p.v = 11 - PLAYER.height / 2;
    p.vv = 0;
    steps(world, p, TICK_HZ, input({ moveX: 1 }));
    expect(p.vu).toBe(0);
    expect(p.u + PLAYER.width / 2).toBeLessThanOrEqual(pu + 1 + 1e-9);
  });
});

describe("ledge grab", () => {
  // an open room with a 2-tall wall on its right: wall col `wu` rows 9-10,
  // corner at row 9 with air above, floor at row 11
  const world = generatePlanet(DEFAULT_PLANET);
  const wu = 120;
  for (let du = -3; du <= 1; du++)
    for (let r = 6; r <= 12; r++) setTile(world, wu + du, r, STONE.id);
  for (let du = -3; du <= 0; du++)
    for (let r = 7; r <= 10; r++) setTile(world, wu + du, r, 0);
  setTile(world, wu, 9, STONE.id);
  setTile(world, wu, 10, STONE.id);

  const fallBesideWall = (): PlayerState => {
    const p = createPlayer(world, wu - 0.5);
    p.v = 8.8;
    p.vv = 0;
    p.grounded = false;
    for (let i = 0; i < TICK_HZ * 2 && !p.hanging; i++) stepPlayer(world, p, input({ moveX: 1 }));
    return p;
  };

  test("grabs the corner while falling toward the wall, flush", () => {
    const p = fallBesideWall();
    expect(p.hanging).toBe(true);
    expect(p.v).toBeCloseTo(9 + PLAYER.height / 2, 9);
    expect(p.u).toBeCloseTo(wu - PLAYER.width / 2, 9);
  });

  test("hangs indefinitely without input", () => {
    const p = fallBesideWall();
    steps(world, p, TICK_HZ, input());
    expect(p.hanging).toBe(true);
  });

  test("down releases; no instant regrab; lands on the floor", () => {
    const p = fallBesideWall();
    stepPlayer(world, p, input({ moveY: 1, moveX: 1 }));
    expect(p.hanging).toBe(false);
    let regrabbed = false;
    for (let i = 0; i < 5; i++) {
      stepPlayer(world, p, input({ moveX: 1 }));
      regrabbed ||= p.hanging;
    }
    expect(regrabbed).toBe(false);
    steps(world, p, TICK_HZ, input());
    expect(p.grounded).toBe(true);
  });

  test("jump from the hang launches upward", () => {
    const p = fallBesideWall();
    steps(world, p, 3, input()); // clear held-jump state
    stepPlayer(world, p, input({ jump: true }));
    expect(p.hanging).toBe(false);
    expect(p.vv).toBeLessThan(-PLAYER.jumpVelocity * 0.8);
  });

  test("mining out the ledge releases the hang", () => {
    const p = fallBesideWall();
    setTile(world, wu, 9, 0);
    stepPlayer(world, p, input());
    expect(p.hanging).toBe(false);
    setTile(world, wu, 9, STONE.id); // restore for other tests
  });
});
