import { defineConfig } from "vite";

// es2022 for top-level await (the atlas loads before the game boots)
export default defineConfig({ build: { target: "es2022" } });
