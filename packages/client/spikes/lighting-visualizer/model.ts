import { POST, skyLightColor } from "../../src/render/lighting";

export const GRID_COLUMN_COUNT = 26;
export const GRID_ROW_COUNT = 16;
export const OPEN_SKY_ROW_COUNT = 3;

export type StageId =
  | "seed"
  | "spread"
  | "combine"
  | "gamma"
  | "quantize"
  | "dither"
  | "floor"
  | "complete";

export interface StageDescription {
  id: StageId;
  shortLabel: string;
  title: string;
  explanation: string;
}

export const STAGES: StageDescription[] = [
  {
    id: "seed",
    shortLabel: "01",
    title: "Seed sources",
    explanation: "Open sky starts with 100% sky access. The torch and core start with local RGB light.",
  },
  {
    id: "spread",
    shortLabel: "02",
    title: "Spread",
    explanation: "Each tile compares its current light with a weakened copy of one neighbor's light.",
  },
  {
    id: "combine",
    shortLabel: "03",
    title: "Combine",
    explanation: "Local RGB is added to the sky color multiplied by this tile's sky access.",
  },
  {
    id: "gamma",
    shortLabel: "04",
    title: "Gamma",
    explanation: "A curved brightness adjustment lifts dim light so caves remain readable.",
  },
  {
    id: "quantize",
    shortLabel: "05",
    title: "Make bands",
    explanation: "Continuous brightness is rounded into five deliberately visible light levels.",
  },
  {
    id: "dither",
    shortLabel: "06",
    title: "Dither",
    explanation: "A repeating 4×4 threshold pattern chooses which edge pixels enter the next light band.",
  },
  {
    id: "floor",
    shortLabel: "07",
    title: "Darkness floor",
    explanation: "A tiny minimum brightness keeps total darkness from becoming a featureless void.",
  },
  {
    id: "complete",
    shortLabel: "✓",
    title: "Complete",
    explanation: "This is the light value the renderer multiplies into the terrain color.",
  },
];

export type Direction = "right" | "left" | "down" | "up";

type SeedKind = "sky" | "core" | "torch";

type Operation =
  | { stage: "seed"; cellIndex: number; seedKind: SeedKind }
  | {
      stage: "spread";
      destinationCellIndex: number;
      neighboringCellIndex: number;
      direction: Direction;
      round: number;
    }
  | {
      stage: "combine" | "gamma" | "quantize" | "dither" | "floor";
      cellIndex: number;
    };

export interface StepSnapshot {
  stage: StageId;
  destinationCellIndex: number | null;
  neighboringCellIndex: number | null;
  title: string;
  formula: string;
  before: [number, number, number, number] | null;
  after: [number, number, number, number] | null;
  changed: boolean;
}

export interface Rgb {
  red: number;
  green: number;
  blue: number;
}

const LIGHT_RETAINED_AFTER_ONE_TILE = {
  skyThroughAir: 0.8,
  skyThroughSolid: 0.3,
  localSourceThroughAir: 0.7,
  localSourceThroughSolid: 0.3,
};

const CORE_GLOW_STRENGTH = 0.6;
const LIGHT_SPREAD_ROUNDS = 2;

export const BAYER_MATRIX = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
] as const;

function cellIndex(column: number, row: number): number {
  return row * GRID_COLUMN_COUNT + column;
}

export function cellCoordinates(index: number): { column: number; row: number } {
  return {
    column: index % GRID_COLUMN_COUNT,
    row: Math.floor(index / GRID_COLUMN_COUNT),
  };
}

function emptyFloatChannel(): Float32Array {
  const channel = new Float32Array(GRID_COLUMN_COUNT * GRID_ROW_COUNT);
  channel.fill(Number.NaN);
  return channel;
}

function copyFourChannels(
  red: Float32Array,
  green: Float32Array,
  blue: Float32Array,
  alpha: Float32Array,
  index: number,
): [number, number, number, number] {
  return [red[index], green[index], blue[index], alpha[index]];
}

function formatNumber(value: number): string {
  return value.toFixed(2);
}

export class LightingVisualizerModel {
  readonly solid = new Uint8Array(GRID_COLUMN_COUNT * GRID_ROW_COUNT);
  readonly skyTransmittance = new Float32Array(GRID_COLUMN_COUNT * GRID_ROW_COUNT);
  readonly localRed = new Float32Array(GRID_COLUMN_COUNT * GRID_ROW_COUNT);
  readonly localGreen = new Float32Array(GRID_COLUMN_COUNT * GRID_ROW_COUNT);
  readonly localBlue = new Float32Array(GRID_COLUMN_COUNT * GRID_ROW_COUNT);

  readonly combinedRed = emptyFloatChannel();
  readonly combinedGreen = emptyFloatChannel();
  readonly combinedBlue = emptyFloatChannel();
  readonly gammaRed = emptyFloatChannel();
  readonly gammaGreen = emptyFloatChannel();
  readonly gammaBlue = emptyFloatChannel();
  readonly quantizedRed = emptyFloatChannel();
  readonly quantizedGreen = emptyFloatChannel();
  readonly quantizedBlue = emptyFloatChannel();
  readonly ditheredRed = emptyFloatChannel();
  readonly ditheredGreen = emptyFloatChannel();
  readonly ditheredBlue = emptyFloatChannel();
  readonly finalRed = emptyFloatChannel();
  readonly finalGreen = emptyFloatChannel();
  readonly finalBlue = emptyFloatChannel();

  sunElevation = 0.38;
  torchCellIndex = cellIndex(9, 10);
  operationsCompleted = 0;
  changedOperationCount = 0;
  lastStep: StepSnapshot | null = null;

  private operations: Operation[] = [];
  private completedByStage = new Map<StageId, number>();
  private totalByStage = new Map<StageId, number>();

  constructor() {
    this.buildDemonstrationCave();
    this.restart();
  }

  get stage(): StageId {
    return this.operations[0]?.stage ?? "complete";
  }

  get totalOperationCount(): number {
    return this.operationsCompleted + this.operations.length;
  }

  get progress(): number {
    if (this.totalOperationCount === 0) return 1;
    return this.operationsCompleted / this.totalOperationCount;
  }

  stageProgress(stage: StageId): number {
    if (stage === "complete") return this.stage === "complete" ? 1 : 0;
    const total = this.totalByStage.get(stage) ?? 0;
    if (total === 0) return 0;
    return (this.completedByStage.get(stage) ?? 0) / total;
  }

  restart(): void {
    this.skyTransmittance.fill(0);
    this.localRed.fill(0);
    this.localGreen.fill(0);
    this.localBlue.fill(0);
    this.clearPostProcessingChannels();
    this.operationsCompleted = 0;
    this.changedOperationCount = 0;
    this.lastStep = null;
    this.completedByStage.clear();
    this.operations = this.buildOperations();
    this.totalByStage.clear();
    for (const operation of this.operations) {
      const currentTotal = this.totalByStage.get(operation.stage) ?? 0;
      this.totalByStage.set(operation.stage, currentTotal + 1);
    }
  }

  applyNextOperation(): boolean {
    const operation = this.operations.shift();
    if (!operation) return false;

    this.lastStep = this.applyOperation(operation);
    this.operationsCompleted++;
    const completedInStage = this.completedByStage.get(operation.stage) ?? 0;
    this.completedByStage.set(operation.stage, completedInStage + 1);
    if (this.lastStep.changed) this.changedOperationCount++;
    return true;
  }

  finishCurrentStage(): void {
    const stageToFinish = this.stage;
    while (this.operations[0]?.stage === stageToFinish) {
      this.applyNextOperation();
    }
  }

  setSolid(index: number, isSolid: boolean): void {
    this.solid[index] = isSolid ? 1 : 0;
    if (isSolid && this.torchCellIndex === index) {
      this.torchCellIndex = this.nearestAirCell(index);
    }
    this.restart();
  }

  moveTorch(index: number): void {
    this.solid[index] = 0;
    this.torchCellIndex = index;
    this.restart();
  }

  rawLightAt(index: number): Rgb {
    const skyColor = skyLightColor(this.sunElevation);
    return {
      red: this.localRed[index] + skyColor[0] * this.skyTransmittance[index],
      green: this.localGreen[index] + skyColor[1] * this.skyTransmittance[index],
      blue: this.localBlue[index] + skyColor[2] * this.skyTransmittance[index],
    };
  }

  visibleLightAt(index: number): Rgb {
    const rawLight = this.rawLightAt(index);
    return {
      red: this.latestProcessedValue(
        index,
        rawLight.red,
        this.combinedRed,
        this.gammaRed,
        this.quantizedRed,
        this.ditheredRed,
        this.finalRed,
      ),
      green: this.latestProcessedValue(
        index,
        rawLight.green,
        this.combinedGreen,
        this.gammaGreen,
        this.quantizedGreen,
        this.ditheredGreen,
        this.finalGreen,
      ),
      blue: this.latestProcessedValue(
        index,
        rawLight.blue,
        this.combinedBlue,
        this.gammaBlue,
        this.quantizedBlue,
        this.ditheredBlue,
        this.finalBlue,
      ),
    };
  }

  private latestProcessedValue(
    index: number,
    rawValue: number,
    ...processingStages: Float32Array[]
  ): number {
    for (let stageIndex = processingStages.length - 1; stageIndex >= 0; stageIndex--) {
      const value = processingStages[stageIndex][index];
      if (!Number.isNaN(value)) return value;
    }
    return rawValue;
  }

  private buildDemonstrationCave(): void {
    for (let row = 0; row < GRID_ROW_COUNT; row++) {
      for (let column = 0; column < GRID_COLUMN_COUNT; column++) {
        this.solid[cellIndex(column, row)] = row >= OPEN_SKY_ROW_COUNT ? 1 : 0;
      }
    }

    // A broad cave, a narrow skylight shaft, and a side tunnel make it easy to
    // see both sky light and torch light turn corners.
    for (let row = 6; row <= 13; row++) {
      for (let column = 4; column <= 22; column++) {
        const horizontal = (column - 13) / 9.5;
        const vertical = (row - 9.5) / 4.2;
        if (horizontal * horizontal + vertical * vertical < 1) {
          this.solid[cellIndex(column, row)] = 0;
        }
      }
    }
    for (let row = OPEN_SKY_ROW_COUNT; row <= 8; row++) {
      this.solid[cellIndex(13, row)] = 0;
      this.solid[cellIndex(14, row)] = 0;
    }
    for (let column = 0; column <= 7; column++) {
      this.solid[cellIndex(column, 11)] = 0;
    }
    this.solid[cellIndex(18, 9)] = 1;
    this.solid[cellIndex(18, 10)] = 1;
    this.solid[cellIndex(7, 8)] = 1;
  }

  private clearPostProcessingChannels(): void {
    const channels = [
      this.combinedRed,
      this.combinedGreen,
      this.combinedBlue,
      this.gammaRed,
      this.gammaGreen,
      this.gammaBlue,
      this.quantizedRed,
      this.quantizedGreen,
      this.quantizedBlue,
      this.ditheredRed,
      this.ditheredGreen,
      this.ditheredBlue,
      this.finalRed,
      this.finalGreen,
      this.finalBlue,
    ];
    for (const channel of channels) channel.fill(Number.NaN);
  }

  private buildOperations(): Operation[] {
    const operations: Operation[] = [];

    for (let row = 0; row < OPEN_SKY_ROW_COUNT; row++) {
      for (let column = 0; column < GRID_COLUMN_COUNT; column++) {
        const index = cellIndex(column, row);
        if (this.solid[index] === 0) {
          operations.push({ stage: "seed", cellIndex: index, seedKind: "sky" });
        }
      }
    }
    for (let column = 0; column < GRID_COLUMN_COUNT; column++) {
      operations.push({
        stage: "seed",
        cellIndex: cellIndex(column, GRID_ROW_COUNT - 1),
        seedKind: "core",
      });
    }
    operations.push({ stage: "seed", cellIndex: this.torchCellIndex, seedKind: "torch" });

    for (let round = 1; round <= LIGHT_SPREAD_ROUNDS; round++) {
      for (let row = 0; row < GRID_ROW_COUNT; row++) {
        for (let column = 1; column < GRID_COLUMN_COUNT; column++) {
          operations.push({
            stage: "spread",
            destinationCellIndex: cellIndex(column, row),
            neighboringCellIndex: cellIndex(column - 1, row),
            direction: "right",
            round,
          });
        }
        for (let column = GRID_COLUMN_COUNT - 2; column >= 0; column--) {
          operations.push({
            stage: "spread",
            destinationCellIndex: cellIndex(column, row),
            neighboringCellIndex: cellIndex(column + 1, row),
            direction: "left",
            round,
          });
        }
      }
      for (let column = 0; column < GRID_COLUMN_COUNT; column++) {
        for (let row = 1; row < GRID_ROW_COUNT; row++) {
          operations.push({
            stage: "spread",
            destinationCellIndex: cellIndex(column, row),
            neighboringCellIndex: cellIndex(column, row - 1),
            direction: "down",
            round,
          });
        }
        for (let row = GRID_ROW_COUNT - 2; row >= 0; row--) {
          operations.push({
            stage: "spread",
            destinationCellIndex: cellIndex(column, row),
            neighboringCellIndex: cellIndex(column, row + 1),
            direction: "up",
            round,
          });
        }
      }
    }

    const postStages: Array<"combine" | "gamma" | "quantize" | "dither" | "floor"> = [
      "combine",
      "gamma",
      "quantize",
      "dither",
      "floor",
    ];
    for (const stage of postStages) {
      for (let index = 0; index < this.solid.length; index++) {
        operations.push({ stage, cellIndex: index });
      }
    }

    return operations;
  }

  private applyOperation(operation: Operation): StepSnapshot {
    if (operation.stage === "seed") return this.applySeed(operation);
    if (operation.stage === "spread") return this.applySpread(operation);
    return this.applyPostProcessing(operation.stage, operation.cellIndex);
  }

  private applySeed(operation: Extract<Operation, { stage: "seed" }>): StepSnapshot {
    const index = operation.cellIndex;
    const before = copyFourChannels(
      this.localRed,
      this.localGreen,
      this.localBlue,
      this.skyTransmittance,
      index,
    );

    if (operation.seedKind === "sky") {
      this.skyTransmittance[index] = 1;
    } else if (operation.seedKind === "core") {
      this.localRed[index] = CORE_GLOW_STRENGTH;
      this.localGreen[index] = CORE_GLOW_STRENGTH * 0.55;
      this.localBlue[index] = CORE_GLOW_STRENGTH * 0.28;
    } else {
      this.localRed[index] = 1;
      this.localGreen[index] = 0.75;
      this.localBlue[index] = 0.45;
    }

    const after = copyFourChannels(
      this.localRed,
      this.localGreen,
      this.localBlue,
      this.skyTransmittance,
      index,
    );
    return {
      stage: "seed",
      destinationCellIndex: index,
      neighboringCellIndex: null,
      title: `Seed ${operation.seedKind} light`,
      formula: operation.seedKind === "sky" ? "sky access = 1.00" : "local RGB = source color",
      before,
      after,
      changed: true,
    };
  }

  private applySpread(operation: Extract<Operation, { stage: "spread" }>): StepSnapshot {
    const destination = operation.destinationCellIndex;
    const neighbor = operation.neighboringCellIndex;
    const before = copyFourChannels(
      this.localRed,
      this.localGreen,
      this.localBlue,
      this.skyTransmittance,
      destination,
    );
    const destinationIsSolid = this.solid[destination] === 1;
    const skyRetention = destinationIsSolid
      ? LIGHT_RETAINED_AFTER_ONE_TILE.skyThroughSolid
      : LIGHT_RETAINED_AFTER_ONE_TILE.skyThroughAir;
    const localRetention = destinationIsSolid
      ? LIGHT_RETAINED_AFTER_ONE_TILE.localSourceThroughSolid
      : LIGHT_RETAINED_AFTER_ONE_TILE.localSourceThroughAir;

    this.skyTransmittance[destination] = Math.max(
      this.skyTransmittance[destination],
      this.skyTransmittance[neighbor] * skyRetention,
    );
    this.localRed[destination] = Math.max(
      this.localRed[destination],
      this.localRed[neighbor] * localRetention,
    );
    this.localGreen[destination] = Math.max(
      this.localGreen[destination],
      this.localGreen[neighbor] * localRetention,
    );
    this.localBlue[destination] = Math.max(
      this.localBlue[destination],
      this.localBlue[neighbor] * localRetention,
    );

    const after = copyFourChannels(
      this.localRed,
      this.localGreen,
      this.localBlue,
      this.skyTransmittance,
      destination,
    );
    const changed = after.some((value, channel) => value !== before[channel]);
    return {
      stage: "spread",
      destinationCellIndex: destination,
      neighboringCellIndex: neighbor,
      title: `Round ${operation.round} · sweep ${operation.direction}`,
      formula: `new = max(old, neighbor × ${destinationIsSolid ? "solid" : "air"} retention)`,
      before,
      after,
      changed,
    };
  }

  private applyPostProcessing(
    stage: "combine" | "gamma" | "quantize" | "dither" | "floor",
    index: number,
  ): StepSnapshot {
    const beforeLight = this.visibleLightAt(index);
    const before: [number, number, number, number] = [
      beforeLight.red,
      beforeLight.green,
      beforeLight.blue,
      this.skyTransmittance[index],
    ];
    let formula = "";

    if (stage === "combine") {
      const raw = this.rawLightAt(index);
      this.setRgb(this.combinedRed, this.combinedGreen, this.combinedBlue, index, raw);
      formula = "local RGB + sky color × sky access";
    } else if (stage === "gamma") {
      this.transformRgb(
        this.combinedRed,
        this.combinedGreen,
        this.combinedBlue,
        this.gammaRed,
        this.gammaGreen,
        this.gammaBlue,
        index,
        (value) => Math.pow(value, POST.gamma),
      );
      formula = `brightness ^ ${POST.gamma}`;
    } else if (stage === "quantize") {
      this.transformRgb(
        this.gammaRed,
        this.gammaGreen,
        this.gammaBlue,
        this.quantizedRed,
        this.quantizedGreen,
        this.quantizedBlue,
        index,
        (value) => Math.floor(value * POST.brightnessLevels + 0.5) / POST.brightnessLevels,
      );
      formula = `round(brightness × ${POST.brightnessLevels}) ÷ ${POST.brightnessLevels}`;
    } else if (stage === "dither") {
      this.ditheredRed[index] = this.averageDitheredChannel(this.gammaRed[index]);
      this.ditheredGreen[index] = this.averageDitheredChannel(this.gammaGreen[index]);
      this.ditheredBlue[index] = this.averageDitheredChannel(this.gammaBlue[index]);
      formula = "apply the repeating 4 × 4 Bayer thresholds";
    } else {
      this.transformRgb(
        this.ditheredRed,
        this.ditheredGreen,
        this.ditheredBlue,
        this.finalRed,
        this.finalGreen,
        this.finalBlue,
        index,
        (value) => POST.darknessFloor + (1 - POST.darknessFloor) * value,
      );
      formula = `${POST.darknessFloor} + ${1 - POST.darknessFloor} × brightness`;
    }

    const afterLight = this.visibleLightAt(index);
    const after: [number, number, number, number] = [
      afterLight.red,
      afterLight.green,
      afterLight.blue,
      this.skyTransmittance[index],
    ];
    return {
      stage,
      destinationCellIndex: index,
      neighboringCellIndex: null,
      title: STAGES.find((description) => description.id === stage)?.title ?? stage,
      formula,
      before,
      after,
      changed: after.some((value, channel) => value !== before[channel]),
    };
  }

  // The lightmap has one value per tile, but the fragment shader dithers later,
  // independently for each screen pixel. This returns the result for one of
  // the 16 positions in the tiny 4 × 4 pattern repeated across the screen.
  screenPixelLightAt(index: number, bayerMatrixIndex: number): Rgb {
    if (Number.isNaN(this.ditheredRed[index])) {
      return this.visibleLightAt(index);
    }

    const applyDither = (gammaAdjustedLight: number): number => {
      const matrixValue = BAYER_MATRIX[bayerMatrixIndex];
      const threshold = (matrixValue + 0.5) / 16;
      const roundingPoint =
        0.5 + (threshold - 0.5) * POST.ditherStrength;
      const bandedLight =
        Math.floor(
          gammaAdjustedLight * POST.brightnessLevels + roundingPoint,
        ) / POST.brightnessLevels;

      if (Number.isNaN(this.finalRed[index])) return bandedLight;
      return POST.darknessFloor +
        (1 - POST.darknessFloor) * bandedLight;
    };

    return {
      red: applyDither(this.gammaRed[index]),
      green: applyDither(this.gammaGreen[index]),
      blue: applyDither(this.gammaBlue[index]),
    };
  }

  private averageDitheredChannel(gammaAdjustedLight: number): number {
    let total = 0;
    for (let matrixIndex = 0; matrixIndex < BAYER_MATRIX.length; matrixIndex++) {
      const threshold = (BAYER_MATRIX[matrixIndex] + 0.5) / 16;
      const roundingPoint =
        0.5 + (threshold - 0.5) * POST.ditherStrength;
      total +=
        Math.floor(
          gammaAdjustedLight * POST.brightnessLevels + roundingPoint,
        ) / POST.brightnessLevels;
    }
    return total / BAYER_MATRIX.length;
  }

  private setRgb(
    redChannel: Float32Array,
    greenChannel: Float32Array,
    blueChannel: Float32Array,
    index: number,
    value: Rgb,
  ): void {
    redChannel[index] = value.red;
    greenChannel[index] = value.green;
    blueChannel[index] = value.blue;
  }

  private transformRgb(
    sourceRed: Float32Array,
    sourceGreen: Float32Array,
    sourceBlue: Float32Array,
    destinationRed: Float32Array,
    destinationGreen: Float32Array,
    destinationBlue: Float32Array,
    index: number,
    transform: (value: number) => number,
  ): void {
    destinationRed[index] = transform(sourceRed[index]);
    destinationGreen[index] = transform(sourceGreen[index]);
    destinationBlue[index] = transform(sourceBlue[index]);
  }

  private nearestAirCell(startingIndex: number): number {
    for (let distance = 1; distance < this.solid.length; distance++) {
      const candidate = (startingIndex + distance) % this.solid.length;
      if (this.solid[candidate] === 0) return candidate;
    }
    throw new Error("The visualizer needs at least one air cell for its torch");
  }
}

export function describeCellValues(model: LightingVisualizerModel, index: number): string[] {
  const raw = model.rawLightAt(index);
  const visible = model.visibleLightAt(index);
  return [
    `sky access  ${formatNumber(model.skyTransmittance[index])}`,
    `local RGB   ${formatNumber(model.localRed[index])}  ${formatNumber(model.localGreen[index])}  ${formatNumber(model.localBlue[index])}`,
    `combined    ${formatNumber(raw.red)}  ${formatNumber(raw.green)}  ${formatNumber(raw.blue)}`,
    `visible     ${formatNumber(visible.red)}  ${formatNumber(visible.green)}  ${formatNumber(visible.blue)}`,
  ];
}
