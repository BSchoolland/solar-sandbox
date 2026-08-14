import { hash2, perf, type WorldState } from "@game/shared";
import type { GameAtlas } from "../assets";
import type { CameraWindow } from "./cameraWindow";
import { ATLAS_QUAD_FS, compileProgram, createQuadVAO } from "./glx";
import type { Projection } from "./projection";

// Pass 1: stamp the window's tiles axis-aligned into the flat buffer
// texture — the grid-locked layer. Runs only when the window reports a
// redraw, never per frame.

export function createTilePass(
  gl: WebGL2RenderingContext,
  proj: Projection,
  win: CameraWindow,
  atlas: GameAtlas,
  atlasTex: WebGLTexture,
) {
  const { N, ROWS } = proj;
  const { WC, WR, BW, BH } = win;

  const vs = `#version 300 es
  layout(location=0) in vec2 aCorner;
  layout(location=1) in vec4 aPosSize;   // window-local center x, y, half w, half h (tiles)
  layout(location=2) in vec4 aUV;
  out vec2 vUV;
  void main() {
    vec2 p = aPosSize.xy + (aCorner - 0.5) * 2.0 * aPosSize.zw;
    vec2 ndc = p / vec2(${WC}.0, ${WR}.0) * 2.0 - 1.0;
    gl_Position = vec4(ndc, 0.0, 1.0);
    vUV = vec2(mix(aUV.x, aUV.z, aCorner.x), mix(aUV.y, aUV.w, aCorner.y));
  }`;
  const prog = compileProgram(gl, vs, ATLAS_QUAD_FS);

  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, BW, BH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // instanced tile quads: 8 floats per instance (pos+size, atlas UV rect)
  const FLOATS = 8;
  const inst = new Float32Array(WC * WR * FLOATS);
  const vao = createQuadVAO(gl);
  gl.bindVertexArray(vao);
  const instVBO = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, instVBO);
  gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
  for (const l of [1, 2]) {
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, 4, gl.FLOAT, false, FLOATS * 4, (l - 1) * 16);
    gl.vertexAttribDivisor(l, 1);
  }
  gl.bindVertexArray(null);

  function draw(w: WorldState): void {
    perf.begin("build");
    let count = 0;
    const rowStart = Math.max(0, win.v0);
    const rowEnd = Math.min(ROWS, win.v0 + WR);
    for (let row = rowStart; row < rowEnd; row++) {
      for (let i = 0; i < WC; i++) {
        const c = (win.u0 + i) % N;
        const id = w.tiles[row * N + c];
        if (id === 0) continue;
        const variants = atlas.blockVariants.get(id);
        if (!variants) throw new Error(`no sprite for block id ${id}`);
        const rect = variants[hash2(row, c) % variants.length]; // world coords: art stays put as the window moves
        const o = count * FLOATS;
        inst[o] = i + 0.5;
        inst[o + 1] = row - win.v0 + 0.5;
        inst[o + 2] = 0.5;
        inst[o + 3] = 0.5;
        inst[o + 4] = rect[0];
        inst[o + 5] = rect[1];
        inst[o + 6] = rect[2];
        inst[o + 7] = rect[3];
        count++;
      }
    }
    perf.end("build");
    perf.begin("upload");
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, BW, BH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, "uAtlas"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instVBO);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst.subarray(0, count * FLOATS));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    perf.end("upload");
  }

  return { texture, framebuffer: fbo, draw };
}

export type TilePass = ReturnType<typeof createTilePass>;
