import type { UVRect } from "../assets";
import { compileProgram, createQuadVAO } from "./glx";
import type { CameraFrame, Projection } from "./projection";

// Pass 3, the movement layer: dynamic entities draw at screen resolution
// after the warp, positioned continuously (quantized to screen pixels, not
// world texels) with local tilt. Their pixels sit off the world grid — the
// accepted Terraria trade that escapes the jitter theorem.

export interface EntityDraw {
  u: number;
  v: number;
  widthTiles: number;
  heightTiles: number;
  sprite: UVRect;
  flipX: boolean;
  tint?: readonly [number, number, number]; // world light at the entity; omit for full-bright
}

export function createEntityPass(
  gl: WebGL2RenderingContext,
  proj: Projection,
  canvas: HTMLCanvasElement,
  atlasTex: WebGLTexture,
) {
  const { DTH, radAt } = proj;

  const vs = `#version 300 es
  layout(location=0) in vec2 aCorner;
  uniform vec2 uViewport, uCenter, uHalf; // device px, y down
  uniform float uRot;
  uniform vec4 uUVRect;
  out vec2 vUV;
  void main() {
    vec2 c = (aCorner - 0.5) * 2.0 * uHalf;
    float cs = cos(uRot), sn = sin(uRot);
    vec2 p = uCenter + vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
    gl_Position = vec4(p.x / uViewport.x * 2.0 - 1.0, 1.0 - p.y / uViewport.y * 2.0, 0.0, 1.0);
    vUV = vec2(mix(uUVRect.x, uUVRect.z, aCorner.x), mix(uUVRect.y, uUVRect.w, aCorner.y));
  }`;

  const fs = `#version 300 es
  precision mediump float;
  uniform sampler2D uAtlas;
  uniform vec3 uTint;
  in vec2 vUV;
  out vec4 o;
  void main() {
    o = texture(uAtlas, vUV);
    if (o.a < 0.01) discard;
    o.rgb *= uTint;
  }`;

  const prog = compileProgram(gl, vs, fs);
  const loc = (name: string) => gl.getUniformLocation(prog, name);
  const vao = createQuadVAO(gl);

  function draw(frame: CameraFrame, e: EntityDraw): void {
    const re = radAt(e.v);
    const the = e.u * DTH;
    const a = -Math.PI / 2 - frame.th;
    const dx = Math.cos(the) * re - frame.x;
    const dy = Math.sin(the) * re - frame.y;
    const ex = canvas.width / 2 + (Math.cos(a) * dx - Math.sin(a) * dy) * frame.zoomDev;
    const ey = canvas.height / 2 + (Math.sin(a) * dx + Math.cos(a) * dy) * frame.zoomDev;
    const tilePxDev = frame.zoomDev * DTH * re;
    const [u0, v0, u1, v1] = e.sprite;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(prog);
    gl.uniform2f(loc("uViewport"), canvas.width, canvas.height);
    gl.uniform2f(loc("uCenter"), Math.round(ex), Math.round(ey));
    gl.uniform2f(loc("uHalf"), (e.widthTiles / 2) * tilePxDev, (e.heightTiles / 2) * tilePxDev);
    gl.uniform1f(loc("uRot"), the - frame.th);
    gl.uniform4f(loc("uUVRect"), e.flipX ? u1 : u0, v0, e.flipX ? u0 : u1, v1);
    const [tr, tg, tb] = e.tint ?? [1, 1, 1];
    gl.uniform3f(loc("uTint"), tr, tg, tb);
    gl.uniform1i(loc("uAtlas"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  return { draw };
}

export type EntityPass = ReturnType<typeof createEntityPass>;
