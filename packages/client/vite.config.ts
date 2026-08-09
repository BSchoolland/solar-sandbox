import { defineConfig } from "vite";

// COOP/COEP make the page cross-origin isolated, which unclamps
// performance.now() from Chrome's 100µs default to 5µs — our perf spans
// are sub-millisecond, so the clamp would swallow them.
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// es2022 for top-level await (the atlas loads before the game boots)
export default defineConfig({
  build: { target: "es2022" },
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
});
