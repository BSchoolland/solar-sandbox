// Frame instrumentation: wrap each stage in begin/end, bracket the whole
// frame with beginFrame/endFrame, and read aggregates over the last ~5s.
// These are CPU wall times — a span around gl.* calls measures the cost of
// *issuing* the commands, not running them; GPU-side numbers need timer
// queries (client-only, not built yet).

// Present in both the browser and Bun; shared deliberately claims no DOM lib.
declare const performance: { now(): number };

const CAPACITY = 300; // frames kept, ~5s at 60fps

export interface SpanStats {
  mean: number;
  p95: number;
  max: number;
}

export interface PerfReport {
  frames: number;
  spans: Record<string, SpanStats>;
}

const frames: Record<string, number>[] = [];
const starts = new Map<string, number>();
const order: string[] = []; // span display order = first seen
let current: Record<string, number> | null = null;
let frameStart = 0;

function stats(values: number[]): SpanStats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  return {
    mean,
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? sorted[sorted.length - 1],
    max: sorted[sorted.length - 1],
  };
}

function spanValues(name: string): number[] {
  return frames.map((f) => f[name] ?? 0);
}

export const perf = {
  beginFrame(): void {
    current = {};
    frameStart = performance.now();
  },

  begin(name: string): void {
    starts.set(name, performance.now());
  },

  // Accumulates, so a span may open and close several times per frame.
  end(name: string): void {
    const t0 = starts.get(name);
    if (t0 === undefined) throw new Error(`perf.end("${name}") without begin`);
    if (!current) throw new Error(`perf.end("${name}") outside a frame`);
    starts.delete(name);
    current[name] = (current[name] ?? 0) + (performance.now() - t0);
    if (!order.includes(name)) order.push(name);
  },

  endFrame(): void {
    if (!current) throw new Error("perf.endFrame without beginFrame");
    if (starts.size > 0) {
      throw new Error(`perf.endFrame with open spans: ${[...starts.keys()].join(", ")}`);
    }
    current["frame"] = performance.now() - frameStart;
    frames.push(current);
    current = null;
    if (frames.length > CAPACITY) frames.shift();
  },

  // One line for the HUD: mean ms per span. "frame" is busy time inside the
  // frame callback; the gap to 16.7ms is idle waiting for vsync.
  summary(): string {
    if (frames.length === 0) return "perf: no frames yet";
    const parts = ["frame", ...order].map(
      (name) => `${name} ${stats(spanValues(name)).mean.toFixed(2)}`,
    );
    return `ms: ${parts.join("  ")}`;
  },

  report(): PerfReport {
    const spans: Record<string, SpanStats> = {};
    for (const name of ["frame", ...order]) {
      if (frames.length > 0) spans[name] = stats(spanValues(name));
    }
    return { frames: frames.length, spans };
  },
};
