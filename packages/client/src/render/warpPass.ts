import { perf } from "@game/shared";
import { SKY_ROWS, type CameraWindow } from "./cameraWindow";
import { compileProgram } from "./glx";
import type { CameraFrame, Projection } from "./projection";

// Pass 2: one fullscreen triangle; the fragment shader runs the inverse
// log-polar map per pixel (screen px -> world xy -> r, theta -> u, v) and
// samples the tile buffer raw-nearest. Sky, stars, and the core are
// procedural here — they have no tiles to sample.

export function createWarpPass(
  gl: WebGL2RenderingContext,
  proj: Projection,
  win: CameraWindow,
  canvas: HTMLCanvasElement,
) {
  const { N, ROWS, DTH, R, LNS, CORE_R } = proj;

  const vs = `#version 300 es
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;

  const fs = `#version 300 es
  precision highp float;
  uniform sampler2D uBuf;
  uniform vec2 uViewport;
  uniform float uZoom, uTh, uTime;
  uniform vec2 uCamXY;
  uniform float uWinU0, uWinV0;
  out vec4 o;
  const float PI = 3.14159265358979;
  const float N = ${N}.0, DTH = ${DTH}, R = ${R}.0, LNS = float(${LNS});
  const float ROWS = ${ROWS}.0, SKY = ${SKY_ROWS}.0, CORE_R = float(${CORE_R});
  const float WC = ${win.WC}.0, WR = ${win.WR}.0;
  const vec2 BUF = vec2(${win.BW}.0, ${win.BH}.0);
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec3 skyCol(vec2 xy, float r) {
    vec3 col = vec3(0.043, 0.055, 0.102);
    vec2 cell = floor(xy / 30.0);
    if (h21(cell) < 0.18) {
      vec2 sp = (cell + 0.5 + vec2(h21(cell + 7.0), h21(cell + 13.0)) - 0.5) * 30.0;
      float sd = length(xy - sp);
      float sr = 0.8 + h21(cell + 3.0) * 1.2;
      if (sd < sr) col = mix(col, vec3(0.80, 0.84, 1.0), smoothstep(sr, sr * 0.4, sd));
    }
    if (r < R * 1.10) col = mix(col, vec3(0.43, 0.67, 1.0), 0.10);
    if (r < R * 1.045) col = mix(col, vec3(0.43, 0.67, 1.0), 0.10);
    return col;
  }
  void main() {
    vec2 fc = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
    vec2 d = (fc - 0.5 * uViewport) / uZoom;
    float ang = PI * 0.5 + uTh;
    float ca = cos(ang), sa = sin(ang);
    vec2 xy = uCamXY + mat2(ca, sa, -sa, ca) * d;
    float r = length(xy);
    float v = log(r / R) / LNS;
    vec3 col;
    if (v < -SKY) {
      col = skyCol(xy, r);
    } else if (v >= ROWS) {
      float pulse = 1.0 + 0.03 * sin(uTime / 400.0);
      col = vec3(1.0, 0.616, 0.271);
      if (r < CORE_R * 0.66) col = vec3(1.0, 0.769, 0.42);
      if (r < CORE_R * 0.32 * pulse) col = vec3(1.0, 0.941, 0.761);
    } else {
      // mod() puts every pixel's column relative to the window origin, so
      // the atan seam needs no special handling — the window is contiguous
      // in its own space even when it straddles theta = 0.
      float theta = atan(xy.y, xy.x);
      float x = mod(theta / DTH - uWinU0, N);
      float y = v - uWinV0;
      if (x >= WC || y < 0.0 || y >= WR) {
        // unreachable while the window covers the screen — scream, don't
        // silently sample garbage
        col = vec3(1.0, 0.0, 1.0);
      } else {
        vec2 t = vec2(x / WC, y / WR) * BUF;
        vec4 s = texture(uBuf, (floor(t) + 0.5) / BUF); // raw nearest
        vec3 base = v < 0.0 ? skyCol(xy, r) : vec3(0.090, 0.075, 0.125);
        col = mix(base, s.rgb, s.a);
      }
    }
    o = vec4(col, 1.0);
  }`;

  const prog = compileProgram(gl, vs, fs);
  const loc = (name: string) => gl.getUniformLocation(prog, name);

  function draw(frame: CameraFrame, bufTex: WebGLTexture, now: number): void {
    perf.begin("warp");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(prog);
    gl.uniform2f(loc("uViewport"), canvas.width, canvas.height);
    gl.uniform1f(loc("uZoom"), frame.zoomDev);
    gl.uniform1f(loc("uTh"), frame.th);
    gl.uniform1f(loc("uTime"), now);
    gl.uniform2f(loc("uCamXY"), frame.x, frame.y);
    gl.uniform1f(loc("uWinU0"), win.u0);
    gl.uniform1f(loc("uWinV0"), win.v0);
    gl.uniform1i(loc("uBuf"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bufTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    perf.end("warp");
  }

  return { draw };
}

export type WarpPass = ReturnType<typeof createWarpPass>;
