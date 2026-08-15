import type { PlanetConfig, WorldObject, WorldState } from "@game/shared";
import type { CameraWindow } from "./cameraWindow";
import type { LightMaterialId } from "./lightMaterials";
import type { Projection } from "./projection";

// The client half of a world-object kind: what its objects do to light, and how
// they reach the screen. The two are separate because lighting is plain CPU
// work the sim-free tests exercise, while a pass needs a live GL context.

export interface WorldObjectLighting {
  // Objects of this kind changed; rebuild whatever is derived from them.
  sync(objects: readonly WorldObject[]): void;
  // The material this kind occupies a world cell with, or null where it puts
  // nothing there. u is already normalized; v may be a sky row.
  materialAt(u: number, v: number): LightMaterialId | null;
}

export interface WorldObjectPass {
  // Stamp into the camera-window framebuffer, in window space, so objects
  // inherit the warp, lighting, and pixel treatment terrain gets.
  draw(objects: readonly WorldObject[], framebuffer: WebGLFramebuffer): void;
}

export interface WorldObjectRenderContext {
  gl: WebGL2RenderingContext;
  proj: Projection;
  win: CameraWindow;
  tilePx: number;
}

export interface WorldObjectRenderKind {
  readonly kind: string;
  lighting(planet: PlanetConfig): WorldObjectLighting;
  pass(context: WorldObjectRenderContext): WorldObjectPass;
}

const KINDS = new Map<string, WorldObjectRenderKind>();

// Content modules register here; the renderer imports none of them. The client's
// content.ts is the one file that names them all.
export function registerWorldObjectRenderKind(kind: WorldObjectRenderKind): void {
  if (KINDS.has(kind.kind)) {
    throw new Error(`world object render kind "${kind.kind}" is already registered`);
  }
  KINDS.set(kind.kind, kind);
}

// One kind's renderers plus the objects currently belonging to it.
export interface WorldObjectLayer {
  readonly kind: string;
  readonly lighting: WorldObjectLighting;
  readonly pass: WorldObjectPass;
  objects: readonly WorldObject[];
}

export function createWorldObjectLayers(
  context: WorldObjectRenderContext,
  planet: PlanetConfig,
): WorldObjectLayer[] {
  return [...KINDS.values()].map((kind) => ({
    kind: kind.kind,
    lighting: kind.lighting(planet),
    pass: kind.pass(context),
    objects: [],
  }));
}

export function syncWorldObjectLayers(
  layers: readonly WorldObjectLayer[],
  world: WorldState,
): void {
  let sorted = 0;
  for (const layer of layers) {
    layer.objects = world.objects.filter((object) => object.kind === layer.kind);
    sorted += layer.objects.length;
    layer.lighting.sync(layer.objects);
  }
  if (sorted !== world.objects.length) {
    const orphan = world.objects.find(
      (object) => !layers.some((layer) => layer.kind === object.kind),
    )!;
    throw new Error(`no renderer registered for world object kind "${orphan.kind}"`);
  }
}
