import { DEFAULT_PLANET, generatePlanet, hashWorld } from "@game/shared";

// Proves shared runs in the browser and worldgen matches the server's.
// The real client begins at build-order step 2 (see ARCHITECTURE.md).
const world = generatePlanet(DEFAULT_PLANET);
document.body.textContent =
  `planet: seed ${world.config.seed}, ${world.config.columns}×${world.config.rows} tiles, ` +
  `gen hash ${hashWorld(world).toString(16)}`;
