import type { TreeSpecies } from "@game/shared/trees";
import { composeTree, compositeInk } from "../../../src/content/trees/treeComposite";
import { loadManifest, loadPractice, loadSpecies, savePractice, saveSpecies } from "./api";
import { TREE_FIELDS, type FieldDescriptor } from "./fields";
import { TreeStudioPanels } from "./panels";
import { TreePreview } from "./preview";
import { PreviewTimeline } from "./previewModel";
import { setAtPath, TreeStudioState } from "./state";

const [speciesDocument, practice, manifest] = await Promise.all([loadSpecies(), loadPractice(), loadManifest()]);
const state = new TreeStudioState([...speciesDocument.species], [...practice]);
let timeline = new PreviewTimeline(state.doc.current, state.seed);
let rebuildTimer = 0;
let playbackTimer = 0;
let generation = 0;
const status = required("status-message");
const canvas = required<HTMLCanvasElement>("tree-canvas");
const preview = new TreePreview(canvas, (message) => status.textContent = message);

const panels = new TreeStudioPanels(state, {
  change(field, value) {
    return run(() => state.doc.mutate((species) => {
      setAtPath(species, field.path, parseFieldValue(field, value));
    }));
  },
  add: () => run(() => state.doc.add()),
  remove: () => run(() => {
    if (!confirmDelete()) return;
    state.doc.deleteCurrent();
  }),
  copy: () => copyConfig(),
  paste: () => pasteConfig(),
  forkOrPromote: () => run(() => state.mode === "species" ? state.forkToPractice() : state.promoteToSpecies()),
  revert: (field) => run(() => state.doc.revert(field.path)),
});

for (const mode of ["species", "practice"] as const) {
  required(`mode-${mode}`).addEventListener("click", () => state.activate(mode));
}
required("save").addEventListener("click", () => save());
required("reload").addEventListener("click", () => reload());
required("undo").addEventListener("click", () => state.doc.undo());
required("redo").addEventListener("click", () => state.doc.redo());
required("reroll").addEventListener("click", () => {
  state.setSession({ seed: crypto.getRandomValues(new Uint32Array(1))[0]! });
});
required("fit").addEventListener("click", () => preview.fit());
required("structure").addEventListener("click", () => state.setSession({ structureView: !state.structureView }));
required("pin-baseline").addEventListener("click", () => state.pinBaseline());
required("tab-physiology").addEventListener("click", () => showInspector("physiology"));
required("tab-readout").addEventListener("click", () => showInspector("readout"));
required("import-config").addEventListener("click", () => required<HTMLInputElement>("import-file").click());
required<HTMLInputElement>("import-file").addEventListener("change", (event) => void importConfig(event));
required("export-config").addEventListener("click", exportConfig);
required("play").addEventListener("click", () => togglePlay());
required<HTMLInputElement>("age").addEventListener("input", (event) => state.setSession({ age: Number((event.target as HTMLInputElement).value) }));
required<HTMLInputElement>("seed").addEventListener("change", (event) => run(() => {
  const seed = Number((event.target as HTMLInputElement).value);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("seed must be a uint32");
  state.setSession({ seed });
}));

state.on("document", () => { panels.render(); scheduleRebuild(); });
state.on("selection", () => { panels.render(); scheduleRebuild(); });
state.on("dirty", updateChrome);
state.on("session", () => {
  updateSession();
  if (timeline.seed !== state.seed) scheduleRebuild();
  else renderFrame();
});
window.addEventListener("beforeunload", (event) => {
  if (!state.anyDirty) return;
  event.preventDefault();
});
window.addEventListener("keydown", (event) => shortcuts(event));
window.addEventListener("keyup", (event) => { if (event.key === "Tab") renderFrame(); });

panels.render();
updateChrome();
updateSession();
await rebuild();

function showInspector(view: "physiology" | "readout"): void {
  const physiology = required("physiology-panel");
  const readout = required("readout-panel");
  const physiologyTab = required("tab-physiology");
  const readoutTab = required("tab-readout");
  physiology.hidden = view !== "physiology";
  readout.hidden = view !== "readout";
  physiologyTab.classList.toggle("active", view === "physiology");
  readoutTab.classList.toggle("active", view === "readout");
  physiologyTab.setAttribute("aria-selected", String(view === "physiology"));
  readoutTab.setAttribute("aria-selected", String(view === "readout"));
}

function scheduleRebuild(): void {
  window.clearTimeout(rebuildTimer);
  const requested = ++generation;
  status.textContent = "parameters changed · rebuilding preview…";
  rebuildTimer = window.setTimeout(() => {
    if (requested === generation) void rebuild();
  }, 110);
}

async function rebuild(): Promise<void> {
  const requested = ++generation;
  try {
    const next = new PreviewTimeline(state.doc.current, state.seed);
    next.growTo(state.age);
    if (requested !== generation) return;
    timeline = next;
    status.textContent = "preview ready · isolated flat ground";
    renderFrame();
    renderSamples();
  } catch (error) {
    showError(error);
  }
}

function renderFrame(): void {
  try {
    const frame = timeline.growTo(state.age);
    preview.show(frame, state.doc.current, state.structureView);
    panels.renderMetrics(timeline.metrics(state.age));
    required("age-readout").textContent = `${state.age} attempts · ${(state.age * state.doc.current.attemptIntervalSeconds).toFixed(1)} world sec`;
    required("worldgen-marker").textContent = `worldgen maturity ${manifest.worldgenAttempts}`;
    required("structure").classList.toggle("active", state.structureView);
    required("play").textContent = state.playing ? "pause" : "play";
    if (state.baseline && isTabHeld) renderBaseline();
  } catch (error) { showError(error); }
}

function updateChrome(): void {
  required("save").toggleAttribute("disabled", !state.doc.dirty);
  required("dirty-state").textContent = state.doc.dirty ? "UNSAVED CHANGES" : "DISK ALIGNED";
  document.body.dataset.mode = state.mode;
  for (const mode of ["species", "practice"] as const) required(`mode-${mode}`).classList.toggle("active", state.mode === mode);
  required("active-species").textContent = state.doc.current.name;
}

function updateSession(): void {
  required<HTMLInputElement>("age").value = String(state.age);
  required<HTMLInputElement>("seed").value = String(state.seed);
  updateChrome();
}

async function save(): Promise<void> {
  try {
    if (state.mode === "species") {
      await saveSpecies(state.doc.toDocument());
      status.textContent = "species saved · restart the game server to regenerate the planet";
    } else {
      await savePractice(state.doc.species);
      status.textContent = "practice experiments saved · shared game data untouched";
    }
    state.doc.markSaved();
    panels.render();
  } catch (error) { showError(error); }
}

async function reload(): Promise<void> {
  if (state.doc.dirty && !window.confirm(`Discard unsaved ${state.mode} changes?`)) return;
  location.reload();
}

async function copyConfig(): Promise<void> {
  try {
    await navigator.clipboard.writeText(`${JSON.stringify(state.doc.current, null, 2)}\n`);
    status.textContent = `copied ${state.doc.current.key} configuration`;
  } catch (error) { showError(error); }
}

async function pasteConfig(): Promise<void> {
  try {
    state.doc.replaceCurrent(JSON.parse(await navigator.clipboard.readText()));
  } catch (error) { showError(error); }
}

async function importConfig(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    state.doc.replaceCurrent(JSON.parse(await file.text()));
    status.textContent = `imported ${file.name}`;
  } catch (error) { showError(error); }
}

function exportConfig(): void {
  const json = `${JSON.stringify(state.doc.current, null, 2)}\n`;
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${state.doc.current.key}.json`;
  link.click();
  URL.revokeObjectURL(url);
  status.textContent = `exported ${link.download}`;
}

function togglePlay(): void {
  state.setSession({ playing: !state.playing });
  window.clearInterval(playbackTimer);
  if (!state.playing) return;
  playbackTimer = window.setInterval(() => {
    const next = state.age >= 360 ? 0 : state.age + 1;
    state.setSession({ age: next });
  }, 100);
}

function renderSamples(): void {
  renderStrip("grove", [0, 1, 2, 3, 4, 5].map((offset) => ({ age: state.age, seed: (state.seed + offset * 0x9e3779b9) >>> 0 })));
  const ages = [0, .15, .35, .6, .8, 1].map((part) => Math.round(state.age * part));
  renderStrip("age-ladder", ages.map((age) => ({ age, seed: state.seed })));
}

const sampleCache = new Map<string, { blocks: readonly import("@game/shared/trees").TreeBlock[]; species: TreeSpecies }>();

function renderStrip(id: string, samples: { age: number; seed: number }[]): void {
  const strip = required(id);
  strip.innerHTML = "";
  for (const sample of samples) {
    const button = document.createElement("button");
    const sampleTimeline = new PreviewTimeline(state.doc.current, sample.seed);
    const frame = sampleTimeline.growTo(sample.age);
    const small = document.createElement("canvas");
    const cacheKey = `${id}:${sample.age}:${sample.seed}`;
    sampleCache.set(cacheKey, { blocks: frame.tree.blocks, species: state.doc.current });
    small.dataset.sample = cacheKey;
    button.append(small, Object.assign(document.createElement("span"), { textContent: id === "grove" ? `seed ${sample.seed}` : `age ${sample.age}` }));
    button.addEventListener("click", () => state.setSession({ age: sample.age, seed: sample.seed }));
    strip.append(button);
  }
}

function paintThumbnail(canvas: HTMLCanvasElement, blocks: readonly import("@game/shared/trees").TreeBlock[], species: TreeSpecies): void {
  const composite = composeTree(blocks);
  const colors = compositeInk(composite, species.colors);
  canvas.width = 96; canvas.height = 72;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = false;
  const scale = Math.max(1, Math.floor(Math.min(88 / composite.width, 64 / composite.height)));
  const ox = (canvas.width - composite.width * scale) >> 1;
  const oy = canvas.height - composite.height * scale;
  colors.forEach((color, index) => {
    if (!color) return;
    context.fillStyle = color;
    context.fillRect(ox + index % composite.width * scale, oy + Math.floor(index / composite.width) * scale, scale, scale);
  });
}

function renderBaseline(): void {
  if (!state.baseline) return;
  status.textContent = `A/B · showing pinned ${state.baseline.name}; release Tab for current`;
  const baseline = new PreviewTimeline(state.baseline, state.seed);
  preview.show(baseline.growTo(state.age), state.baseline, state.structureView);
}

let isTabHeld = false;
function shortcuts(event: KeyboardEvent): void {
  if (event.key === "Tab" && state.baseline) { event.preventDefault(); isTabHeld = true; renderFrame(); return; }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void save(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? state.doc.redo() : state.doc.undo(); }
  if (event.key === " ") { event.preventDefault(); togglePlay(); }
  if (event.key === "ArrowRight") state.setSession({ age: Math.min(360, state.age + (event.shiftKey ? 10 : 1)) });
  if (event.key === "ArrowLeft") state.setSession({ age: Math.max(0, state.age - (event.shiftKey ? 10 : 1)) });
}
window.addEventListener("keyup", (event) => { if (event.key === "Tab") { isTabHeld = false; renderFrame(); } });
window.addEventListener("load", () => {
  for (const sample of document.querySelectorAll<HTMLCanvasElement>("canvas[data-sample]")) {
    const cached = sampleCache.get(sample.dataset.sample!);
    if (cached) paintThumbnail(sample, cached.blocks, cached.species);
  }
});

function parseFieldValue(field: FieldDescriptor, value: string): string | number {
  if (field.kind === "text" || field.kind === "color") return value;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${field.label} must be a finite number`);
  return number;
}

function run(action: () => void): boolean {
  try { action(); return true; } catch (error) { showError(error); return false; }
}

function showError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  status.textContent = `ERROR · ${message}`;
  required("error-banner").textContent = message;
  required("error-banner").classList.add("visible");
  window.setTimeout(() => required("error-banner").classList.remove("visible"), 6000);
}

function confirmDelete(): boolean {
  if (state.mode === "practice") return window.confirm(`Delete ${state.doc.current.name}?`);
  return window.confirm(`Delete stable species ID ${state.doc.current.id}? Saved worlds may refer to it. This cannot be undone after save.`);
}

function required<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element as T;
}

void TREE_FIELDS;
