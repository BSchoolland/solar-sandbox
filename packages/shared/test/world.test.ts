import { describe, expect, test } from "bun:test";
import {
  createWorld,
  DEFAULT_PLANET,
  GRASS,
  setTile,
  topSolidRowAt,
  tileAt,
  wrapDelta,
} from "../src";

describe("wrapDelta", () => {
  const N = 240;

  test("straight-line distance when the seam is not the short way", () => {
    expect(wrapDelta(10, 30, N)).toBe(20);
    expect(wrapDelta(30, 10, N)).toBe(-20);
  });

  test("goes through the seam when that is shorter", () => {
    expect(wrapDelta(235, 5, N)).toBe(10);
    expect(wrapDelta(5, 235, N)).toBe(-10);
  });

  test("zero distance and the half-way tie", () => {
    expect(wrapDelta(100, 100, N)).toBe(0);
    // exactly opposite is a tie; the contract picks the negative end of [-n/2, n/2)
    expect(wrapDelta(0, 120, N)).toBe(-120);
  });

  test("fractional positions survive", () => {
    expect(wrapDelta(239.5, 0.5, N)).toBeCloseTo(1);
  });
});

describe("topSolidRowAt", () => {
  test("finds the topmost filled row of a wrapped column", () => {
    const world = createWorld(DEFAULT_PLANET);
    setTile(world, 5, 4, GRASS.id);
    setTile(world, 5, 7, GRASS.id);

    expect(topSolidRowAt(world, 5)).toBe(4);
    expect(topSolidRowAt(world, 5 + DEFAULT_PLANET.columns)).toBe(4);
  });

  test("refuses a column of open sky", () => {
    const world = createWorld(DEFAULT_PLANET);
    expect(() => topSolidRowAt(world, 5)).toThrow("no solid row");
  });
});

describe("setTile", () => {
  test("bumps rev so caches notice every mutation", () => {
    const world = createWorld(DEFAULT_PLANET);
    const before = world.rev;
    setTile(world, 5, 3, 2);
    expect(world.rev).toBe(before + 1);
    expect(tileAt(world, 5, 3)).toBe(2);
    setTile(world, 5, 3, 0);
    expect(world.rev).toBe(before + 2);
  });
});
