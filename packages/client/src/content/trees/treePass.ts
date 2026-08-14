import { wrapDelta } from "@game/shared";
import { treeSpeciesById, type TreeState } from "@game/shared/trees";
import type { CameraWindow } from "../../render/cameraWindow";
import { compileProgram, createQuadVAO } from "../../render/glx";
import type { Projection } from "../../render/projection";
import { TEXELS, treeInk } from "./treeArt";
import { composeTree, type Composite } from "./treeComposite";

interface TreeTexture {
  state: TreeState;
  composite: Composite;
  texture: WebGLTexture;
}

function rgbaOf(hex: string): readonly [number, number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
    255,
  ];
}

export function createTreePass(
  gl: WebGL2RenderingContext,
  proj: Projection,
  win: CameraWindow,
  tilePx: number,
) {
  if (tilePx !== TEXELS) {
    throw new Error(`tree art uses ${TEXELS} texels per tile, atlas uses ${tilePx}`);
  }
  const vs = `#version 300 es
  layout(location=0) in vec2 aCorner;
  uniform vec4 uRect;
  out vec2 vUV;
  void main() {
    vec2 p = uRect.xy + aCorner * uRect.zw;
    vec2 ndc = p / vec2(${win.WC}.0, ${win.WR}.0) * 2.0 - 1.0;
    gl_Position = vec4(ndc, 0.0, 1.0);
    vUV = aCorner;
  }`;
  const fs = `#version 300 es
  precision mediump float;
  uniform sampler2D uTree;
  in vec2 vUV;
  out vec4 o;
  void main() {
    o = texture(uTree, vUV);
    if (o.a < 0.01) discard;
  }`;
  const program = compileProgram(gl, vs, fs);
  const rectLocation = gl.getUniformLocation(program, "uRect");
  const treeLocation = gl.getUniformLocation(program, "uTree");
  const vao = createQuadVAO(gl);
  const cache = new Map<number, TreeTexture>();

  function textureFor(tree: TreeState): TreeTexture {
    const known = cache.get(tree.id);
    if (known?.state === tree) return known;
    if (known) gl.deleteTexture(known.texture);

    const composite = composeTree(tree.blocks);
    const ink = treeInk(treeSpeciesById(tree.speciesId).colors);
    const pixels = new Uint8Array(composite.cells.length * 4);
    for (let i = 0; i < composite.cells.length; i++) {
      const color = composite.cells[i]!;
      if (color === ".") continue;
      pixels.set(rgbaOf(ink[color]), i * 4);
    }

    const texture = gl.createTexture();
    if (!texture) throw new Error("failed to create tree texture");
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      composite.width,
      composite.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixels,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const rendered = { state: tree, composite, texture };
    cache.set(tree.id, rendered);
    return rendered;
  }

  function draw(trees: readonly TreeState[], framebuffer: WebGLFramebuffer): void {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, win.BW, win.BH);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    gl.uniform1i(treeLocation, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(vao);

    for (const tree of trees) {
      const rendered = textureFor(tree);
      const width = rendered.composite.width / TEXELS;
      const height = rendered.composite.height / TEXELS;
      const worldU = tree.anchorU + rendered.composite.originX;
      const y = tree.anchorV + rendered.composite.originY - win.v0;
      if (y + height <= 0 || y >= win.WR) continue;

      const baseX = wrapDelta(win.u0, worldU, proj.N);
      for (const x of [baseX - proj.N, baseX, baseX + proj.N]) {
        if (x + width <= 0 || x >= win.WC) continue;
        gl.uniform4f(rectLocation, x, y, width, height);
        gl.bindTexture(gl.TEXTURE_2D, rendered.texture);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }

    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  return { draw };
}

export type TreePass = ReturnType<typeof createTreePass>;
