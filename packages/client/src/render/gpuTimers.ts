// GPU pass timing via EXT_disjoint_timer_query_webgl2. CPU spans around gl.*
// calls only measure command *issue*; these queries measure the GPU actually
// executing a pass. Results arrive a few frames later — poll() collects them
// into per-span rings. Spans cannot nest (one TIME_ELAPSED query at a time).

const CAPACITY = 120;

export interface GpuSpanStats {
  mean: number;
  p95: number;
  max: number;
}

export function createGpuTimers(gl: WebGL2RenderingContext) {
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const samples = new Map<string, number[]>(); // ms
  const pending: { name: string; query: WebGLQuery }[] = [];
  let active = false;

  function stats(values: number[]): GpuSpanStats {
    const s = [...values].sort((a, b) => a - b);
    return {
      mean: s.reduce((a, b) => a + b, 0) / s.length,
      p95: s[Math.floor(s.length * 0.95)] ?? s[s.length - 1],
      max: s[s.length - 1],
    };
  }

  return {
    available: ext !== null,

    begin(name: string): void {
      if (!ext) return;
      if (active) throw new Error(`gpu.begin("${name}") while another span is open`);
      active = true;
      const query = gl.createQuery()!;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      pending.push({ name, query });
    },

    end(): void {
      if (!ext) return;
      if (!active) throw new Error("gpu.end without begin");
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      active = false;
    },

    // Once per frame, outside any span.
    poll(): void {
      if (!ext) return;
      // a disjoint event (context hiccup, power state change) poisons
      // everything in flight — discard rather than record garbage
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        for (const p of pending) gl.deleteQuery(p.query);
        pending.length = 0;
        return;
      }
      while (pending.length > 0) {
        const p = pending[0];
        if (!gl.getQueryParameter(p.query, gl.QUERY_RESULT_AVAILABLE)) break;
        const ns = gl.getQueryParameter(p.query, gl.QUERY_RESULT) as number;
        gl.deleteQuery(p.query);
        pending.shift();
        let ring = samples.get(p.name);
        if (!ring) samples.set(p.name, (ring = []));
        ring.push(ns / 1e6);
        if (ring.length > CAPACITY) ring.shift();
      }
    },

    summary(): string {
      if (!ext) return "gpu: timer extension unavailable";
      if (samples.size === 0) return "gpu: warming up";
      const parts = [...samples].map(([name, v]) => `${name} ${stats(v).mean.toFixed(2)}`);
      return `gpu ms: ${parts.join("  ")}`;
    },

    report(): Record<string, GpuSpanStats> {
      const out: Record<string, GpuSpanStats> = {};
      for (const [name, v] of samples) out[name] = stats(v);
      return out;
    },
  };
}

export type GpuTimers = ReturnType<typeof createGpuTimers>;
