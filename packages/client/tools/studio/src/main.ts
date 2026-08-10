import {
  decodePngBlob,
  loadAtlas,
  loadManifest,
  loadPalettes,
  loadPractice,
  saveAtlas,
  savePractice,
  spritePngBlob,
} from "./api";
import { Editor, isTyping } from "./editor";
import {
  initColorPanel,
  initPalettePanel,
  initPracticePanel,
  initPreview,
  initSidebar,
  initSpriteOps,
  initSwatchShelf,
  initToolbar,
} from "./panels";
import { Studio, type Mode } from "./state";

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;

const { tilePx, sprites } = await loadAtlas();
const [diskPalettes, manifest] = await Promise.all([loadPalettes(), loadManifest()]);
const studio = new Studio("atlas", tilePx, sprites, manifest);
const startInPractice = location.hash === "#practice";

// ---- dialog (shared by new / rename / duplicate) ----
const dialog = $<HTMLDialogElement>("#sprite-dialog");
const form = $<HTMLFormElement>("#sprite-form");
function showDialog(title: string, name: string, size: boolean): Promise<{ name: string; w: number; h: number } | null> {
  $("#sprite-dialog-title").textContent = title;
  $("#sprite-dialog-ok").textContent = title.startsWith("new") ? "create" : "ok";
  const nameInput = form.elements.namedItem("name") as HTMLInputElement;
  nameInput.value = name;
  $<HTMLElement>(".size-field").style.display = size ? "" : "none";
  dialog.showModal();
  nameInput.select();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => {
        if (dialog.returnValue !== "ok") return resolve(null);
        const data = new FormData(form);
        resolve({
          name: String(data.get("name")),
          w: Number(data.get("w")),
          h: Number(data.get("h")),
        });
      },
      { once: true },
    );
  });
}

// ---- editor + panels ----
const editor = new Editor($<HTMLCanvasElement>("#editor-canvas"), studio);
initSidebar(studio, showDialog);
initToolbar(studio);
initColorPanel(studio);
initPalettePanel(studio, diskPalettes);
initSwatchShelf(studio);
initPracticePanel(studio, editor);
initPreview(studio);
initSpriteOps(studio, showDialog, (msg) => flash(msg, "error"));

// ---- top bar ----
const title = $("#sprite-title");
const syncTitle = () => {
  const s = studio.doc.sprite;
  title.textContent = `${s.name} · ${s.w}×${s.h}`;
};
studio.on("selection", syncTitle);
studio.on("sprites", syncTitle);
syncTitle();

const status = $("#save-status");
const syncDirty = () => {
  status.textContent = studio.doc.dirty ? "● unsaved" : "";
};
studio.on("dirty", syncDirty);

let flashTimer = 0;
const flash = (msg: string, cls: string) => {
  status.textContent = msg;
  status.className = cls;
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    status.className = "";
    syncDirty();
  }, 2000);
};

async function save(): Promise<void> {
  const doc = studio.doc;
  try {
    if (doc.mode === "atlas") {
      const packed = await saveAtlas(doc.tilePx, doc.sprites);
      flash(`saved atlas ${packed.width}×${packed.height}`, "ok");
    } else {
      const { count } = await savePractice(doc.sprites);
      flash(`saved ${count} practice sprite${count === 1 ? "" : "s"}`, "ok");
    }
    doc.setDirty(false);
  } catch (err) {
    flash(String(err instanceof Error ? err.message : err), "error");
    throw err;
  }
}

async function openMode(mode: Mode): Promise<void> {
  if (mode === "atlas") {
    const { tilePx, sprites } = await loadAtlas();
    studio.open("atlas", tilePx, sprites);
  } else {
    const sprites = await loadPractice();
    // an empty practice folder still needs something to draw on
    if (sprites.length === 0) sprites.push({ name: "study-1", w: 16, h: 16, data: new Uint8Array(16 * 16 * 4) });
    studio.open("practice", studio.doc.tilePx, sprites);
  }
}

$("#save-btn").addEventListener("click", save);
$("#reload-btn").addEventListener("click", async () => {
  await openMode(studio.doc.mode);
  flash("reloaded from disk", "ok");
});

// ---- mode tabs ----
const tabs = document.querySelectorAll<HTMLButtonElement>(".mode-tab");
const syncTabs = () => {
  const mode = studio.doc.mode;
  for (const tab of tabs) tab.classList.toggle("active", tab.dataset.mode === mode);
  document.body.dataset.mode = mode;
  location.hash = mode === "practice" ? "#practice" : "";
};
studio.on("document", syncTabs);
for (const tab of tabs) {
  tab.addEventListener("click", async () => {
    const mode = tab.dataset.mode as Mode;
    if (mode === studio.doc.mode) return;
    if (studio.isOpen(mode)) studio.activate(mode);
    else await openMode(mode);
  });
}
syncTabs();
if (startInPractice) await openMode("practice");

// ---- clipboard: whole sprite as a PNG on the system clipboard ----
// Paste refuses on a size mismatch rather than cropping or scaling; resizing a
// sprite is a different operation and shouldn't happen by accident.

async function copySprite(): Promise<void> {
  const s = studio.doc.sprite;
  try {
    // hand ClipboardItem the promise so the keystroke's activation is still
    // live when the write lands
    await navigator.clipboard.write([new ClipboardItem({ "image/png": spritePngBlob(s) })]);
    flash(`copied ${s.name}`, "ok");
  } catch (err) {
    flash(`copy failed: ${err instanceof Error ? err.message : err}`, "error");
  }
}

async function pasteSprite(): Promise<void> {
  const s = studio.doc.sprite;
  try {
    const item = (await navigator.clipboard.read()).find((i) => i.types.includes("image/png"));
    if (!item) {
      flash("no image on the clipboard", "error");
      return;
    }
    const png = await decodePngBlob(await item.getType("image/png"));
    if (png.w !== s.w || png.h !== s.h) {
      flash(`clipboard is ${png.w}×${png.h}, ${s.name} is ${s.w}×${s.h}`, "error");
      return;
    }
    studio.doc.replacePixels(png.w, png.h, png.data);
    flash(`pasted into ${s.name}`, "ok");
  } catch (err) {
    flash(`paste failed: ${err instanceof Error ? err.message : err}`, "error");
  }
}

// ---- status bar ----
const coords = $("#coords");
editor.onHover = (p) => {
  coords.textContent = p ? `${p.x},${p.y}` : "";
};
const zoomLevel = $("#zoom-level");
editor.onZoomChange = (z) => {
  zoomLevel.textContent = `${z}x`;
};

// ---- keyboard ----
window.addEventListener("keydown", (e) => {
  if (isTyping(e)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === "s") {
    e.preventDefault();
    save();
  } else if (mod && e.key === "c") {
    e.preventDefault();
    copySprite();
  } else if (mod && e.key === "v") {
    e.preventDefault();
    pasteSprite();
  } else if (mod && e.key === "z" && e.shiftKey) {
    e.preventDefault();
    studio.doc.redo();
  } else if (mod && e.key === "z") {
    e.preventDefault();
    studio.doc.undo();
  } else if (mod && e.key === "y") {
    e.preventDefault();
    studio.doc.redo();
  } else if (e.key === "b") studio.setTool("pencil");
  else if (e.key === "e") studio.setTool("eraser");
  else if (e.key === "g") studio.setTool("fill");
  else if (e.key === "i") studio.setTool("picker");
  else if (e.key === "m") studio.setMirrorX(!studio.mirrorX);
  else if (e.key === "v") studio.setValueView(!studio.valueView);
  else if (e.key === "f") editor.fit();
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    studio.doc.select(studio.doc.selected + (e.key === "ArrowDown" ? 1 : -1));
  }
});

window.addEventListener("beforeunload", (e) => {
  if (studio.anyDirty) e.preventDefault();
});
