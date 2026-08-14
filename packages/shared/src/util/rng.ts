// Deterministic randomness only — the sim never touches Math.random.

// Position-stable hash for worldgen: same (a, b) always gives the same value.
export function hash2(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export interface StatefulRandom {
  readonly state: number;
  next(): number;
}

export function statefulMulberry32(seed: number): StatefulRandom {
  let state = seed >>> 0;
  return {
    get state() {
      return state;
    },
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    },
  };
}

// Sequential PRNG for callers that do not need to persist its state.
export function mulberry32(seed: number): () => number {
  const random = statefulMulberry32(seed);
  return () => random.next();
}
