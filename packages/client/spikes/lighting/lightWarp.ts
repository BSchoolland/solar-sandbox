import { SKY_ROWS, type CameraWindow } from "../../src/render/cameraWindow";
import { compileProgram } from "../../src/render/glx";
import type { CameraFrame, Projection } from "../../src/render/projection";

// Spike fork of src/render/warpPass.ts: same inverse log-polar map, plus the
// lighting lab. The sun is a real direction in world xy (uSunPhi); every
// pixel knows its longitude, so day side, night side, and the terminator are
// analytic — sunElev = cos(theta - phi) drives sky color, skylight color,
// and the sun disc. The post dials (floor, quantize, dither, gamma, chunky)
// apply to whatever lightmap the active engine produced.

export interface WarpSettings {
  sunPhi: number;
  chunky: number; // 1 = per-tile light (nearest), 0 = bilinear
  floorV: number; // minimum visibility
  quant: number; // light levels, 0 = continuous
  dither: number;
  gamma: number;
}

export function createLightWarp(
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
  uniform sampler2D uBuf, uLight;
  uniform vec2 uViewport;
  uniform float uZoom, uTh, uTime;
  uniform vec2 uCamXY;
  uniform float uWinU0, uWinV0;
  uniform float uSunPhi, uChunky, uFloorV, uQuant, uDither, uGamma;
  out vec4 o;
  const float PI = 3.14159265358979;
  const float N = ${N}.0, DTH = ${DTH}, R = ${R}.0, LNS = float(${LNS});
  const float ROWS = ${ROWS}.0, SKY = ${SKY_ROWS}.0, CORE_R = float(${CORE_R});
  const float WC = ${win.WC}.0, WR = ${win.WR}.0;
  const vec2 BUF = vec2(${win.BW}.0, ${win.BH}.0);
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

  float dayAmt(float e) { return smoothstep(-0.10, 0.15, e); }

  // what color the sky shines with at sun elevation e — the analytic half of
  // the lightmap contract (the A channel carries how much of this arrives)
  vec3 skyLightColor(float e) {
    vec3 night = vec3(0.10, 0.12, 0.22);
    vec3 noon = vec3(1.00, 0.97, 0.92);
    vec3 dawn = vec3(1.00, 0.45, 0.22);
    vec3 day = mix(dawn, noon, smoothstep(0.0, 0.35, e));
    return mix(night, day, dayAmt(e));
  }

  vec3 skyCol(vec2 xy, float r, float e) {
    vec3 col = vec3(0.043, 0.055, 0.102);
    vec2 cell = floor(xy / 30.0);
    if (h21(cell) < 0.18) {
      vec2 sp = (cell + 0.5 + vec2(h21(cell + 7.0), h21(cell + 13.0)) - 0.5) * 30.0;
      float sd = length(xy - sp);
      float sr = 0.8 + h21(cell + 3.0) * 1.2;
      if (sd < sr) col = mix(col, vec3(0.80, 0.84, 1.0), smoothstep(sr, sr * 0.4, sd));
    }
    // daylight hugs the planet: an atmosphere, not a painted background —
    // zoomed out, the day side wears a lit ring and space stays black
    float nearSurf = smoothstep(R * 1.5, R * 1.02, r);
    vec3 daySky = mix(vec3(0.30, 0.55, 0.92), vec3(0.62, 0.80, 1.0), smoothstep(R * 1.25, R * 1.0, r));
    col = mix(col, daySky, dayAmt(e) * nearSurf);
    float horizonWarm = (1.0 - smoothstep(0.0, 0.30, abs(e))) * nearSurf;
    col = mix(col, vec3(0.95, 0.45, 0.25), horizonWarm * 0.35);
    // the sun is an object in the sky, not a direction: sized in device px
    // so it reads at any zoom, occluded by the planet for free
    vec2 sp = vec2(cos(uSunPhi), sin(uSunPhi)) * (R * 1.45);
    float sd = length(xy - sp) * uZoom;
    col += vec3(1.0, 0.93, 0.78) * smoothstep(22.0, 14.0, sd);
    col += vec3(1.0, 0.72, 0.42) * 0.45 * smoothstep(170.0, 0.0, sd);
    return col;
  }

  float bayer(vec2 fc) {
    int[16] m = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
    return (float(m[(int(fc.y) % 4) * 4 + int(fc.x) % 4]) + 0.5) / 16.0;
  }

  vec3 applyPost(vec3 light) {
    light = pow(light, vec3(uGamma));
    if (uQuant > 0.5) {
      float d = 0.5 + (bayer(gl_FragCoord.xy) - 0.5) * uDither;
      light = floor(light * uQuant + d) / uQuant;
    }
    return uFloorV + (1.0 - uFloorV) * light;
  }

  void main() {
    vec2 fc = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
    vec2 d = (fc - 0.5 * uViewport) / uZoom;
    float ang = PI * 0.5 + uTh;
    float ca = cos(ang), sa = sin(ang);
    vec2 xy = uCamXY + mat2(ca, sa, -sa, ca) * d;
    float r = length(xy);
    float v = log(r / R) / LNS;
    float theta = atan(xy.y, xy.x);
    float e = cos(theta - uSunPhi); // sun elevation at this pixel's longitude
    vec3 col;
    if (v < -SKY) {
      col = skyCol(xy, r, e);
    } else if (v >= ROWS) {
      float pulse = 1.0 + 0.03 * sin(uTime / 400.0);
      col = vec3(1.0, 0.616, 0.271);
      if (r < CORE_R * 0.66) col = vec3(1.0, 0.769, 0.42);
      if (r < CORE_R * 0.32 * pulse) col = vec3(1.0, 0.941, 0.761);
    } else {
      float x = mod(theta / DTH - uWinU0, N);
      float y = v - uWinV0;
      if (x >= WC || y < 0.0 || y >= WR) {
        col = vec3(1.0, 0.0, 1.0); // unreachable while the window covers the screen
      } else {
        vec2 t = vec2(x / WC, y / WR) * BUF;
        vec4 s = texture(uBuf, (floor(t) + 0.5) / BUF); // raw nearest
        vec2 lt = (uChunky > 0.5 ? floor(vec2(x, y)) + 0.5 : vec2(x, y)) / vec2(WC, WR);
        vec4 L = texture(uLight, lt);
        vec3 light = applyPost(L.rgb + skyLightColor(e) * L.a);
        if (v < 0.0) {
          col = mix(skyCol(xy, r, e), s.rgb * light, s.a); // sky is self-luminous
        } else {
          col = mix(vec3(0.090, 0.075, 0.125), s.rgb, s.a) * light;
        }
      }
    }
    o = vec4(min(col, vec3(1.0)), 1.0);
  }`;

  const prog = compileProgram(gl, vs, fs);
  const loc = (name: string) => gl.getUniformLocation(prog, name);

  function draw(
    frame: CameraFrame,
    bufTex: WebGLTexture,
    light: WebGLTexture,
    s: WarpSettings,
    now: number,
  ): void {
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
    gl.uniform1f(loc("uSunPhi"), s.sunPhi);
    gl.uniform1f(loc("uChunky"), s.chunky);
    gl.uniform1f(loc("uFloorV"), s.floorV);
    gl.uniform1f(loc("uQuant"), s.quant);
    gl.uniform1f(loc("uDither"), s.dither);
    gl.uniform1f(loc("uGamma"), s.gamma);
    gl.uniform1i(loc("uBuf"), 0);
    gl.uniform1i(loc("uLight"), 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bufTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, light);
    gl.activeTexture(gl.TEXTURE0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return { draw };
}
