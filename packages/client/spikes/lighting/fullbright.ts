import type { LightEngine } from "./engines";

// The control group: every tile fully lit, no sky term.
export function createFullbright(): LightEngine {
  return {
    name: "fullbright",
    needsSun: false,
    params: [],
    values: {},
    compute({ out }) {
      for (let i = 0; i < out.length; i += 4) {
        out[i] = out[i + 1] = out[i + 2] = 255;
        out[i + 3] = 0;
      }
    },
  };
}
