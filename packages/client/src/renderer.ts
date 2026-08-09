import { hash2, ringRatio, type WorldState } from "@game/shared";
import type { GameAtlas, UVRect } from "./assets";

// The pipeline established by spikes/render-spike.html:
//   1. draw tiles axis-aligned into a flat tile-space texture (grid-locked layer)
//   2. one fragment-shader pass warps it to the screen (inverse log-polar)
//   3. dynamic entities draw at screen resolution on top (movement layer)
// World-anchored raw-nearest pixels; the camera counter-rotates, so texels near
// screen center stay axis-aligned. Currently buffers the whole planet — becomes
// a camera window when planets outgrow one texture.

const SKY_ROWS = 34; // buffered rows above the surface so airborne sprites exist
const R = 1000;      // surface radius in world units; arbitrary render-side scale

export interface Camera {
  u: number;
  v: number;
  zoom: number; // user zoom multiplier
}

export interface EntityDraw {
  u: number;
  v: number;
  widthTiles: number;
  heightTiles: number;
  sprite: UVRect;
  flipX: boolean;
}

export function createRenderer(canvas: HTMLCanvasElement, world: WorldState, atlas: GameAtlas) {
  const glMaybe = canvas.getContext("webgl2", { antialias: false });
  if (!glMaybe) throw new Error("WebGL2 not available");
  const gl = glMaybe;

  const N = world.config.columns;
  const ROWS = world.config.rows;
  const S = ringRatio(N);
  const LNS = Math.log(S);
  const DTH = (2 * Math.PI) / N;
  const CORE_R = R * Math.pow(S, ROWS);
  const TILE_PX = atlas.tilePx;
  const BW = N * TILE_PX;
  const BH = (ROWS + SKY_ROWS) * TILE_PX;
  const radAt = (v: number) => R * Math.pow(S, v);

  // ---------- shaders ----------
  const spriteVS = `#version 300 es
  layout(location=0) in vec2 aCorner;
  layout(location=1) in vec4 aPosSize;   // center u, center v, half w, half h (tiles)
  layout(location=2) in vec4 aUV;
  out vec2 vUV;
  void main() {
    vec2 p = aPosSize.xy + (aCorner - 0.5) * 2.0 * aPosSize.zw;
    p.y += ${SKY_ROWS}.0;
    vec2 ndc = p / vec2(${N}.0, ${ROWS + SKY_ROWS}.0) * 2.0 - 1.0;
    gl_Position = vec4(ndc, 0.0, 1.0);
    vUV = vec2(mix(aUV.x, aUV.z, aCorner.x), mix(aUV.y, aUV.w, aCorner.y));
  }`;

  const spriteFS = `#version 300 es
  precision mediump float;
  uniform sampler2D uAtlas;
  in vec2 vUV;
  out vec4 o;
  void main() {
    o = texture(uAtlas, vUV);
    if (o.a < 0.01) discard;
  }`;

  const fullscreenVS = `#version 300 es
  void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;

  const warpFS = `#version 300 es
  precision highp float;
  uniform sampler2D uBuf;
  uniform vec2 uViewport;
  uniform float uZoom, uTh, uTime;
  uniform vec2 uCamXY;
  out vec4 o;
  const float PI = 3.14159265358979;
  const float N = ${N}.0, DTH = ${DTH}, R = ${R}.0, LNS = float(${LNS});
  const float ROWS = ${ROWS}.0, SKY = ${SKY_ROWS}.0, CORE_R = float(${CORE_R});
  const vec2 BUF = vec2(${BW}.0, ${BH}.0);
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
      // u may be negative here — the buffer texture wraps horizontally
      // (REPEAT), which is what makes the atan seam invisible. If sampling
      // ever uses derivatives (fat-pixel AA), re-center u around the camera.
      float theta = atan(xy.y, xy.x);
      float u = theta / DTH;
      vec2 t = vec2(u / N, (v + SKY) / (ROWS + SKY)) * BUF;
      vec4 s = texture(uBuf, (floor(t) + 0.5) / BUF); // raw nearest
      vec3 base = v < 0.0 ? skyCol(xy, r) : vec3(0.090, 0.075, 0.125);
      col = mix(base, s.rgb, s.a);
    }
    o = vec4(col, 1.0);
  }`;

  const entityVS = `#version 300 es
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

  // ---------- GL setup ----------
  function compile(type: number, src: string): WebGLShader {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(`shader compile: ${gl.getShaderInfoLog(sh)}`);
    }
    return sh;
  }
  function program(vs: string, fs: string): WebGLProgram {
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`program link: ${gl.getProgramInfoLog(p)}`);
    }
    return p;
  }

  const progSprite = program(spriteVS, spriteFS);
  const progWarp = program(fullscreenVS, warpFS);
  const progEntity = program(entityVS, spriteFS);
  const loc = (p: WebGLProgram, name: string) => gl.getUniformLocation(p, name);

  const atlasTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const bufTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, bufTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, BW, BH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const bufFBO = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, bufFBO);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bufTex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // instanced tile quads
  const MAX_INST = ROWS * N;
  const FLOATS = 8;
  const inst = new Float32Array(MAX_INST * FLOATS);
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const quadVBO = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVBO);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const instVBO = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, instVBO);
  gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
  for (const l of [1, 2]) {
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, 4, gl.FLOAT, false, FLOATS * 4, (l - 1) * 16);
    gl.vertexAttribDivisor(l, 1);
  }
  gl.bindVertexArray(null);

  function resize(): void {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
  }
  addEventListener("resize", resize);
  resize();

  // ---------- passes ----------
  function drawTileBuffer(w: WorldState): void {
    let count = 0;
    for (let row = 0; row < ROWS; row++) {
      for (let c = 0; c < N; c++) {
        const id = w.tiles[row * N + c];
        if (id === 0) continue;
        const variants = atlas.blockVariants.get(id);
        if (!variants) throw new Error(`no sprite for block id ${id}`);
        const rect = variants[hash2(row, c) % variants.length];
        const o = count * FLOATS;
        inst[o] = c + 0.5;
        inst[o + 1] = row + 0.5;
        inst[o + 2] = 0.5;
        inst[o + 3] = 0.5;
        inst[o + 4] = rect[0];
        inst[o + 5] = rect[1];
        inst[o + 6] = rect[2];
        inst[o + 7] = rect[3];
        count++;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, bufFBO);
    gl.viewport(0, 0, BW, BH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(progSprite);
    gl.uniform1i(loc(progSprite, "uAtlas"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instVBO);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst.subarray(0, count * FLOATS));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  interface CameraFrame {
    th: number;
    x: number;
    y: number;
    zoomDev: number;
  }

  function drawWarp(cam: Camera, now: number): CameraFrame {
    const rp = radAt(cam.v);
    const th = cam.u * DTH;
    const tilePx = Math.min(innerWidth, innerHeight) / 13.5;
    const zoomDev = ((tilePx / (DTH * rp)) * cam.zoom * canvas.width) / innerWidth;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(progWarp);
    gl.uniform2f(loc(progWarp, "uViewport"), canvas.width, canvas.height);
    gl.uniform1f(loc(progWarp, "uZoom"), zoomDev);
    gl.uniform1f(loc(progWarp, "uTh"), th);
    gl.uniform1f(loc(progWarp, "uTime"), now);
    const x = Math.cos(th) * rp;
    const y = Math.sin(th) * rp;
    gl.uniform2f(loc(progWarp, "uCamXY"), x, y);
    gl.uniform1i(loc(progWarp, "uBuf"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bufTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { th, x, y, zoomDev };
  }

  // movement layer: continuous position, screen-pixel quantization, local tilt
  function drawEntity(cam: CameraFrame, e: EntityDraw): void {
    const re = radAt(e.v);
    const the = e.u * DTH;
    const a = -Math.PI / 2 - cam.th;
    const dx = Math.cos(the) * re - cam.x;
    const dy = Math.sin(the) * re - cam.y;
    const ex = canvas.width / 2 + (Math.cos(a) * dx - Math.sin(a) * dy) * cam.zoomDev;
    const ey = canvas.height / 2 + (Math.sin(a) * dx + Math.cos(a) * dy) * cam.zoomDev;
    const tilePxDev = cam.zoomDev * DTH * re;
    const [u0, v0, u1, v1] = e.sprite;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(progEntity);
    gl.uniform2f(loc(progEntity, "uViewport"), canvas.width, canvas.height);
    gl.uniform2f(loc(progEntity, "uCenter"), Math.round(ex), Math.round(ey));
    gl.uniform2f(
      loc(progEntity, "uHalf"),
      (e.widthTiles / 2) * tilePxDev,
      (e.heightTiles / 2) * tilePxDev,
    );
    gl.uniform1f(loc(progEntity, "uRot"), the - cam.th);
    gl.uniform4f(loc(progEntity, "uUVRect"), e.flipX ? u1 : u0, v0, e.flipX ? u0 : u1, v1);
    gl.uniform1i(loc(progEntity, "uAtlas"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  // the warp's forward map, run backward: client px -> tile coordinates
  function screenToWorld(cam: Camera, clientX: number, clientY: number): { u: number; v: number } {
    const rp = radAt(cam.v);
    const th = cam.u * DTH;
    const tilePx = Math.min(innerWidth, innerHeight) / 13.5;
    const zoomDev = ((tilePx / (DTH * rp)) * cam.zoom * canvas.width) / innerWidth;
    const dpr = canvas.width / innerWidth;
    const dx = (clientX * dpr - canvas.width / 2) / zoomDev;
    const dy = (clientY * dpr - canvas.height / 2) / zoomDev;
    const ang = Math.PI / 2 + th;
    const x = Math.cos(th) * rp + Math.cos(ang) * dx - Math.sin(ang) * dy;
    const y = Math.sin(th) * rp + Math.sin(ang) * dx + Math.cos(ang) * dy;
    const r = Math.hypot(x, y);
    const v = Math.log(r / R) / LNS;
    const theta = Math.atan2(y, x);
    const u = (((theta / DTH) % N) + N) % N; // into [0, N), like all positions
    return { u, v };
  }

  return {
    playerSprite: atlas.sprite("player"),
    cursorSprite: atlas.sprite("cursor"),
    screenToWorld,
    render(w: WorldState, cam: Camera, entities: EntityDraw[], now: number): void {
      drawTileBuffer(w);
      const frame = drawWarp(cam, now);
      for (const e of entities) drawEntity(frame, e);
    },
  };
}
