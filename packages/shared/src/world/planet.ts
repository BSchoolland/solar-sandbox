// Geometry sanity depends only on the rows/columns ratio:
// coreFraction ≈ e^(-2π · rows/columns). Keep the ratio roughly 0.15–0.6:
//   0.15 → core ~39% of surface radius (huge core, shallow dig)
//   0.275 → ~18% (the prototype: 66/240)
//   0.4  → ~8%
//   0.6  → ~2% (core is a dot)
//   1.0+ → degenerate: sub-pixel core, float precision breaks down
// Scale planets by growing columns and rows together.
export interface PlanetConfig {
  seed: number;
  columns: number; // tile columns, same at every depth
  rows: number;    // tile rows from the surface (row 0) down to the core boundary
}

export const DEFAULT_PLANET: PlanetConfig = {
  seed: 1,
  columns: 240,
  rows: 66,
};

// Render-side projection math. Ring radii shrink by S per row so cells stay
// square at every depth; whatever radius remains below the last row is the core.
export const ringRatio = (columns: number): number => 1 - (2 * Math.PI) / columns;

export const coreFraction = (config: PlanetConfig): number =>
  Math.pow(ringRatio(config.columns), config.rows);
