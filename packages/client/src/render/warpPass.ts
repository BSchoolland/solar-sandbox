import { perf } from "@game/shared";
import { SKY_ROWS, type CameraWindow } from "./cameraWindow";
import { compileProgram } from "./glx";
import { POST, SKY_LIGHT_GLSL } from "./lighting";
import type { CameraFrame, Projection } from "./projection";

// Pass 2: one fullscreen triangle; the fragment shader runs the inverse
// log-polar map per pixel (screen px -> world xy -> r, theta -> u, v) and
// samples the tile buffer raw-nearest. Sky, stars, the sun, and the core are
// procedural here — they have no tiles to sample.
//
// Lighting: the lightmap (see lighting.ts) is sampled bilinear in window
// space; its A channel is sky transmittance, converted to color per pixel by
// skyLightColor(sun elevation at this pixel's longitude). The sun is a real
// direction (uSunPhi), so day side, night side, and the terminator are
// analytic. The chosen post chain — gamma, quantize + bayer dither, darkness
// floor — is baked in as constants.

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
  uniform sampler2D uBuf, uLight;
  uniform vec2 uViewport;
  uniform float uZoom, uTh, uTime, uSunPhi;
  uniform vec2 uCamXY;
  uniform float uWinU0, uWinV0;
  out vec4 o;
  const float PI = 3.14159265358979;
  const float N = ${N}.0, DTH = ${DTH}, R = ${R}.0, LNS = float(${LNS});
  const float ROWS = ${ROWS}.0, SKY = ${SKY_ROWS}.0, CORE_R = float(${CORE_R});
  const float WC = ${win.WC}.0, WR = ${win.WR}.0;
  const vec2 BUF = vec2(${win.BW}.0, ${win.BH}.0);
  const float FLOOR = ${POST.darknessFloor.toFixed(3)}, LEVELS = ${POST.brightnessLevels.toFixed(1)};
  const float DITHER = ${POST.ditherStrength.toFixed(3)}, GAMMA = ${POST.gamma.toFixed(3)};
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  ${SKY_LIGHT_GLSL}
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
    // the sun is an object in the sky, sized in device px so it reads at any
    // zoom, occluded by the planet for free
    vec2 sp2 = vec2(cos(uSunPhi), sin(uSunPhi)) * (R * 1.45);
    float sd2 = length(xy - sp2) * uZoom;
    col += vec3(1.0, 0.93, 0.78) * smoothstep(22.0, 14.0, sd2);
    col += vec3(1.0, 0.72, 0.42) * 0.45 * smoothstep(170.0, 0.0, sd2);
    return col;
  }
  float bayer(vec2 fc) {
    int[16] m = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
    return (float(m[(int(fc.y) % 4) * 4 + int(fc.x) % 4]) + 0.5) / 16.0;
  }
  vec3 applyPost(vec3 light) {
    light = pow(light, vec3(GAMMA));
    float d = 0.5 + (bayer(gl_FragCoord.xy) - 0.5) * DITHER;
    light = floor(light * LEVELS + d) / LEVELS;
    return FLOOR + (1.0 - FLOOR) * light;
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
      // mod() puts every pixel's column relative to the window origin, so
      // the atan seam needs no special handling — the window is contiguous
      // in its own space even when it straddles theta = 0.
      float x = mod(theta / DTH - uWinU0, N);
      float y = v - uWinV0;
      if (x >= WC || y < 0.0 || y >= WR) {
        // unreachable while the window covers the screen — scream, don't
        // silently sample garbage
        col = vec3(1.0, 0.0, 1.0);
      } else {
        vec2 t = vec2(x / WC, y / WR) * BUF;
        vec4 s = texture(uBuf, (floor(t) + 0.5) / BUF); // raw nearest
        vec4 L = texture(uLight, vec2(x / WC, y / WR)); // bilinear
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

  function draw(frame: CameraFrame, bufTex: WebGLTexture, lightTex: WebGLTexture, sunPhi: number, now: number): void {
    perf.begin("warp");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(prog);
    gl.uniform2f(loc("uViewport"), canvas.width, canvas.height);
    gl.uniform1f(loc("uZoom"), frame.zoomDev);
    gl.uniform1f(loc("uTh"), frame.th);
    gl.uniform1f(loc("uTime"), now);
    gl.uniform1f(loc("uSunPhi"), sunPhi);
    gl.uniform2f(loc("uCamXY"), frame.x, frame.y);
    gl.uniform1f(loc("uWinU0"), win.u0);
    gl.uniform1f(loc("uWinV0"), win.v0);
    gl.uniform1i(loc("uBuf"), 0);
    gl.uniform1i(loc("uLight"), 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bufTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lightTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    perf.end("warp");
  }

  return { draw };
}

export type WarpPass = ReturnType<typeof createWarpPass>;
