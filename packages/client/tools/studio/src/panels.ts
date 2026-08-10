import { decodePngBlob, downloadSpriteAsPng, listRefs, refUrl, uploadRef } from "./api";
import type { Editor } from "./editor";
import { BUILT_IN, DEFAULT_PALETTE, offPaletteCount, parseHexPalette, type Palette } from "./palettes";
import type { Color, Studio, Tool } from "./state";
import { groupOf, isVariantOf, spriteImageData } from "./state";

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el;
};

// Whole-sprite scans hang off "pixels", which fires per plotted pixel during a
// drag. Collapse a burst into one run per frame.
const perFrame = (fn: () => void): (() => void) => {
  let raf = 0;
  return () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      fn();
    });
  };
};

export const toHex = (c: Color): string => {
  const h = (v: number) => v.toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}${c.a !== 255 ? h(c.a) : ""}`;
};

const parseHex = (s: string): Color | null => {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{8}|[0-9a-f]{3})$/i.exec(s.trim());
  if (!m) return null;
  let hex = m[1]!;
  if (hex.length === 3) hex = [...hex].map((ch) => ch + ch).join("");
  const n = parseInt(hex.padEnd(8, "f"), 16);
  return { r: (n >>> 24) & 255, g: (n >>> 16) & 255, b: (n >>> 8) & 255, a: n & 255 };
};

const cssColor = (c: Color): string => `rgba(${c.r},${c.g},${c.b},${c.a / 255})`;

// ---------------- sprite list ----------------

export function initSidebar(studio: Studio, showDialog: (title: string, name: string, size: boolean) => Promise<{ name: string; w: number; h: number } | null>): void {
  const list = $("#sprite-list");

  // sprite index -> its thumbnail, so a paint can refresh one row without a
  // full re-render
  let thumbs = new Map<number, HTMLCanvasElement>();

  const spriteRow = (index: number): HTMLElement => {
    const doc = studio.doc;
    const s = doc.sprites[index]!;
    const row = document.createElement("button");
    row.className = "sprite-row" + (index === doc.selected ? " selected" : "");
    const thumb = document.createElement("canvas");
    thumb.className = "thumb";
    thumb.width = s.w;
    thumb.height = s.h;
    thumb.getContext("2d")!.putImageData(spriteImageData(s), 0, 0);
    thumbs.set(index, thumb);
    const label = document.createElement("span");
    label.textContent = s.name;
    const dims = document.createElement("span");
    dims.className = "dims";
    dims.textContent = `${s.w}×${s.h}`;
    row.append(thumb, label, dims);
    row.addEventListener("click", () => doc.select(index));
    return row;
  };

  const header = (text: string, addTitle?: string, onAdd?: () => void): HTMLElement => {
    const el = document.createElement("div");
    el.className = "group-header";
    el.textContent = text;
    if (onAdd) {
      const add = document.createElement("button");
      add.textContent = "+";
      add.title = addTitle ?? "";
      add.addEventListener("click", onAdd);
      el.append(add);
    }
    return el;
  };

  const missingRow = (text: string): HTMLElement => {
    const el = document.createElement("div");
    el.className = "sprite-row missing";
    el.textContent = text;
    return el;
  };

  const render = () => {
    const doc = studio.doc;
    list.replaceChildren();
    thumbs = new Map();

    // practice sprites are a flat list with no obligations
    if (doc.mode !== "atlas") {
      doc.sprites.forEach((_, i) => list.append(spriteRow(i)));
      return;
    }

    const claimed = new Set<number>();

    // every registered block gets a slot, art or not
    for (const group of doc.manifest.blockGroups) {
      const members = doc.sprites
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => isVariantOf(s.name, group));
      members.forEach(({ i }) => claimed.add(i));

      list.append(
        header(group, members.length ? `add ${group} variant (copies the last)` : `draw the first ${group} sprite`, async () => {
          if (members.length === 0) {
            const result = await showDialog("new sprite", `${group}.0`, true);
            if (result) doc.addSprite(result.name, result.w, result.h);
            return;
          }
          const last = members.at(-1)!;
          const next = Math.max(...members.map(({ s }) => groupOf(s.name).variant ?? -1)) + 1;
          doc.addSprite(`${group}.${next}`, last.s.w, last.s.h, last.s.data.slice(), last.i);
        }),
      );
      if (members.length === 0) list.append(missingRow("no art — block won't render"));
      else members.forEach(({ i }) => list.append(spriteRow(i)));
    }

    // sprites the renderer looks up by exact name
    list.append(header("entities"));
    for (const name of doc.manifest.entitySprites) {
      const index = doc.sprites.findIndex((s) => s.name === name);
      if (index < 0) list.append(missingRow(`${name} — missing`));
      else {
        claimed.add(index);
        list.append(spriteRow(index));
      }
    }

    // anything the game never reads, so a typo like "stone" is visible
    const orphans = doc.sprites.map((_, i) => i).filter((i) => !claimed.has(i));
    if (orphans.length > 0) {
      list.append(header("unused by the game"));
      orphans.forEach((i) => list.append(spriteRow(i)));
    }
  };

  studio.on("sprites", render);
  studio.on("selection", render);
  studio.on("document", render);
  render();

  // refresh only the selected row's thumbnail
  const refreshThumb = perFrame(() => {
    const doc = studio.doc;
    const canvas = thumbs.get(doc.selected);
    if (canvas) canvas.getContext("2d")!.putImageData(spriteImageData(doc.sprite), 0, 0);
  });
  studio.on("pixels", refreshThumb);

  $("#new-sprite-btn").addEventListener("click", async () => {
    const result = await showDialog("new sprite", "", true);
    if (result) studio.doc.addSprite(result.name, result.w, result.h);
  });
}

// ---------------- toolbar ----------------

const TOOLS: { tool: Tool; key: string; label: string }[] = [
  { tool: "pencil", key: "b", label: "pencil" },
  { tool: "eraser", key: "e", label: "eraser" },
  { tool: "fill", key: "g", label: "fill" },
  { tool: "picker", key: "i", label: "pick" },
];

export function initToolbar(studio: Studio): void {
  const bar = $("#toolbar");
  const buttons = new Map<Tool, HTMLButtonElement>();
  for (const { tool, key, label } of TOOLS) {
    const btn = document.createElement("button");
    btn.className = "tool-btn";
    btn.innerHTML = `${label}<kbd>${key}</kbd>`;
    btn.addEventListener("click", () => studio.setTool(tool));
    buttons.set(tool, btn);
    bar.append(btn);
  }
  const mirror = document.createElement("button");
  mirror.className = "tool-btn";
  mirror.innerHTML = `mirror-x<kbd>m</kbd>`;
  mirror.addEventListener("click", () => studio.setMirrorX(!studio.mirrorX));

  const value = document.createElement("button");
  value.className = "tool-btn";
  value.innerHTML = `value<kbd>v</kbd>`;
  value.title = "squint test: strip hue, judge lightness structure only";
  value.addEventListener("click", () => studio.setValueView(!studio.valueView));
  bar.append(mirror, value);

  const sync = () => {
    for (const [tool, btn] of buttons) btn.classList.toggle("active", tool === studio.tool);
    mirror.classList.toggle("active", studio.mirrorX);
    value.classList.toggle("active", studio.valueView);
  };
  studio.on("tool", sync);
  studio.on("view", sync);
  sync();
}

// ---------------- color panel ----------------

export function initColorPanel(studio: Studio): void {
  const panel = $("#color-panel");

  const swatch = document.createElement("div");
  swatch.className = "current-swatch checker-bg";
  const swatchFill = document.createElement("div");
  swatch.append(swatchFill);

  const picker = document.createElement("input");
  picker.type = "color";
  const hexField = document.createElement("input");
  hexField.type = "text";
  hexField.className = "hex-field";
  hexField.spellcheck = false;

  const alphaRow = document.createElement("div");
  alphaRow.className = "alpha-row";
  const alpha = document.createElement("input");
  alpha.type = "range";
  alpha.min = "0";
  alpha.max = "255";
  const alphaVal = document.createElement("span");
  alphaRow.append(alpha, alphaVal);

  panel.append(swatch, picker, hexField, alphaRow);

  const sync = () => {
    const c = studio.color;
    swatchFill.style.background = cssColor(c);
    picker.value = toHex({ ...c, a: 255 }).slice(0, 7);
    hexField.value = toHex(c);
    alpha.value = String(c.a);
    alphaVal.textContent = String(c.a);
    // under lock the palette grid is the only legal color source
    const locked = studio.palette !== null && studio.paletteLock;
    picker.disabled = locked;
    hexField.disabled = locked;
    picker.title = hexField.title = locked ? "palette locked — unlock to pick freely" : "";
  };
  studio.on("color", sync);
  studio.on("palette", sync);
  sync();

  picker.addEventListener("input", () => {
    const c = parseHex(picker.value);
    if (c) studio.setColor({ ...c, a: studio.color.a });
  });
  hexField.addEventListener("change", () => {
    const c = parseHex(hexField.value);
    if (c) studio.setColor(c);
    else sync();
  });
  alpha.addEventListener("input", () => studio.setColor({ ...studio.color, a: Number(alpha.value) }));
}

// ---------------- palette panel ----------------
// The fixed palette: the constraint that does the work. Choose one, lock it,
// and see how far the sprite has drifted off it.

const IMPORTED_KEY = "atlas-studio.imported";
const CHOSEN_KEY = "atlas-studio.chosen-palette";

export function initPalettePanel(studio: Studio, diskPalettes: Palette[]): void {
  const panel = $("#palette-panel");

  const chooser = document.createElement("select");
  chooser.className = "palette-select";
  const customPalettes: Palette[] = JSON.parse(localStorage.getItem(IMPORTED_KEY) ?? "[]");
  // disk first: project palettes outrank the bundled starters
  const allPalettes = () => [...diskPalettes, ...BUILT_IN, ...customPalettes];
  const fillChooser = () => {
    chooser.replaceChildren();
    const none = new Option("free (no palette)", "");
    chooser.append(none);
    for (const p of allPalettes()) chooser.append(new Option(`${p.name} · ${p.colors.length}`, p.name));
    chooser.value = studio.palette?.name ?? "";
  };

  const lockBtn = document.createElement("button");
  lockBtn.className = "lock-btn";
  const importBtn = document.createElement("button");
  importBtn.textContent = "import .hex";
  importBtn.title = "load a Lospec palette file";
  const paletteGrid = document.createElement("div");
  paletteGrid.className = "swatch-grid";
  const offReadout = document.createElement("div");
  offReadout.className = "sub-label off-readout";

  const controls = document.createElement("div");
  controls.className = "palette-controls";
  controls.append(lockBtn, importBtn);
  panel.append(chooser, paletteGrid, controls, offReadout);

  chooser.addEventListener("change", () => {
    const p = allPalettes().find((q) => q.name === chooser.value) ?? null;
    studio.setPalette(p);
    localStorage.setItem(CHOSEN_KEY, chooser.value);
  });
  lockBtn.addEventListener("click", () => studio.setPaletteLock(!studio.paletteLock));
  importBtn.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".hex,.txt";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const p = parseHexPalette(file.name.replace(/\.(hex|txt)$/i, ""), await file.text());
      customPalettes.push(p);
      localStorage.setItem(IMPORTED_KEY, JSON.stringify(customPalettes));
      studio.setPalette(p);
      fillChooser();
      chooser.value = p.name;
      localStorage.setItem(CHOSEN_KEY, p.name);
    });
    input.click();
  });

  const renderPalette = () => {
    const p = studio.palette;
    paletteGrid.replaceChildren();
    if (!p) {
      lockBtn.textContent = "no palette";
      lockBtn.disabled = true;
      return;
    }
    lockBtn.disabled = false;
    lockBtn.textContent = studio.paletteLock ? "locked" : "unlocked";
    lockBtn.classList.toggle("active", studio.paletteLock);
    for (const c of p.colors) {
      const el = document.createElement("button");
      el.className = "swatch";
      el.title = toHex(c);
      const fill = document.createElement("div");
      fill.style.background = cssColor(c);
      el.append(fill);
      el.addEventListener("click", () => studio.setColor(c));
      paletteGrid.append(el);
    }
  };

  const renderOffReadout = perFrame(() => {
    const p = studio.palette;
    const off = p ? offPaletteCount(p, studio.doc.sprite.data) : 0;
    offReadout.textContent = off > 0 ? `${off} off-palette color${off === 1 ? "" : "s"} in this sprite` : "";
    offReadout.classList.toggle("warn", off > 0);
  });

  studio.on("palette", renderPalette);
  studio.on("palette", renderOffReadout);
  studio.on("selection", renderOffReadout);
  studio.on("pixels", renderOffReadout);

  fillChooser();
  const remembered = localStorage.getItem(CHOSEN_KEY) ?? DEFAULT_PALETTE;
  const p = allPalettes().find((q) => q.name === remembered);
  if (p) studio.setPalette(p);
  chooser.value = studio.palette?.name ?? "";
  renderPalette();
  renderOffReadout();
}

// ---------------- swatch shelf ----------------
// Two grids of one-click colors: what this sprite already uses, and a
// hand-curated set kept in localStorage.

const SAVED_KEY = "atlas-studio.palette";

export function initSwatchShelf(studio: Studio): void {
  const panel = $("#swatch-shelf");

  const used = document.createElement("div");
  used.className = "swatch-grid";
  const usedLabel = document.createElement("div");
  usedLabel.className = "sub-label";
  usedLabel.textContent = "in sprite";
  const customLabel = document.createElement("div");
  customLabel.className = "sub-label";
  customLabel.textContent = "saved · click + to add, right-click removes";
  const custom = document.createElement("div");
  custom.className = "swatch-grid";
  panel.append(usedLabel, used, customLabel, custom);

  let saved: string[] = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]");

  const makeSwatch = (hex: string, onRemove?: () => void): HTMLElement => {
    const c = parseHex(hex)!;
    const el = document.createElement("button");
    el.className = "swatch checker-bg";
    el.title = hex;
    const fill = document.createElement("div");
    fill.style.background = cssColor(c);
    el.append(fill);
    el.addEventListener("click", () => studio.setColor(c));
    if (onRemove)
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        onRemove();
      });
    return el;
  };

  const renderUsed = perFrame(() => {
    const s = studio.doc.sprite;
    const counts = new Map<string, number>();
    for (let i = 0; i < s.data.length; i += 4) {
      if (s.data[i + 3] === 0) continue;
      const hex = toHex({ r: s.data[i]!, g: s.data[i + 1]!, b: s.data[i + 2]!, a: s.data[i + 3]! });
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
    used.replaceChildren(...top.map(([hex]) => makeSwatch(hex)));
  });

  const renderCustom = () => {
    const add = document.createElement("button");
    add.className = "swatch add-swatch";
    add.textContent = "+";
    add.title = "save current color";
    add.addEventListener("click", () => {
      const hex = toHex(studio.color);
      if (!saved.includes(hex)) {
        saved.push(hex);
        localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
        renderCustom();
      }
    });
    custom.replaceChildren(
      ...saved.map((hex) =>
        makeSwatch(hex, () => {
          saved = saved.filter((h) => h !== hex);
          localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
          renderCustom();
        }),
      ),
      add,
    );
  };

  studio.on("selection", renderUsed);
  studio.on("pixels", renderUsed);
  renderUsed();
  renderCustom();
}

// ---------------- practice panel ----------------
// Only meaningful in practice mode: pick a reference, set its opacity, and
// start a scratch sprite. Tab flips to the reference at full strength.

export function initPracticePanel(studio: Studio, editor: Editor): void {
  const panel = $("#practice-panel");
  const section = $("#practice-section");

  const select = document.createElement("select");
  select.className = "palette-select";
  const opacity = document.createElement("input");
  opacity.type = "range";
  opacity.min = "0";
  opacity.max = "100";
  opacity.value = "50";
  const opacityRow = document.createElement("div");
  opacityRow.className = "alpha-row";
  const opacityVal = document.createElement("span");
  opacityRow.append(opacity, opacityVal);

  const buttons = document.createElement("div");
  buttons.className = "practice-buttons";
  const addRef = document.createElement("button");
  addRef.textContent = "add reference";
  const hint = document.createElement("div");
  hint.className = "sub-label";
  hint.textContent = "hold tab to compare against the reference";
  buttons.append(addRef);
  panel.append(select, opacityRow, buttons, hint);

  const applyOpacity = () => {
    editor.referenceOpacity = Number(opacity.value) / 100;
    opacityVal.textContent = `${opacity.value}%`;
    editor.invalidate();
  };
  opacity.addEventListener("input", applyOpacity);

  const setRef = (name: string) => {
    if (!name) {
      editor.reference = null;
      editor.invalidate();
      return;
    }
    const img = new Image();
    img.src = refUrl(name);
    img.decode().then(() => {
      editor.reference = img;
      editor.invalidate();
    });
  };

  const refresh = async () => {
    const refs = await listRefs();
    select.replaceChildren(new Option("no reference", ""));
    for (const r of refs) select.append(new Option(r, r));
    select.value = "";
    setRef("");
  };

  select.addEventListener("change", () => setRef(select.value));
  addRef.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const name = await uploadRef(file);
      await refresh();
      select.value = name;
      setRef(name);
    });
    input.click();
  });

  const syncMode = () => {
    const practice = studio.doc.mode === "practice";
    section.style.display = practice ? "" : "none";
    if (!practice) {
      editor.reference = null;
      editor.invalidate();
    } else {
      refresh();
    }
  };
  studio.on("document", syncMode);
  applyOpacity();
  syncMode();
}

// ---------------- preview panel ----------------

export function initPreview(studio: Studio): void {
  const panel = $("#preview-panel");
  const canvas = document.createElement("canvas");
  canvas.className = "preview-canvas";
  const controls = document.createElement("div");
  controls.className = "preview-controls";

  let mode: "tile" | "single" | null = null; // null = auto
  let scale = 4;

  const modeBtn = document.createElement("button");
  const scaleBtn = document.createElement("button");
  modeBtn.addEventListener("click", () => {
    mode = effectiveMode() === "tile" ? "single" : "tile";
    render();
  });
  scaleBtn.addEventListener("click", () => {
    scale = scale >= 8 ? 1 : scale * 2;
    render();
  });
  controls.append(modeBtn, scaleBtn);
  panel.append(canvas, controls);

  const effectiveMode = (): "tile" | "single" => {
    if (mode) return mode;
    const s = studio.doc.sprite;
    return s.w === studio.doc.tilePx && s.h === studio.doc.tilePx ? "tile" : "single";
  };

  const render = () => {
    const s = studio.doc.sprite;
    const m = effectiveMode();
    const valueOnly = studio.valueView;
    const reps = m === "tile" ? 3 : 1;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = s.w * reps * scale * dpr;
    canvas.height = s.h * reps * scale * dpr;
    canvas.style.width = `${s.w * reps * scale}px`;
    canvas.style.height = `${s.h * reps * scale}px`;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#06080d";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const tile = document.createElement("canvas");
    tile.width = s.w;
    tile.height = s.h;
    tile.getContext("2d")!.putImageData(spriteImageData(s, valueOnly), 0, 0);
    for (let ty = 0; ty < reps; ty++)
      for (let tx = 0; tx < reps; tx++)
        ctx.drawImage(tile, tx * s.w * scale * dpr, ty * s.h * scale * dpr, s.w * scale * dpr, s.h * scale * dpr);

    modeBtn.textContent = m === "tile" ? "3×3 tiled" : "single";
    scaleBtn.textContent = `${scale}x`;
  };

  const scheduleRender = perFrame(render);
  studio.on("selection", () => {
    mode = null;
    scheduleRender();
  });
  studio.on("pixels", scheduleRender);
  studio.on("view", scheduleRender);
  render();
}

// ---------------- sprite ops ----------------

export function initSpriteOps(
  studio: Studio,
  showDialog: (title: string, name: string, size: boolean) => Promise<{ name: string; w: number; h: number } | null>,
  report: (message: string) => void,
): void {
  const panel = $("#sprite-ops");

  // the document refuses edits that would break the game; say why
  const guard = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      report(err instanceof Error ? err.message : String(err));
    }
  };

  const btn = (label: string, title: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.addEventListener("click", fn);
    panel.append(b);
    return b;
  };

  btn("rename", "rename this sprite", async () => {
    const result = await showDialog("rename sprite", studio.doc.sprite.name, false);
    if (result) guard(() => studio.doc.rename(result.name));
  });

  btn("duplicate", "copy this sprite under a new name", async () => {
    const s = studio.doc.sprite;
    const result = await showDialog("duplicate sprite", `${s.name}-copy`, false);
    if (result) guard(() => studio.doc.addSprite(result.name, s.w, s.h, s.data.slice(), studio.doc.selected));
  });

  btn("import png", "replace pixels from a PNG file (lossless, server-decoded)", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const png = await decodePngBlob(file);
      studio.doc.replacePixels(png.w, png.h, png.data);
    });
    input.click();
  });

  btn("export png", "download this sprite as a PNG", () => downloadSpriteAsPng(studio.doc.sprite));

  // two-step delete: no blocking confirm() dialog
  const del = btn("delete", "delete this sprite", () => {
    if (!del.classList.contains("armed")) {
      del.classList.add("armed");
      del.textContent = "sure?";
      setTimeout(() => {
        del.classList.remove("armed");
        del.textContent = "delete";
      }, 2500);
      return;
    }
    del.classList.remove("armed");
    del.textContent = "delete";
    guard(() => studio.doc.deleteSelected());
  });
  del.classList.add("danger");
}
