import type { LightEngine, ParamSpec } from "./engines";

// DOM controls for the lab. Everything that changes a lightmap calls bump()
// so the harness recomputes; sun and post settings are shader uniforms read
// every frame and need no bump.

export interface SpikeSettings {
  sunT: number; // day fraction 0..1; sunPhi = sunT * 2π
  playing: boolean;
  daySeconds: number;
  engine: number;
  chunky: boolean;
  floorV: number;
  quant: number;
  dither: number;
  gamma: number;
}

export const DEFAULT_SETTINGS: SpikeSettings = {
  sunT: 0.25,
  playing: false,
  daySeconds: 125,
  engine: 1,
  chunky: false,
  floorV: 0.01,
  quant: 5,
  dither: 0.5,
  gamma: 0.7,
};

export function createPanel(
  host: HTMLElement,
  engines: LightEngine[],
  s: SpikeSettings,
  bump: () => void,
) {
  const decimals = (step: number): number => Math.max(0, -Math.floor(Math.log10(step)));

  function slider(
    label: string,
    min: number,
    max: number,
    step: number,
    get: () => number,
    set: (v: number) => void,
  ): HTMLElement {
    const row = document.createElement("label");
    row.className = "row";
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(get());
    const val = document.createElement("span");
    val.className = "val";
    val.textContent = get().toFixed(decimals(step));
    input.oninput = () => {
      set(Number(input.value));
      val.textContent = get().toFixed(decimals(step));
    };
    row.append(span(label), input, val);
    return row;
  }

  function checkbox(label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement {
    const row = document.createElement("label");
    row.className = "row";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = get();
    input.onchange = () => set(input.checked);
    row.append(span(label), input);
    return row;
  }

  function span(text: string): HTMLElement {
    const el = document.createElement("span");
    el.textContent = text;
    return el;
  }

  function section(title: string, ...children: HTMLElement[]): HTMLElement {
    const el = document.createElement("div");
    el.className = "section";
    const h = document.createElement("h3");
    h.textContent = title;
    el.append(h, ...children);
    return el;
  }

  function engineParams(engine: LightEngine): HTMLElement {
    const box = document.createElement("div");
    for (const p of engine.params as ParamSpec[]) {
      box.append(
        slider(p.label, p.min, p.max, p.step, () => engine.values[p.key], (v) => {
          engine.values[p.key] = v;
          bump();
        }),
      );
    }
    return box;
  }

  const select = document.createElement("select");
  for (const e of engines) select.append(new Option(e.name));
  select.selectedIndex = s.engine;
  let params = engineParams(engines[s.engine]);

  function setEngine(i: number): void {
    s.engine = i;
    select.selectedIndex = i;
    const fresh = engineParams(engines[i]);
    params.replaceWith(fresh);
    params = fresh;
  }
  select.onchange = () => setEngine(select.selectedIndex);

  const sunSlider = slider("time of day", 0, 1, 0.005, () => s.sunT, (v) => (s.sunT = v));

  host.append(
    section(
      "sun",
      sunSlider,
      checkbox("play", () => s.playing, (v) => (s.playing = v)),
      slider("day length (s)", 10, 600, 5, () => s.daySeconds, (v) => (s.daySeconds = v)),
    ),
    section("engine", select, params),
    section(
      "post",
      checkbox("chunky (per-tile)", () => s.chunky, (v) => (s.chunky = v)),
      slider("darkness floor", 0, 0.4, 0.01, () => s.floorV, (v) => (s.floorV = v)),
      slider("light levels (0 = off)", 0, 16, 1, () => s.quant, (v) => (s.quant = v)),
      slider("dither", 0, 1, 0.05, () => s.dither, (v) => (s.dither = v)),
      slider("gamma", 0.5, 2.5, 0.05, () => s.gamma, (v) => (s.gamma = v)),
    ),
  );

  const sunInput = sunSlider.querySelector("input")!;
  const sunVal = sunSlider.querySelector(".val")!;
  return {
    setEngine,
    syncSun(): void {
      sunInput.value = String(s.sunT);
      sunVal.textContent = s.sunT.toFixed(2);
    },
  };
}
