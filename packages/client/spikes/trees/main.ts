import { type GrowthMedium } from "./growth";
import { GridRenderer, type GridPosition } from "./renderer";
import { loadSpriteLibrary } from "./sprites";
import { Tree, type TreeBlock, type TreeGrowthConfig } from "./tree";
import { TreeOccupancy } from "./treeOccupancy";
import { createTestWorld, tileAt, TILE, type Tile } from "./world";

const canvas = requiredElement("world", HTMLCanvasElement);
const coordinates = requiredElement("coordinates", HTMLElement);
const zoom = requiredElement("zoom", HTMLElement);
const message = requiredElement("message", HTMLElement);
const reset = requiredElement("reset", HTMLButtonElement);
const plantButton = requiredElement("plant", HTMLButtonElement);
const nextTurn = requiredElement("next-turn", HTMLButtonElement);
const oneStep = requiredElement("one-step", HTMLButtonElement);
const autoStep = requiredElement("auto-step", HTMLButtonElement);
const startingEnergy = requiredElement("starting-energy", HTMLInputElement);
const maxLeafGrowthStage = requiredElement("max-leaf-stage", HTMLInputElement);
const maxWoodGrowthStage = requiredElement("max-wood-stage", HTMLInputElement);
const maxBranchGrowthStage = requiredElement("max-branch-stage", HTMLInputElement);
const maxBranchDepth = requiredElement("max-branch-depth", HTMLInputElement);
const minimumBranchSeparation = requiredElement("branch-separation", HTMLInputElement);
const minimumCanopyHeight = requiredElement("minimum-canopy-height", HTMLInputElement);
const woodStrength = requiredElement("wood-strength", HTMLInputElement);
const branchStrength = requiredElement("branch-strength", HTMLInputElement);
const weightlessBranches = requiredElement("weightless-branches", HTMLInputElement);
const leafSupportStageDifference = requiredElement("leaf-stage-gap", HTMLInputElement);
const maxRootGrowthStage = requiredElement("max-root-stage", HTMLInputElement);
const maxRootDepth = requiredElement("max-root-depth", HTMLInputElement);
const minimumRootBranchDepth = requiredElement("minimum-root-branch-depth", HTMLInputElement);
const rootStrength = requiredElement("root-strength", HTMLInputElement);
const rootEnergyPerThickness = requiredElement("root-rate", HTMLInputElement);
const strategicBias = requiredElement("strategic-bias", HTMLInputElement);
const tickReadout = requiredElement("tick", HTMLElement);
const treeReadout = requiredElement("tree-count", HTMLElement);
const debugOverlay = requiredElement("debug-overlay", HTMLInputElement);
const classicTrees = requiredElement("classic-trees", HTMLInputElement);

const world = createTestWorld();
const trees: Tree[] = [];
const treeOccupancy = new TreeOccupancy();
const renderer = new GridRenderer(canvas, world, trees, await loadSpriteLibrary());

let hovered: GridPosition | null = null;
let planting = false;
let tick = 0;
let autoStepTimer: number | null = null;
let drag: {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
} | null = null;

const tileNames: Record<Tile, string> = {
  [TILE.AIR]: "air",
  [TILE.GRASS]: "grass",
  [TILE.SOIL]: "soil",
  [TILE.STONE]: "stone",
};

function canvasPoint(event: PointerEvent | WheelEvent): { x: number; y: number } {
  const bounds = canvas.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function treeBlockAt(x: number, y: number): { tree: Tree; block: TreeBlock } | null {
  const tree = treeOccupancy.treeAt(x, y);
  if (!tree) return null;
  const block = tree.blockAt(x, y);
  if (!block) throw new Error(`tree occupancy is stale at (${x}, ${y})`);
  return { tree, block };
}

function canOccupy(x: number, y: number): boolean {
  return x >= 0 && x < world.width && y >= 0 && y < world.height &&
    tileAt(world, x, y) === TILE.AIR && !treeBlockAt(x, y);
}

// Roots treat the grass-topped surface row as the dirt it is; everything
// else grows through open air.
function canTreeOccupy(tree: Tree, x: number, y: number, medium: GrowthMedium): boolean {
  if (x < 0 || x >= world.width || y < 0 || y >= world.height) return false;
  const tile = tileAt(world, x, y);
  const tileFits = medium === "soil"
    ? tile === TILE.SOIL || tile === TILE.GRASS
    : tile === TILE.AIR;
  if (!tileFits) return false;
  return !treeOccupancy.occupiedByOther(tree, x, y);
}

function inspect(screenX: number, screenY: number): void {
  hovered = renderer.tileAtScreen(screenX, screenY);
  if (!hovered) {
    coordinates.textContent = "outside world";
  } else {
    const owned = treeBlockAt(hovered.x, hovered.y);
    if (owned) {
      const blockName = owned.block.kind === "seed"
        ? "seed"
        : owned.block.kind === "wood"
          ? `wood ${owned.block.thickness}`
          : owned.block.kind === "branch"
            ? `branch ${owned.block.thickness} · depth ${owned.block.depth}`
            : owned.block.kind === "root"
              ? `root ${owned.block.thickness} · depth ${owned.block.depth}`
              : `leaf ${owned.block.growthStage}`;
      coordinates.textContent = `${hovered.x}, ${hovered.y} · ${blockName} · ${owned.tree.energy.toFixed(2)} energy · +${owned.tree.energyProductionPerSecond.toFixed(2)}/s (leaf ${owned.tree.leafEnergyPerSecond.toFixed(2)} · root ${owned.tree.rootEnergyPerSecond.toFixed(2)})`;
    } else {
      coordinates.textContent = `${hovered.x}, ${hovered.y} · ${tileNames[tileAt(world, hovered.x, hovered.y)]}`;
    }
  }

  zoom.textContent = `${renderer.camera.tilePx.toFixed(1)} px/tile`;
  renderer.draw(hovered);
}

function plantAt(position: GridPosition): void {
  let { x, y } = position;
  if (tileAt(world, x, y) !== TILE.AIR) y--;

  if (!canOccupy(x, y)) {
    setMessage("That cell is occupied.", true);
    return;
  }
  if (y + 1 >= world.height || tileAt(world, x, y + 1) === TILE.AIR) {
    setMessage("Plant seeds in empty cells directly above the ground.", true);
    return;
  }

  const energy = startingEnergy.valueAsNumber;
  if (!Number.isFinite(energy) || energy < 0) {
    setMessage("Starting energy must be a non-negative number.", true);
    return;
  }

  const growth: TreeGrowthConfig = {
    maxLeafGrowthStage: maxLeafGrowthStage.valueAsNumber,
    maxWoodGrowthStage: maxWoodGrowthStage.valueAsNumber,
    maxBranchGrowthStage: maxBranchGrowthStage.valueAsNumber,
    maxBranchDepth: maxBranchDepth.valueAsNumber,
    minimumBranchSeparation: minimumBranchSeparation.valueAsNumber,
    minimumCanopyHeight: minimumCanopyHeight.valueAsNumber,
    woodStrength: woodStrength.valueAsNumber,
    branchStrength: branchStrength.valueAsNumber,
    weightlessBranches: weightlessBranches.valueAsNumber,
    leafSupportStageDifference: leafSupportStageDifference.valueAsNumber,
    maxRootGrowthStage: maxRootGrowthStage.valueAsNumber,
    maxRootDepth: maxRootDepth.valueAsNumber,
    minimumRootBranchDepth: minimumRootBranchDepth.valueAsNumber,
    rootStrength: rootStrength.valueAsNumber,
    rootEnergyPerThickness: rootEnergyPerThickness.valueAsNumber,
    strategicBias: strategicBias.valueAsNumber / 100, // the form asks in percent
    crownBalance: 0,
  };
  if (
    !isPositiveInteger(growth.maxLeafGrowthStage) ||
    !isPositiveInteger(growth.maxWoodGrowthStage) ||
    !isPositiveInteger(growth.maxBranchGrowthStage) ||
    !isNonNegativeInteger(growth.maxBranchDepth) ||
    !isNonNegativeInteger(growth.minimumBranchSeparation) ||
    !isNonNegativeInteger(growth.minimumCanopyHeight) ||
    !isPositive(growth.woodStrength) ||
    !isPositive(growth.branchStrength) ||
    growth.branchStrength >= growth.woodStrength ||
    !isNonNegativeInteger(growth.weightlessBranches) ||
    !isNonNegativeInteger(growth.leafSupportStageDifference) ||
    !isPositiveInteger(growth.maxRootGrowthStage) ||
    !isPositiveInteger(growth.maxRootDepth) ||
    !isNonNegativeInteger(growth.minimumRootBranchDepth) ||
    !isPositive(growth.rootStrength) ||
    !isPositive(growth.rootEnergyPerThickness) ||
    !isFraction(growth.strategicBias)
  ) {
    setMessage("Growth maxima and strengths must be positive, with branch strength below trunk strength; canopy height, root-branch depth, branch depth, spacing, weightless threshold, and leaf gap must be non-negative integers; strategy must be between 0% and 100%.", true);
    return;
  }

  const tree = Tree.plant(x, y, energy, growth);
  treeOccupancy.add(tree);
  trees.push(tree);
  updateStats();
  setMessage(`Planted a seed with ${energy} energy.`);
  renderer.draw(hovered);
}

canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  const point = canvasPoint(event);
  drag = {
    pointerId: event.pointerId,
    startX: point.x,
    startY: point.y,
    lastX: point.x,
    lastY: point.y,
    moved: false,
  };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", (event) => {
  const point = canvasPoint(event);
  if (drag?.pointerId === event.pointerId) {
    if (Math.hypot(point.x - drag.startX, point.y - drag.startY) >= 4) {
      drag.moved = true;
      canvas.classList.add("dragging");
    }
    if (drag.moved) renderer.pan(point.x - drag.lastX, point.y - drag.lastY);
    drag.lastX = point.x;
    drag.lastY = point.y;
  }
  inspect(point.x, point.y);
});

canvas.addEventListener("pointerup", (event) => {
  if (drag?.pointerId !== event.pointerId) return;
  const point = canvasPoint(event);
  const clicked = !drag.moved;
  drag = null;
  canvas.classList.remove("dragging");
  canvas.releasePointerCapture(event.pointerId);

  if (clicked && planting) {
    const position = renderer.tileAtScreen(point.x, point.y);
    if (position) plantAt(position);
  }
  inspect(point.x, point.y);
});

canvas.addEventListener("pointercancel", () => {
  drag = null;
  canvas.classList.remove("dragging");
});

canvas.addEventListener("pointerleave", () => {
  if (drag) return;
  hovered = null;
  coordinates.textContent = "—";
  renderer.draw();
});

canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const point = canvasPoint(event);
  renderer.zoomAt(point.x, point.y, Math.exp(-event.deltaY * 0.0015));
  inspect(point.x, point.y);
}, { passive: false });

plantButton.addEventListener("click", () => setPlanting(!planting));
oneStep.addEventListener("click", () => advanceTicks(1));
nextTurn.addEventListener("click", () => advanceTicks(10));
autoStep.addEventListener("click", () => setAutoStep(autoStepTimer === null));

function advanceTicks(count: number): void {
  let actions = 0;
  for (let i = 0; i < count; i++) {
    for (const tree of trees) {
      const action = tree.takeTurnAction(
        (x, y, medium) => canTreeOccupy(tree, x, y, medium),
        Math.random,
      );
      if (action) {
        treeOccupancy.apply(tree, action.changes);
        actions++;
      }
    }
  }
  const firstTick = tick + 1;
  tick += count;
  updateStats();
  const ticks = count === 1 ? `Tick ${tick}` : `Ticks ${firstTick}–${tick}`;
  setMessage(`${ticks}: ${actions} growth action${actions === 1 ? "" : "s"}.`);
  renderer.draw(hovered);
}

function setAutoStep(running: boolean): void {
  if (running) {
    autoStepTimer = window.setInterval(() => advanceTicks(1), 500);
    autoStep.classList.add("active");
    autoStep.setAttribute("aria-pressed", "true");
    autoStep.textContent = "Stop auto";
    setMessage("Running one tree tick every 0.5 seconds.");
    return;
  }

  if (autoStepTimer === null) throw new Error("auto step is not running");
  window.clearInterval(autoStepTimer);
  autoStepTimer = null;
  autoStep.classList.remove("active");
  autoStep.setAttribute("aria-pressed", "false");
  autoStep.textContent = "Auto: 0.5s";
  setMessage("Automatic tree ticks stopped.");
}

function setPlanting(value: boolean): void {
  planting = value;
  plantButton.classList.toggle("active", value);
  plantButton.setAttribute("aria-pressed", String(value));
  canvas.classList.toggle("planting", value);
  setMessage(value ? "Click the ground, or the empty cell immediately above it, to plant." : "Planting off.");
}

function frameWorld(): void {
  renderer.frameWorld();
  hovered = null;
  coordinates.textContent = "—";
  zoom.textContent = `${renderer.camera.tilePx.toFixed(1)} px/tile`;
}

function updateStats(): void {
  tickReadout.textContent = String(tick);
  treeReadout.textContent = String(trees.length);
}

function setMessage(text: string, error = false): void {
  message.textContent = text;
  message.classList.toggle("error", error);
}

classicTrees.addEventListener("change", () => {
  renderer.classicTrees = classicTrees.checked;
  renderer.draw(hovered);
});

debugOverlay.addEventListener("change", () => {
  renderer.debugOverlay = debugOverlay.checked;
  renderer.draw(hovered);
});

reset.addEventListener("click", frameWorld);
window.addEventListener("keydown", (event) => {
  if (event.key === "Home") frameWorld();
  if (event.key === "Escape") setPlanting(false);
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
frameWorld();
updateStats();

function isPositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function isFraction(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function requiredElement<T extends Element>(id: string, type: { new(): T }): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`missing #${id}`);
  return element;
}
