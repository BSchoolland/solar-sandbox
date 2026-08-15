import { TREE_FIELDS, type FieldDescriptor } from "./fields";
import { getAtPath } from "./state";
import type { PreviewMetrics } from "./previewModel";
import type { TreeStudioState } from "./state";

export interface PanelsActions {
  change(field: FieldDescriptor, value: string): boolean;
  add(): void;
  remove(): void;
  copy(): void;
  paste(): void;
  forkOrPromote(): void;
  revert(field: FieldDescriptor): void;
}

export class TreeStudioPanels {
  private list = required("species-list");
  private fields = required("field-groups");
  private metrics = required("metrics");
  private histogram = required("histogram");

  constructor(private state: TreeStudioState, private actions: PanelsActions) {
    required("add-species").addEventListener("click", actions.add);
    required("delete-species").addEventListener("click", actions.remove);
    required("copy-config").addEventListener("click", actions.copy);
    required("paste-config").addEventListener("click", actions.paste);
    required("transfer-species").addEventListener("click", actions.forkOrPromote);
  }

  render(): void {
    this.renderList();
    this.renderFields();
    required("transfer-species").textContent = this.state.mode === "species" ? "fork to practice" : "promote to species";
  }

  renderMetrics(metrics: PreviewMetrics): void {
    const values = [
      ["Crown", `${metrics.width} × ${metrics.height}`], ["Blocks", metrics.blockCount],
      ["Wood / limb", `${metrics.wood} / ${metrics.branches}`], ["Leaves / roots", `${metrics.leaves} / ${metrics.roots}`],
      ["Deepest root", metrics.deepestRoot], ["Energy", metrics.energy.toFixed(2)],
      ["Growth chance", `${(metrics.growthChance * 100).toFixed(1)}%`],
      ["Leaf / root flow", `${metrics.leafEnergy.toFixed(1)} / ${metrics.rootEnergy.toFixed(1)}`],
      ["Limiting side", metrics.limitingSide],
      ["Crown balance", `${(metrics.crownBalance * 100).toFixed(0)}%`],
      ["Crown moment", metrics.crownMoment === 0 ? "centered" : `${Math.abs(metrics.crownMoment).toFixed(1)} ${metrics.crownMoment < 0 ? "left" : "right"}`],
      ["Last growth", metrics.lastGrowthAge ?? "none"],
    ];
    this.metrics.innerHTML = values.map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join("");
    const maximum = Math.max(1, ...metrics.histogram.values());
    this.histogram.innerHTML = [...metrics.histogram.entries()].map(([name, count]) =>
      `<div class="action-row"><span>${name}</span><i style="--amount:${count / maximum}"></i><b>${count}</b></div>`).join("") ||
      `<p class="empty-note">No successful action yet.</p>`;
  }

  private renderList(): void {
    this.list.innerHTML = "";
    this.state.doc.species.forEach((species, index) => {
      const button = document.createElement("button");
      button.className = `species-item${index === this.state.doc.selected ? " selected" : ""}`;
      button.innerHTML = `<span class="species-glyph" style="--leaf:${species.colors.canopy};--bark:${species.colors.bark}"></span><span><strong>${escape(species.name)}</strong><small>${escape(species.key)} · ID ${species.id}</small></span><em>${species.worldgenWeight > 0 ? species.worldgenWeight : "OFF"}</em>`;
      button.addEventListener("click", () => this.state.doc.select(index));
      this.list.append(button);
    });
  }

  private renderFields(): void {
    this.fields.innerHTML = "";
    for (const group of [...new Set(TREE_FIELDS.map((field) => field.group))]) {
      const section = document.createElement("section");
      section.className = "field-group";
      section.innerHTML = `<button class="group-title" type="button"><span>${group}</span><b>−</b></button><div class="group-body"></div>`;
      const body = section.querySelector<HTMLElement>(".group-body")!;
      section.querySelector(".group-title")!.addEventListener("click", () => section.classList.toggle("closed"));
      for (const field of TREE_FIELDS.filter((candidate) => candidate.group === group)) body.append(this.fieldRow(field));
      this.fields.append(section);
    }
  }

  private fieldRow(field: FieldDescriptor): HTMLElement {
    const row = document.createElement("label");
    row.className = "field-row";
    const path = field.path.join(".");
    const value = getAtPath(this.state.doc.current, field.path);
    const changed = this.state.doc.savedCurrent && getAtPath(this.state.doc.savedCurrent, field.path) !== value;
    row.innerHTML = `<span class="field-label"><b>${field.label}</b><small>${path}</small></span><span class="field-input"></span><button type="button" class="revert" title="Revert this field" ${changed ? "" : "disabled"}>↶</button><i class="changed ${changed ? "on" : ""}"></i><p>${field.help}</p>`;
    const slot = row.querySelector<HTMLElement>(".field-input")!;
    const input = document.createElement("input");
    input.dataset.path = path;
    input.value = String(value);
    if (field.kind === "color") {
      input.type = "color";
    } else if (field.kind === "text") {
      input.type = "text";
      input.spellcheck = false;
    } else {
      input.type = "number";
      if (field.step !== undefined) input.step = String(field.step);
      if (field.min !== undefined) input.min = String(field.min);
      if (field.max !== undefined) input.max = String(field.max);
    }
    input.addEventListener("change", () => {
      if (!this.actions.change(field, input.value)) input.classList.add("invalid");
    });
    input.addEventListener("input", () => input.classList.remove("invalid"));
    slot.append(input);
    if (field.kind === "bias") {
      const slider = document.createElement("input");
      slider.type = "range"; slider.min = "0"; slider.max = "1"; slider.step = "0.01"; slider.value = String(value);
      slider.addEventListener("input", () => { input.value = slider.value; });
      slider.addEventListener("change", () => this.actions.change(field, slider.value));
      slot.prepend(slider);
    }
    row.querySelector<HTMLButtonElement>(".revert")!.addEventListener("click", (event) => { event.preventDefault(); this.actions.revert(field); });
    return row;
  }
}

function required(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element;
}

function escape(value: string): string {
  const element = document.createElement("span");
  element.textContent = value;
  return element.innerHTML;
}
