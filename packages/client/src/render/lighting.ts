import { TICK_HZ, type PlanetConfig } from "@game/shared";
import {
  LIGHT_MATERIAL,
  LIGHT_MATERIAL_NAMES,
  type LightMaterialField,
  type LightMaterialName,
} from "./lightMaterials";

// OVERVIEW
//
// The renderer keeps a tiny lighting image, called a lightmap, alongside the
// image that contains the visible tiles. There is one lightmap pixel for every
// tile in the camera window.
//
// Each lightmap pixel has the usual four image channels, but we use them for:
//
//   Red   = red light arriving from nearby light sources
//   Green = green light arriving from nearby light sources
//   Blue  = blue light arriving from nearby light sources
//   Alpha = how much light from the sky can reach this tile
//
// Keeping sky access separate from sky color is important. Digging a hole only
// changes whether sky light can reach a tile, so it makes us recompute this
// lightmap. The changing time of day only changes the color of that sky light,
// so the GPU can animate day and night every frame without recomputing it.
//
// The constants and overall model were chosen in the lighting lab at
// packages/client/spikes/lighting. Retune the lab first, then copy its result
// here.

type RgbColor = readonly [red: number, green: number, blue: number];

// Light loses some strength every time it moves into a neighboring tile. Air
// lets much more light through than a solid tile does, and a tree filters it
// rather than stopping it: a trunk that swallowed all light would stand in a
// black shaft of its own making.
const SKY_LIGHT_RETAINED_AFTER_ONE_TILE: Record<LightMaterialName, number> = {
  air: 0.8,
  solid: 0.3,
  wood: 0.7,
  foliage: 0.55,
};

const LOCAL_LIGHT_RETAINED_AFTER_ONE_TILE: Record<LightMaterialName, number> = {
  air: 0.7,
  solid: 0.3,
  wood: 0.65,
  foliage: 0.5,
};

// Indexed by LightMaterialId so the spreading loops never touch a string.
const retentionByMaterial = (
  byName: Record<LightMaterialName, number>,
): Float32Array => Float32Array.from(LIGHT_MATERIAL_NAMES, (name) => byName[name]);

const SKY_RETENTION = retentionByMaterial(SKY_LIGHT_RETAINED_AFTER_ONE_TILE);
const LOCAL_RETENTION = retentionByMaterial(LOCAL_LIGHT_RETAINED_AFTER_ONE_TILE);

const CORE_GLOW_STRENGTH = 0.6;

// One sweep moves light all the way along straight lines. Repeating the four
// directional sweeps lets light make turns and settle around corners.
const LIGHT_SPREAD_ROUNDS = 2;

// Applied in the warp shader after all sources of light have been combined.
export const POST = {
  darknessFloor: 0.01,
  brightnessLevels: 5,
  ditherStrength: 0.5,
  gamma: 0.7,
};

// The sun is a direction in the game world. Deriving it from the synchronized
// world tick means every client sees the same time of day without sending a
// separate clock over the network.
export const DAY_SECONDS = 125;
const SUN_STARTING_FRACTION_OF_A_DAY = 0.25;

export function sunPhiAt(worldTick: number): number {
  const elapsedDays = worldTick / (TICK_HZ * DAY_SECONDS);
  const sunPositionInTurns = SUN_STARTING_FRACTION_OF_A_DAY + elapsedDays;
  return sunPositionInTurns * 2 * Math.PI;
}

// "Sun elevation" is a number from -1 to 1 for a particular point on the
// planet:
//
//   -1 = the sun is directly below that point (midnight)
//    0 = the sun is on its horizon (sunrise or sunset)
//    1 = the sun is directly overhead (noon)
const SKY_LIGHT_PALETTE = {
  night: [0.1, 0.12, 0.22] as RgbColor,
  noon: [1.0, 0.97, 0.92] as RgbColor,
  dawn: [1.0, 0.45, 0.22] as RgbColor,
  dayBeginsAtElevation: -0.1,
  fullDaylightAtElevation: 0.15,
  dawnColorBeginsAtElevation: 0.0,
  noonColorReachedAtElevation: 0.35,
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function interpolate(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

// GLSL's smoothstep function eases from 0 to 1 instead of changing abruptly.
// This TypeScript twin keeps entity lighting identical to terrain lighting.
function smoothstep(start: number, end: number, value: number): number {
  const linearProgress = clamp((value - start) / (end - start), 0, 1);
  return linearProgress * linearProgress * (3 - 2 * linearProgress);
}

function daylightAmount(sunElevation: number): number {
  return smoothstep(
    SKY_LIGHT_PALETTE.dayBeginsAtElevation,
    SKY_LIGHT_PALETTE.fullDaylightAtElevation,
    sunElevation,
  );
}

function noonColorAmount(sunElevation: number): number {
  return smoothstep(
    SKY_LIGHT_PALETTE.dawnColorBeginsAtElevation,
    SKY_LIGHT_PALETTE.noonColorReachedAtElevation,
    sunElevation,
  );
}

function skyLightChannel(
  colorChannel: 0 | 1 | 2,
  sunElevation: number,
): number {
  const daylight = daylightAmount(sunElevation);
  const noonColor = noonColorAmount(sunElevation);
  const daytimeColor = interpolate(
    SKY_LIGHT_PALETTE.dawn[colorChannel],
    SKY_LIGHT_PALETTE.noon[colorChannel],
    noonColor,
  );

  return interpolate(
    SKY_LIGHT_PALETTE.night[colorChannel],
    daytimeColor,
    daylight,
  );
}

export function skyLightColor(sunElevation: number): [number, number, number] {
  return [
    skyLightChannel(0, sunElevation),
    skyLightChannel(1, sunElevation),
    skyLightChannel(2, sunElevation),
  ];
}

// The terrain is lit on the GPU, while entities are lit on the CPU. Both need
// the exact same sky-color calculation. Rather than maintain two copies by
// hand, this function writes the palette above into GLSL source code.
function rgbColorAsGlsl(color: RgbColor): string {
  const components = color.map((component) => component.toFixed(3));
  return `vec3(${components.join(", ")})`;
}

export const SKY_LIGHT_GLSL = `
  float dayAmt(float sunElevation) {
    return smoothstep(
      ${SKY_LIGHT_PALETTE.dayBeginsAtElevation.toFixed(3)},
      ${SKY_LIGHT_PALETTE.fullDaylightAtElevation.toFixed(3)},
      sunElevation
    );
  }

  vec3 skyLightColor(float sunElevation) {
    vec3 daytimeColor = mix(
      ${rgbColorAsGlsl(SKY_LIGHT_PALETTE.dawn)},
      ${rgbColorAsGlsl(SKY_LIGHT_PALETTE.noon)},
      smoothstep(
        ${SKY_LIGHT_PALETTE.dawnColorBeginsAtElevation.toFixed(3)},
        ${SKY_LIGHT_PALETTE.noonColorReachedAtElevation.toFixed(3)},
        sunElevation
      )
    );

    return mix(
      ${rgbColorAsGlsl(SKY_LIGHT_PALETTE.night)},
      daytimeColor,
      dayAmt(sunElevation)
    );
  }`;

export interface LightSource {
  u: number;
  v: number;
  color: [number, number, number];
}

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

// This builds the CPU-side lightmap. "windowColumnCount" and
// "windowRowCount" describe the camera window, not the whole planet.
export function createLightmap(
  planet: PlanetConfig,
  windowColumnCount: number,
  windowRowCount: number,
  materialAt: LightMaterialField,
) {
  const planetColumnCount = planet.columns;
  const planetRowCount = planet.rows;
  const radiansPerPlanetColumn = (2 * Math.PI) / planetColumnCount;
  const lightmapCellCount = windowColumnCount * windowRowCount;

  // These arrays are scratch space used while spreading light. Each array has
  // one entry per lightmap cell. Materials select how much light survives.
  const cellMaterial = new Uint8Array(lightmapCellCount);
  const skyTransmittance = new Float32Array(lightmapCellCount);
  const localRedLight = new Float32Array(lightmapCellCount);
  const localGreenLight = new Float32Array(lightmapCellCount);
  const localBlueLight = new Float32Array(lightmapCellCount);

  // This is the finished RGBA image uploaded to the GPU. Image channels are
  // bytes from 0 to 255, so each lightmap cell occupies four array entries.
  const outputTextureBytes = new Uint8Array(lightmapCellCount * 4);

  function cellIndex(windowColumn: number, windowRow: number): number {
    return windowRow * windowColumnCount + windowColumn;
  }

  function clearLightFromPreviousComputation(): void {
    skyTransmittance.fill(0);
    localRedLight.fill(0);
    localGreenLight.fill(0);
    localBlueLight.fill(0);
  }

  function recordMaterialsAndInitialLight(
    windowLeftWorldColumn: number,
    windowTopWorldRow: number,
  ): void {
    for (let windowRow = 0; windowRow < windowRowCount; windowRow++) {
      const worldRow = windowTopWorldRow + windowRow;

      for (
        let windowColumn = 0;
        windowColumn < windowColumnCount;
        windowColumn++
      ) {
        const currentCellIndex = cellIndex(windowColumn, windowRow);
        const worldColumn =
          (windowLeftWorldColumn + windowColumn) % planetColumnCount;
        const material = materialAt(worldColumn, worldRow);
        cellMaterial[currentCellIndex] = material;

        // Rows above the surface see the sky directly; anything standing in
        // them still filters what reaches the cell it occupies.
        if (worldRow < 0) {
          skyTransmittance[currentCellIndex] = material === LIGHT_MATERIAL.air
            ? 1
            : SKY_RETENTION[material]!;
        }
      }

      if (worldRow === planetRowCount - 1) {
        seedCoreGlowAlongRow(windowRow);
      }
    }
  }

  function seedCoreGlowAlongRow(windowRow: number): void {
    for (
      let windowColumn = 0;
      windowColumn < windowColumnCount;
      windowColumn++
    ) {
      const currentCellIndex = cellIndex(windowColumn, windowRow);
      localRedLight[currentCellIndex] = CORE_GLOW_STRENGTH;
      localGreenLight[currentCellIndex] = CORE_GLOW_STRENGTH * 0.55;
      localBlueLight[currentCellIndex] = CORE_GLOW_STRENGTH * 0.28;
    }
  }

  function seedLocalLightSources(
    windowLeftWorldColumn: number,
    windowTopWorldRow: number,
    lightSources: LightSource[],
  ): void {
    for (const lightSource of lightSources) {
      const sourceWorldColumn = Math.floor(lightSource.u);
      const sourceWorldRow = Math.floor(lightSource.v);
      const sourceWindowColumn = positiveModulo(
        sourceWorldColumn - windowLeftWorldColumn,
        planetColumnCount,
      );
      const sourceWindowRow = sourceWorldRow - windowTopWorldRow;

      const sourceIsOutsideWindow =
        sourceWindowColumn >= windowColumnCount ||
        sourceWindowRow < 0 ||
        sourceWindowRow >= windowRowCount;

      if (sourceIsOutsideWindow) continue;

      const sourceCellIndex = cellIndex(
        sourceWindowColumn,
        sourceWindowRow,
      );

      // If two lights occupy the same tile, keep the brightest value in each
      // color channel. Adding them could make overlapping lights arbitrarily
      // bright and would not match the flood model used by the lab.
      localRedLight[sourceCellIndex] = Math.max(
        localRedLight[sourceCellIndex],
        lightSource.color[0],
      );
      localGreenLight[sourceCellIndex] = Math.max(
        localGreenLight[sourceCellIndex],
        lightSource.color[1],
      );
      localBlueLight[sourceCellIndex] = Math.max(
        localBlueLight[sourceCellIndex],
        lightSource.color[2],
      );
    }
  }

  // Try to move light from one neighboring cell into another. The destination
  // cell's material decides how much survives the move.
  function spreadLightFromNeighbor(
    destinationCellIndex: number,
    neighboringCellIndex: number,
  ): void {
    const material = cellMaterial[destinationCellIndex]!;
    const retainedSky = SKY_RETENTION[material]!;
    const retainedLocal = LOCAL_RETENTION[material]!;

    const incomingSkyLight =
      skyTransmittance[neighboringCellIndex] * retainedSky;
    skyTransmittance[destinationCellIndex] = Math.max(
      skyTransmittance[destinationCellIndex],
      incomingSkyLight,
    );

    spreadColorChannelFromNeighbor(
      localRedLight,
      destinationCellIndex,
      neighboringCellIndex,
      retainedLocal,
    );
    spreadColorChannelFromNeighbor(
      localGreenLight,
      destinationCellIndex,
      neighboringCellIndex,
      retainedLocal,
    );
    spreadColorChannelFromNeighbor(
      localBlueLight,
      destinationCellIndex,
      neighboringCellIndex,
      retainedLocal,
    );
  }

  function spreadColorChannelFromNeighbor(
    colorChannel: Float32Array,
    destinationCellIndex: number,
    neighboringCellIndex: number,
    retainedLight: number,
  ): void {
    const incomingLight =
      colorChannel[neighboringCellIndex] * retainedLight;
    colorChannel[destinationCellIndex] = Math.max(
      colorChannel[destinationCellIndex],
      incomingLight,
    );
  }

  function spreadLightHorizontally(): void {
    // Usually a camera window only shows part of the planet, and its left and
    // right edges are not neighbors. If it shows every planet column, however,
    // those edges meet at the planet's wrap seam and light may cross them.
    const windowWrapsAroundWholePlanet =
      windowColumnCount === planetColumnCount;

    for (let windowRow = 0; windowRow < windowRowCount; windowRow++) {
      const firstCellInRow = cellIndex(0, windowRow);
      const lastCellInRow = cellIndex(windowColumnCount - 1, windowRow);

      if (windowWrapsAroundWholePlanet) {
        spreadLightFromNeighbor(firstCellInRow, lastCellInRow);
      }

      // Walk left to right. Because the arrays are updated immediately, light
      // entering from the left can travel through the entire row in one walk.
      for (
        let windowColumn = 1;
        windowColumn < windowColumnCount;
        windowColumn++
      ) {
        const currentCell = cellIndex(windowColumn, windowRow);
        spreadLightFromNeighbor(currentCell, currentCell - 1);
      }

      if (windowWrapsAroundWholePlanet) {
        spreadLightFromNeighbor(lastCellInRow, firstCellInRow);
      }

      // Now do the same in the opposite direction.
      for (
        let windowColumn = windowColumnCount - 2;
        windowColumn >= 0;
        windowColumn--
      ) {
        const currentCell = cellIndex(windowColumn, windowRow);
        spreadLightFromNeighbor(currentCell, currentCell + 1);
      }
    }
  }

  function spreadLightVertically(): void {
    for (
      let windowColumn = 0;
      windowColumn < windowColumnCount;
      windowColumn++
    ) {
      // Top to bottom.
      for (let windowRow = 1; windowRow < windowRowCount; windowRow++) {
        const currentCell = cellIndex(windowColumn, windowRow);
        const cellAbove = cellIndex(windowColumn, windowRow - 1);
        spreadLightFromNeighbor(currentCell, cellAbove);
      }

      // Bottom to top.
      for (
        let windowRow = windowRowCount - 2;
        windowRow >= 0;
        windowRow--
      ) {
        const currentCell = cellIndex(windowColumn, windowRow);
        const cellBelow = cellIndex(windowColumn, windowRow + 1);
        spreadLightFromNeighbor(currentCell, cellBelow);
      }
    }
  }

  function spreadAllLightThroughWindow(): void {
    for (
      let spreadRound = 0;
      spreadRound < LIGHT_SPREAD_ROUNDS;
      spreadRound++
    ) {
      spreadLightHorizontally();
      spreadLightVertically();
    }
  }

  function lightStrengthAsTextureByte(lightStrength: number): number {
    return Math.min(255, lightStrength * 255);
  }

  function writeFinishedLightmapTexture(): void {
    for (
      let lightmapCellIndex = 0;
      lightmapCellIndex < lightmapCellCount;
      lightmapCellIndex++
    ) {
      const firstTextureByte = lightmapCellIndex * 4;
      outputTextureBytes[firstTextureByte] = lightStrengthAsTextureByte(
        localRedLight[lightmapCellIndex],
      );
      outputTextureBytes[firstTextureByte + 1] = lightStrengthAsTextureByte(
        localGreenLight[lightmapCellIndex],
      );
      outputTextureBytes[firstTextureByte + 2] = lightStrengthAsTextureByte(
        localBlueLight[lightmapCellIndex],
      );
      outputTextureBytes[firstTextureByte + 3] = lightStrengthAsTextureByte(
        skyTransmittance[lightmapCellIndex],
      );
    }
  }

  function compute(
    windowLeftWorldColumn: number,
    windowTopWorldRow: number,
    lightSources: LightSource[],
  ): void {
    clearLightFromPreviousComputation();
    recordMaterialsAndInitialLight(
      windowLeftWorldColumn,
      windowTopWorldRow,
    );
    seedLocalLightSources(
      windowLeftWorldColumn,
      windowTopWorldRow,
      lightSources,
    );
    spreadAllLightThroughWindow();
    writeFinishedLightmapTexture();
  }

  function textureByteIndex(
    windowColumn: number,
    windowRow: number,
    colorChannel: 0 | 1 | 2 | 3,
  ): number {
    return (cellIndex(windowColumn, windowRow) * 4) + colorChannel;
  }

  function sampleTextureChannel(
    windowColumn: number,
    windowRow: number,
    colorChannel: 0 | 1 | 2 | 3,
  ): number {
    const byteValue =
      outputTextureBytes[
        textureByteIndex(windowColumn, windowRow, colorChannel)
      ];
    return byteValue / 255;
  }

  // The GPU uses bilinear texture sampling, which blends the nearest four
  // lightmap pixels instead of making lighting jump at tile boundaries. This
  // CPU version performs the same blend for entities.
  function bilinearlySampleTextureChannel(
    lightmapX: number,
    lightmapY: number,
    colorChannel: 0 | 1 | 2 | 3,
  ): number {
    const leftColumn = Math.floor(lightmapX);
    const topRow = Math.floor(lightmapY);
    const horizontalProgress = lightmapX - leftColumn;
    const verticalProgress = lightmapY - topRow;

    const topLeft = sampleTextureChannel(
      leftColumn,
      topRow,
      colorChannel,
    );
    const topRight = sampleTextureChannel(
      leftColumn + 1,
      topRow,
      colorChannel,
    );
    const bottomLeft = sampleTextureChannel(
      leftColumn,
      topRow + 1,
      colorChannel,
    );
    const bottomRight = sampleTextureChannel(
      leftColumn + 1,
      topRow + 1,
      colorChannel,
    );

    const topBlend = interpolate(topLeft, topRight, horizontalProgress);
    const bottomBlend = interpolate(
      bottomLeft,
      bottomRight,
      horizontalProgress,
    );
    return interpolate(topBlend, bottomBlend, verticalProgress);
  }

  function worldPositionToLightmapPosition(
    worldColumn: number,
    worldRow: number,
    windowLeftWorldColumn: number,
    windowTopWorldRow: number,
  ): [lightmapX: number, lightmapY: number] {
    // A lightmap texel represents the center of a tile, hence the half-tile
    // subtraction. Leave a tiny margin at the far edge so bilinear sampling can
    // safely read both neighboring texels.
    const finalSafeColumn = windowColumnCount - 1.001;
    const finalSafeRow = windowRowCount - 1.001;
    const columnWithinWindow = positiveModulo(
      worldColumn - windowLeftWorldColumn,
      planetColumnCount,
    );
    const rowWithinWindow = worldRow - windowTopWorldRow;

    return [
      clamp(columnWithinWindow - 0.5, 0, finalSafeColumn),
      clamp(rowWithinWindow - 0.5, 0, finalSafeRow),
    ];
  }

  function postProcessEntityLight(lightStrength: number): number {
    // Terrain also quantizes and dithers this value in the shader. We skip
    // those two steps for moving entities because a screen-space dither pattern
    // would shimmer across them while they move.
    const gammaAdjustedLight = Math.pow(lightStrength, POST.gamma);
    return POST.darknessFloor +
      (1 - POST.darknessFloor) * gammaAdjustedLight;
  }

  function finalEntityLightChannel(
    localLightChannel: 0 | 1 | 2,
    skyColor: RgbColor,
    lightmapX: number,
    lightmapY: number,
    skyAccess: number,
  ): number {
    const localLight = bilinearlySampleTextureChannel(
      lightmapX,
      lightmapY,
      localLightChannel,
    );
    const lightFromSky = skyColor[localLightChannel] * skyAccess;
    return postProcessEntityLight(localLight + lightFromSky);
  }

  function lightAt(
    worldColumn: number,
    worldRow: number,
    windowLeftWorldColumn: number,
    windowTopWorldRow: number,
    sunPhi: number,
  ): [number, number, number] {
    const [lightmapX, lightmapY] = worldPositionToLightmapPosition(
      worldColumn,
      worldRow,
      windowLeftWorldColumn,
      windowTopWorldRow,
    );

    const skyAccess = bilinearlySampleTextureChannel(
      lightmapX,
      lightmapY,
      3,
    );
    const positionAngleAroundPlanet =
      worldColumn * radiansPerPlanetColumn;
    const sunElevation = Math.cos(positionAngleAroundPlanet - sunPhi);
    const skyColor = skyLightColor(sunElevation);

    return [
      finalEntityLightChannel(0, skyColor, lightmapX, lightmapY, skyAccess),
      finalEntityLightChannel(1, skyColor, lightmapX, lightmapY, skyAccess),
      finalEntityLightChannel(2, skyColor, lightmapX, lightmapY, skyAccess),
    ];
  }

  return {
    out: outputTextureBytes,
    compute,
    lightAt,
  };
}

export type Lightmap = ReturnType<typeof createLightmap>;
