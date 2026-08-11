import {
  BAYER_MATRIX,
  GRID_COLUMN_COUNT,
  GRID_ROW_COUNT,
  LightingVisualizerModel,
  STAGES,
  cellCoordinates,
  describeCellValues,
  type Rgb,
  type StageId,
} from "./model";

type ViewMode = "world" | "sky" | "local" | "light";
type EditTool = "carve" | "rock" | "torch";

const PLAYBACK_SPEEDS = [8, 32, 128, 512, 2_048, 8_192] as const;
const VIEW_EXPLANATIONS: Record<ViewMode, string> = {
  world: "Terrain color multiplied by the newest light value available at each cell.",
  sky: "The alpha channel alone: white means the sky reaches this cell freely; black means it does not.",
  local: "Only RGB emitted by the torch and glowing core. Sky light is deliberately absent.",
  light: "The combined light itself, without terrain color, so brightness bands are easier to see.",
};

function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required visualizer element: ${selector}`);
  return element;
}

const canvas = requiredElement<HTMLCanvasElement>("#visualizer");
const contextMaybe = canvas.getContext("2d");
if (!contextMaybe) throw new Error("Lighting visualizer requires a 2D canvas context");
const context = contextMaybe;

const model = new LightingVisualizerModel();
let viewMode: ViewMode = "world";
let editTool: EditTool = "carve";
let isPlaying = true;
let hoveredCellIndex: number | null = null;
let operationsWaitingToRun = 0;
let lastFrameTime = performance.now();
let playbackSpeedIndex = 2;

interface GridMetrics {
  cellSize: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

let currentGridMetrics: GridMetrics = {
  cellSize: 1,
  left: 0,
  top: 0,
  width: GRID_COLUMN_COUNT,
  height: GRID_ROW_COUNT,
};

const ditherPatternCache = new Map<string, CanvasPattern>();

const playButton = requiredElement<HTMLButtonElement>("#play-button");
const speedInput = requiredElement<HTMLInputElement>("#speed-input");
const speedValue = requiredElement<HTMLElement>("#speed-value");
const operationTitle = requiredElement<HTMLElement>("#operation-title");
const operationExplanation = requiredElement<HTMLElement>("#operation-explanation");
const operationFormula = requiredElement<HTMLElement>("#operation-formula");
const cellAddress = requiredElement<HTMLElement>("#cell-address");
const cellValues = requiredElement<HTMLElement>("#cell-values");
const viewLabel = requiredElement<HTMLElement>("#view-label");
const viewExplanation = requiredElement<HTMLElement>("#view-explanation");
const progressFill = requiredElement<HTMLElement>("#progress-fill");
const operationCount = requiredElement<HTMLElement>("#operation-count");
const changeCount = requiredElement<HTMLElement>("#change-count");
const stageCount = requiredElement<HTMLElement>("#stage-count");
const sunInput = requiredElement<HTMLInputElement>("#sun-input");
const sunValue = requiredElement<HTMLOutputElement>("#sun-value");

const channelBars = {
  red: requiredElement<HTMLElement>("#red-bar"),
  green: requiredElement<HTMLElement>("#green-bar"),
  blue: requiredElement<HTMLElement>("#blue-bar"),
  alpha: requiredElement<HTMLElement>("#alpha-bar"),
};
const channelValues = {
  red: requiredElement<HTMLOutputElement>("#red-value"),
  green: requiredElement<HTMLOutputElement>("#green-value"),
  blue: requiredElement<HTMLOutputElement>("#blue-value"),
  alpha: requiredElement<HTMLOutputElement>("#alpha-value"),
};

function buildPipeline(): void {
  const pipeline = requiredElement<HTMLElement>("#pipeline");
  for (const stage of STAGES.filter((description) => description.id !== "complete")) {
    const stageElement = document.createElement("div");
    stageElement.className = "pipeline-stage";
    stageElement.dataset.stage = stage.id;
    stageElement.innerHTML = `<small>${stage.shortLabel}</small><strong>${stage.title}</strong>`;
    pipeline.append(stageElement);
  }
}

function buildBayerGrid(): void {
  const bayerGrid = requiredElement<HTMLElement>("#bayer-grid");
  BAYER_MATRIX.forEach((matrixValue, matrixIndex) => {
    const threshold = (matrixValue + 0.5) / 16;
    const cell = document.createElement("div");
    cell.className = "bayer-cell";
    cell.dataset.matrixIndex = String(matrixIndex);
    cell.style.background = `rgb(${Math.round(50 + threshold * 185)}, ${Math.round(56 + threshold * 174)}, ${Math.round(52 + threshold * 148)})`;
    cell.textContent = threshold.toFixed(2);
    bayerGrid.append(cell);
  });
}

function resetAndPlay(): void {
  model.restart();
  ditherPatternCache.clear();
  operationsWaitingToRun = 0;
  isPlaying = true;
  updatePlayButton();
}

function updatePlayButton(): void {
  if (model.stage === "complete") {
    playButton.textContent = "Replay";
    return;
  }
  playButton.textContent = isPlaying ? "Pause" : "Play";
}

requiredElement<HTMLButtonElement>("#restart-button").onclick = resetAndPlay;
playButton.onclick = () => {
  if (model.stage === "complete") {
    resetAndPlay();
    return;
  }
  isPlaying = !isPlaying;
  updatePlayButton();
};
requiredElement<HTMLButtonElement>("#step-button").onclick = () => {
  isPlaying = false;
  model.applyNextOperation();
  updatePlayButton();
};
requiredElement<HTMLButtonElement>("#skip-button").onclick = () => {
  model.finishCurrentStage();
  updatePlayButton();
};

speedInput.value = String(playbackSpeedIndex);
speedInput.oninput = () => {
  playbackSpeedIndex = Number(speedInput.value);
  updateSpeedLabel();
};

function updateSpeedLabel(): void {
  speedValue.textContent = `${PLAYBACK_SPEEDS[playbackSpeedIndex].toLocaleString()} cells/s`;
}

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
  button.onclick = () => {
    viewMode = button.dataset.view as ViewMode;
    for (const sibling of document.querySelectorAll("[data-view]")) {
      sibling.classList.toggle("selected", sibling === button);
    }
  };
}

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-tool]")) {
  button.onclick = () => {
    editTool = button.dataset.tool as EditTool;
    for (const sibling of document.querySelectorAll("[data-tool]")) {
      sibling.classList.toggle("selected", sibling === button);
    }
  };
}

sunInput.oninput = () => {
  model.sunElevation = Number(sunInput.value);
  sunValue.value = `${model.sunElevation >= 0 ? "+" : ""}${model.sunElevation.toFixed(2)}`;
  resetAndPlay();
};

function resizeCanvasToDisplaySize(): void {
  const displayRectangle = canvas.getBoundingClientRect();
  const devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const requiredWidth = Math.round(displayRectangle.width * devicePixelRatio);
  const requiredHeight = Math.round(displayRectangle.height * devicePixelRatio);
  if (canvas.width === requiredWidth && canvas.height === requiredHeight) return;
  canvas.width = requiredWidth;
  canvas.height = requiredHeight;
}

function calculateGridMetrics(): GridMetrics {
  const displayRectangle = canvas.getBoundingClientRect();
  const horizontalLabelSpace = 28;
  const verticalLabelSpace = 20;
  const availableWidth = displayRectangle.width - horizontalLabelSpace - 12;
  const availableHeight = displayRectangle.height - verticalLabelSpace - 12;
  const cellSize = Math.max(
    5,
    Math.floor(
      Math.min(
        availableWidth / GRID_COLUMN_COUNT,
        availableHeight / GRID_ROW_COUNT,
      ),
    ),
  );
  const width = cellSize * GRID_COLUMN_COUNT;
  const height = cellSize * GRID_ROW_COUNT;
  return {
    cellSize,
    width,
    height,
    left: horizontalLabelSpace + Math.floor((availableWidth - width) / 2),
    top: verticalLabelSpace + Math.floor((availableHeight - height) / 2),
  };
}

function clampColorChannel(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 255);
}

function colorCss(color: Rgb): string {
  return `rgb(${clampColorChannel(color.red)}, ${clampColorChannel(color.green)}, ${clampColorChannel(color.blue)})`;
}

function terrainColor(index: number): Rgb {
  const { column, row } = cellCoordinates(index);
  const variation = ((column * 17 + row * 31) % 7) / 100;
  if (model.solid[index] === 1) {
    return { red: 0.39 + variation, green: 0.33 + variation * 0.5, blue: 0.27 };
  }
  return { red: 0.075, green: 0.11, blue: 0.14 + variation * 0.3 };
}

function multiplyColor(left: Rgb, right: Rgb): Rgb {
  return {
    red: left.red * right.red,
    green: left.green * right.green,
    blue: left.blue * right.blue,
  };
}

function cellColor(index: number, light: Rgb): Rgb {
  if (viewMode === "sky") {
    const sky = model.skyTransmittance[index];
    return { red: sky * 0.72, green: sky * 0.86, blue: sky };
  }
  if (viewMode === "local") {
    return {
      red: model.localRed[index],
      green: model.localGreen[index],
      blue: model.localBlue[index],
    };
  }
  if (viewMode === "light") return light;

  const terrain = terrainColor(index);
  if (model.solid[index] === 1) return multiplyColor(terrain, light);

  // The production warp treats the sky as self-luminous. This little lift lets
  // air remain legible while its light values spread through the grid.
  return {
    red: terrain.red + light.red * 0.16,
    green: terrain.green + light.green * 0.16,
    blue: terrain.blue + light.blue * 0.16,
  };
}

function ditherPatternForCell(index: number): CanvasPattern {
  const darknessFloorHasReachedThisCell = !Number.isNaN(model.finalRed[index]);
  const cacheKey = `${viewMode}:${index}:${darknessFloorHasReachedThisCell}`;
  const cachedPattern = ditherPatternCache.get(cacheKey);
  if (cachedPattern) return cachedPattern;

  const patternCanvas = document.createElement("canvas");
  patternCanvas.width = 4;
  patternCanvas.height = 4;
  const patternContext = patternCanvas.getContext("2d");
  if (!patternContext) throw new Error("Lighting visualizer could not draw its dither pattern");

  for (let matrixIndex = 0; matrixIndex < BAYER_MATRIX.length; matrixIndex++) {
    const light = model.screenPixelLightAt(index, matrixIndex);
    patternContext.fillStyle = colorCss(cellColor(index, light));
    patternContext.fillRect(matrixIndex % 4, Math.floor(matrixIndex / 4), 1, 1);
  }

  const pattern = context.createPattern(patternCanvas, "repeat");
  if (!pattern) throw new Error("Lighting visualizer could not create its dither pattern");
  ditherPatternCache.set(cacheKey, pattern);
  return pattern;
}

function drawCell(index: number, left: number, top: number, size: number): void {
  const ditherHasReachedThisCell = !Number.isNaN(model.ditheredRed[index]);
  const shouldDrawDitherPixels =
    ditherHasReachedThisCell && (viewMode === "world" || viewMode === "light");

  if (!shouldDrawDitherPixels) {
    context.fillStyle = colorCss(cellColor(index, model.visibleLightAt(index)));
    context.fillRect(left, top, size, size);
    return;
  }

  context.fillStyle = ditherPatternForCell(index);
  context.fillRect(left, top, size, size);
}

function drawGrid(): void {
  resizeCanvasToDisplaySize();
  const displayRectangle = canvas.getBoundingClientRect();
  const devicePixelRatio = canvas.width / Math.max(1, displayRectangle.width);
  context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  context.clearRect(0, 0, displayRectangle.width, displayRectangle.height);
  currentGridMetrics = calculateGridMetrics();
  const { cellSize, left, top, width, height } = currentGridMetrics;

  context.fillStyle = "#060a08";
  context.fillRect(left - 1, top - 1, width + 2, height + 2);

  for (let index = 0; index < model.solid.length; index++) {
    const { column, row } = cellCoordinates(index);
    drawCell(index, left + column * cellSize, top + row * cellSize, cellSize);
  }

  context.strokeStyle = "rgba(216, 231, 221, 0.095)";
  context.lineWidth = 1;
  context.beginPath();
  for (let column = 0; column <= GRID_COLUMN_COUNT; column++) {
    const x = Math.round(left + column * cellSize) + 0.5;
    context.moveTo(x, top);
    context.lineTo(x, top + height);
  }
  for (let row = 0; row <= GRID_ROW_COUNT; row++) {
    const y = Math.round(top + row * cellSize) + 0.5;
    context.moveTo(left, y);
    context.lineTo(left + width, y);
  }
  context.stroke();

  drawCoordinates();
  drawTorch();
  drawOperationHighlights();
  drawHoveredCell();
}

function drawCoordinates(): void {
  const { cellSize, left, top, width, height } = currentGridMetrics;
  context.fillStyle = "rgba(174, 190, 180, 0.58)";
  context.font = '9px "Cascadia Code", monospace';
  context.textAlign = "center";
  context.textBaseline = "bottom";
  for (let column = 0; column < GRID_COLUMN_COUNT; column += 5) {
    context.fillText(String(column), left + (column + 0.5) * cellSize, top - 5);
  }
  context.textAlign = "right";
  context.textBaseline = "middle";
  for (let row = 0; row < GRID_ROW_COUNT; row += 3) {
    context.fillText(String(row), left - 7, top + (row + 0.5) * cellSize);
  }
  context.strokeStyle = "rgba(255, 184, 74, 0.35)";
  context.strokeRect(left - 0.5, top - 0.5, width + 1, height + 1);
}

function cellRectangle(index: number): { left: number; top: number; size: number } {
  const { column, row } = cellCoordinates(index);
  return {
    left: currentGridMetrics.left + column * currentGridMetrics.cellSize,
    top: currentGridMetrics.top + row * currentGridMetrics.cellSize,
    size: currentGridMetrics.cellSize,
  };
}

function drawTorch(): void {
  const rectangle = cellRectangle(model.torchCellIndex);
  const centerX = rectangle.left + rectangle.size / 2;
  const centerY = rectangle.top + rectangle.size / 2;
  const radius = Math.max(3, rectangle.size * 0.18);
  context.save();
  context.translate(centerX, centerY);
  context.rotate(Math.PI / 4);
  context.shadowColor = "#ffad3d";
  context.shadowBlur = rectangle.size * 0.45;
  context.fillStyle = "#fff0b8";
  context.fillRect(-radius, -radius, radius * 2, radius * 2);
  context.restore();
}

function drawOperationHighlights(): void {
  const step = model.lastStep;
  if (!step || step.destinationCellIndex === null) return;

  if (step.neighboringCellIndex !== null) {
    const neighbor = cellRectangle(step.neighboringCellIndex);
    const destination = cellRectangle(step.destinationCellIndex);
    const fromX = neighbor.left + neighbor.size / 2;
    const fromY = neighbor.top + neighbor.size / 2;
    const toX = destination.left + destination.size / 2;
    const toY = destination.top + destination.size / 2;

    context.strokeStyle = "rgba(121, 225, 208, 0.82)";
    context.lineWidth = 2;
    context.strokeRect(neighbor.left + 2, neighbor.top + 2, neighbor.size - 4, neighbor.size - 4);
    context.beginPath();
    context.moveTo(fromX, fromY);
    context.lineTo(toX, toY);
    context.stroke();
  }

  const destination = cellRectangle(step.destinationCellIndex);
  context.strokeStyle = step.changed ? "#ffb84a" : "rgba(255, 184, 74, 0.38)";
  context.lineWidth = step.changed ? 3 : 1;
  context.strokeRect(
    destination.left + 1.5,
    destination.top + 1.5,
    destination.size - 3,
    destination.size - 3,
  );
}

function drawHoveredCell(): void {
  if (hoveredCellIndex === null) return;
  const rectangle = cellRectangle(hoveredCellIndex);
  context.strokeStyle = "rgba(243, 231, 196, 0.85)";
  context.lineWidth = 1;
  context.setLineDash([3, 3]);
  context.strokeRect(rectangle.left + 3, rectangle.top + 3, rectangle.size - 6, rectangle.size - 6);
  context.setLineDash([]);
}

function cellAtPointer(event: PointerEvent): number | null {
  const rectangle = canvas.getBoundingClientRect();
  const pointerX = event.clientX - rectangle.left;
  const pointerY = event.clientY - rectangle.top;
  const column = Math.floor((pointerX - currentGridMetrics.left) / currentGridMetrics.cellSize);
  const row = Math.floor((pointerY - currentGridMetrics.top) / currentGridMetrics.cellSize);
  if (column < 0 || column >= GRID_COLUMN_COUNT || row < 0 || row >= GRID_ROW_COUNT) {
    return null;
  }
  return row * GRID_COLUMN_COUNT + column;
}

canvas.addEventListener("pointermove", (event) => {
  hoveredCellIndex = cellAtPointer(event);
});
canvas.addEventListener("pointerleave", () => {
  hoveredCellIndex = null;
});
canvas.addEventListener("click", (event) => {
  const index = cellAtPointer(event);
  if (index === null) return;
  if (editTool === "carve") model.setSolid(index, false);
  else if (editTool === "rock") model.setSolid(index, true);
  else model.moveTorch(index);
  ditherPatternCache.clear();
  isPlaying = true;
  operationsWaitingToRun = 0;
  updatePlayButton();
});

function stageNumber(stage: StageId): number {
  const index = STAGES.findIndex((description) => description.id === stage);
  return Math.min(7, index + 1);
}

function updatePipeline(): void {
  const activeStageNumber = stageNumber(model.stage);
  for (const element of document.querySelectorAll<HTMLElement>(".pipeline-stage")) {
    const elementStage = element.dataset.stage as StageId;
    const elementStageNumber = stageNumber(elementStage);
    element.classList.toggle("active", elementStage === model.stage);
    element.classList.toggle("complete", elementStageNumber < activeStageNumber);
    element.style.setProperty("--stage-progress", String(model.stageProgress(elementStage)));
  }
}

function updateChannelReadout(index: number): void {
  const light = model.visibleLightAt(index);
  const channels = {
    red: light.red,
    green: light.green,
    blue: light.blue,
    alpha: model.skyTransmittance[index],
  };
  for (const channel of Object.keys(channels) as Array<keyof typeof channels>) {
    const value = channels[channel];
    channelBars[channel].style.transform = `scaleX(${Math.min(1, Math.max(0, value))})`;
    channelValues[channel].value = value.toFixed(2);
  }
}

function updateBayerGrid(inspectedIndex: number): void {
  const shouldHighlight = model.stage === "dither" || !Number.isNaN(model.ditheredRed[inspectedIndex]);
  const activeMatrixIndex = shouldHighlight
    ? Math.floor(performance.now() / 180) % BAYER_MATRIX.length
    : -1;
  for (const cell of document.querySelectorAll<HTMLElement>(".bayer-cell")) {
    cell.classList.toggle("active", Number(cell.dataset.matrixIndex) === activeMatrixIndex);
  }
}

function updateNotebook(): void {
  const stage = STAGES.find((description) => description.id === model.stage) ?? STAGES[STAGES.length - 1];
  const inspectedIndex =
    hoveredCellIndex ?? model.lastStep?.destinationCellIndex ?? model.torchCellIndex;
  const { column, row } = cellCoordinates(inspectedIndex);

  operationTitle.textContent = model.lastStep?.title ?? stage.title;
  operationExplanation.textContent = stage.explanation;
  operationFormula.textContent = model.lastStep?.formula ?? "Waiting for the first operation";
  cellAddress.textContent = `CELL [${column}, ${row}] · ${model.solid[inspectedIndex] ? "SOLID ROCK" : "AIR"}`;
  cellValues.textContent = describeCellValues(model, inspectedIndex).join("\n");
  updateChannelReadout(inspectedIndex);
  updateBayerGrid(inspectedIndex);

  viewLabel.textContent = {
    world: "WORLD RESULT",
    sky: "SKY TRANSMITTANCE · A",
    local: "LOCAL SOURCES · RGB",
    light: "PROCESSED LIGHT",
  }[viewMode];
  viewExplanation.textContent = VIEW_EXPLANATIONS[viewMode];
  progressFill.style.transform = `scaleX(${model.progress})`;
  operationCount.textContent = `${model.operationsCompleted.toLocaleString()} / ${model.totalOperationCount.toLocaleString()}`;
  changeCount.textContent = model.changedOperationCount.toLocaleString();
  stageCount.textContent = `${String(stageNumber(model.stage)).padStart(2, "0")} / 07`;
  updatePipeline();
  updatePlayButton();
}

function advanceSimulation(elapsedMilliseconds: number): void {
  if (!isPlaying || model.stage === "complete") return;
  const operationsPerSecond = PLAYBACK_SPEEDS[playbackSpeedIndex];
  operationsWaitingToRun += elapsedMilliseconds / 1_000 * operationsPerSecond;
  const operationsToRun = Math.min(10_000, Math.floor(operationsWaitingToRun));
  if (operationsToRun === 0) return;
  operationsWaitingToRun -= operationsToRun;

  for (let operation = 0; operation < operationsToRun; operation++) {
    if (!model.applyNextOperation()) {
      isPlaying = false;
      break;
    }
  }
  if (model.progress >= 1) isPlaying = false;
}

function frame(now: number): void {
  const elapsedMilliseconds = Math.min(100, now - lastFrameTime);
  lastFrameTime = now;
  advanceSimulation(elapsedMilliseconds);
  drawGrid();
  updateNotebook();
  requestAnimationFrame(frame);
}

buildPipeline();
buildBayerGrid();
updateSpeedLabel();
viewExplanation.textContent = VIEW_EXPLANATIONS[viewMode];
requestAnimationFrame(frame);
