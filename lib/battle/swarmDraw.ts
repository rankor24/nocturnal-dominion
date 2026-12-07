import type { SwarmCrowd } from './swarm';
import type { Formation } from './formations';
import {
  MOONLIT_UNIT_FS,
  unitAtlasIndex,
  unitAtlasScale,
  uploadMoonlitAtlasTexture,
} from './unitAtlas';

/**
 * Drawing the mass free walk (lib/battle/swarm.ts, trial behind `motion=swarm`) straight from its
 * 1:1 per-soldier position arrays for lib/battle/mapBattleLayer.ts, with Moonlit Rim Phalanx sprites
 * (lib/battle/unitAtlas.ts).
 */

const MAX_BLOCKS = 192;

const VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_k;
uniform float u_dpr;
uniform float u_maxPt;
uniform float u_time;
uniform float u_tick;
uniform float u_frac;
uniform vec4 u_block[${MAX_BLOCKS}]; // size (m), height above ground (m), atlas index, screen facing sign
uniform highp sampler2D u_heights;
uniform vec4 u_hdim;                  // cols, rows, field width px, field height px (cols 0 = flat)
uniform float u_dim;
in float a_cx;
in float a_cy;
in float a_px;
in float a_py;
in float a_moved;
in float a_span;
in float a_alive;
in float a_blk;
in vec4 a_color;
flat out float v_tile;
flat out float v_facing;
flat out float v_ptSize;
out vec4 v_color;
float heightAt(vec2 p) {
  if (u_hdim.x < 1.0) return 0.0;
  vec2 f = clamp(p / u_hdim.zw * (u_hdim.xy - 1.0), vec2(0.0), u_hdim.xy - 1.001);
  ivec2 i = ivec2(floor(f));
  vec2 t = f - vec2(i);
  float a = texelFetch(u_heights, i, 0).r;
  float b = texelFetch(u_heights, i + ivec2(1, 0), 0).r;
  float c = texelFetch(u_heights, i + ivec2(0, 1), 0).r;
  float d = texelFetch(u_heights, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
float dotHash(uint n) {
  uint x = (n ^ 0x9e3779b9u) * 0x85ebca6bu;
  x ^= x >> 13u;
  x *= 0xc2b2ae35u;
  x ^= x >> 16u;
  return float(x) / 4294967296.0;
}
void main() {
  bool alive = a_alive > 0.5;
  float g = alive ? clamp((u_tick - a_moved + u_frac) / max(1.0, a_span), 0.0, 1.0) : 1.0;
  vec2 p = mix(vec2(a_px, a_py), vec2(a_cx, a_cy), g);
  vec4 blk = u_block[int(a_blk + 0.5)];
  float z = (alive ? blk.y : 0.28) + heightAt(p);
  float size = alive ? blk.x : blk.x * 0.9;
  gl_Position = u_matrix * vec4(p, z, 1.0);
  float dotPt = u_k * size / max(0.0001, gl_Position.w);
  float boost = mix(1.0, 2.35, smoothstep(4.2, 9.5, dotPt / max(1.0, u_dpr)));
  gl_PointSize = clamp(dotPt * boost, 1.5 * u_dpr, u_maxPt);
  v_ptSize = gl_PointSize;
  float h = dotHash(uint(gl_VertexID) * 53u + 7u);
  float frame = mod(floor(u_time * 4.5 + h * 6.2831853), 2.0);
  v_tile = alive ? (blk.z * 3.0 + frame) : (blk.z * 3.0 + 2.0);
  v_facing = blk.w;
  v_color = alive ? vec4(a_color.rgb * (0.88 + 0.20 * h), a_color.a) : vec4(a_color.rgb * u_dim, a_color.a);
}`;

const GPU_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_k;
uniform float u_dpr;
uniform float u_maxPt;
uniform float u_time;
uniform float u_tick;
uniform float u_frac;
uniform vec4 u_block[${MAX_BLOCKS}]; // size (m), height above ground (m), atlas index, screen facing sign
uniform highp sampler2D u_heights;
uniform vec4 u_hdim;                  // cols, rows, field width px, field height px (cols 0 = flat)
uniform float u_dim;
layout(location = 0) in vec4 a_posVel;
layout(location = 1) in vec4 a_prevState;
layout(location = 2) in float a_blk;
layout(location = 3) in vec4 a_color;
flat out float v_tile;
flat out float v_facing;
flat out float v_ptSize;
out vec4 v_color;
float heightAt(vec2 p) {
  if (u_hdim.x < 1.0) return 0.0;
  vec2 f = clamp(p / u_hdim.zw * (u_hdim.xy - 1.0), vec2(0.0), u_hdim.xy - 1.001);
  ivec2 i = ivec2(floor(f));
  vec2 t = f - vec2(i);
  float a = texelFetch(u_heights, i, 0).r;
  float b = texelFetch(u_heights, i + ivec2(1, 0), 0).r;
  float c = texelFetch(u_heights, i + ivec2(0, 1), 0).r;
  float d = texelFetch(u_heights, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
float dotHash(uint n) {
  uint x = (n ^ 0x9e3779b9u) * 0x85ebca6bu;
  x ^= x >> 13u;
  x *= 0xc2b2ae35u;
  x ^= x >> 16u;
  return float(x) / 4294967296.0;
}
void main() {
  bool alive = a_prevState.z > 0.5;
  float g = alive ? clamp(u_tick - a_prevState.w + u_frac, 0.0, 1.0) : 1.0;
  vec2 p = mix(a_prevState.xy, a_posVel.xy, g);
  vec4 blk = u_block[int(a_blk + 0.5)];
  float z = (alive ? blk.y : 0.28) + heightAt(p);
  float size = alive ? blk.x : blk.x * 0.9;
  gl_Position = u_matrix * vec4(p, z, 1.0);
  float dotPt = u_k * size / max(0.0001, gl_Position.w);
  float boost = mix(1.0, 2.35, smoothstep(4.2, 9.5, dotPt / max(1.0, u_dpr)));
  gl_PointSize = clamp(dotPt * boost, 1.5 * u_dpr, u_maxPt);
  v_ptSize = gl_PointSize;
  float h = dotHash(uint(gl_VertexID) * 53u + 7u);
  float frame = mod(floor(u_time * 4.5 + h * 6.2831853), 2.0);
  v_tile = alive ? (blk.z * 3.0 + frame) : (blk.z * 3.0 + 2.0);
  v_facing = blk.w;
  v_color = alive ? vec4(a_color.rgb * (0.88 + 0.20 * h), a_color.a) : vec4(a_color.rgb * u_dim, a_color.a);
}`;

const buildProgram = (gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram => {
  const prog = gl.createProgram()!;
  const shaders: WebGLShader[] = [];
  for (const [type, src] of [[gl.VERTEX_SHADER, vsSrc], [gl.FRAGMENT_SHADER, fsSrc]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      gl.deleteProgram(prog);
      throw new Error(`swarm draw shader: ${info}`);
    }
    gl.attachShader(prog, s);
    shaders.push(s);
  }
  gl.linkProgram(prog);
  for (const s of shaders) gl.deleteShader(s);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`swarm draw program: ${info}`);
  }
  return prog;
};

export interface SwarmDrawHeights {
  cols: number;
  rows: number;
  width: number;
  height: number;
  data: Float32Array;
}

export const createSwarmDraw = (gl: WebGL2RenderingContext) => {
  const prog = buildProgram(gl, VS, MOONLIT_UNIT_FS);
  const gpuProg = buildProgram(gl, GPU_VS, MOONLIT_UNIT_FS);
  const vao = gl.createVertexArray()!;
  const gpuVao = gl.createVertexArray()!;
  let lastGpuPosVel: WebGLBuffer | null = null;
  let lastGpuBlk: WebGLBuffer | null = null;
  const names = ['a_cx', 'a_cy', 'a_px', 'a_py', 'a_moved', 'a_span', 'a_alive', 'a_blk', 'a_color'] as const;
  const buf = {} as Record<(typeof names)[number], WebGLBuffer>;
  gl.bindVertexArray(vao);
  for (const n of names) {
    buf[n] = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf[n]);
    const loc = gl.getAttribLocation(prog, n);
    if (loc < 0) continue;
    gl.enableVertexAttribArray(loc);
    if (n === 'a_color') gl.vertexAttribPointer(loc, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    else if (n === 'a_moved') gl.vertexAttribPointer(loc, 1, gl.INT, false, 0, 0);
    else if (n === 'a_span' || n === 'a_alive') gl.vertexAttribPointer(loc, 1, gl.UNSIGNED_BYTE, false, 0, 0);
    else if (n === 'a_blk') gl.vertexAttribPointer(loc, 1, gl.UNSIGNED_SHORT, false, 0, 0);
    else gl.vertexAttribPointer(loc, 1, gl.FLOAT, false, 0, 0);
  }
  gl.bindVertexArray(null);

  const u = (n: string) => gl.getUniformLocation(prog, n);
  const U = {
    matrix: u('u_matrix'),
    k: u('u_k'),
    dpr: u('u_dpr'),
    maxPt: u('u_maxPt'),
    time: u('u_time'),
    tick: u('u_tick'),
    frac: u('u_frac'),
    block: u('u_block'),
    heights: u('u_heights'),
    hdim: u('u_hdim'),
    dim: u('u_dim'),
    atlas: u('u_atlas'),
  };
  const gu = (n: string) => gl.getUniformLocation(gpuProg, n);
  const GU = {
    matrix: gu('u_matrix'),
    k: gu('u_k'),
    dpr: gu('u_dpr'),
    maxPt: gu('u_maxPt'),
    time: gu('u_time'),
    tick: gu('u_tick'),
    frac: gu('u_frac'),
    block: gu('u_block'),
    heights: gu('u_heights'),
    hdim: gu('u_hdim'),
    dim: gu('u_dim'),
    atlas: gu('u_atlas'),
  };

  const tex = gl.createTexture()!;
  const atlasTex = uploadMoonlitAtlasTexture(gl);
  const maxPtRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
  const maxPt = Math.min(128.0, (maxPtRange && maxPtRange[1]) || 64.0);
  let texFor: SwarmDrawHeights | null = null;
  let staticFor: object | null = null;
  let uploadedTick = -1;
  let deadSeen = -1;
  const blockData = new Float32Array(MAX_BLOCKS * 4);

  const uploadStatic = (b: WebGLBuffer, data: ArrayBufferView) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  };

  const allocDynamic = (b: WebGLBuffer, data: ArrayBufferView) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  };

  const subDynamic = (b: WebGLBuffer, data: ArrayBufferView) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
  };

  return {
    /** Can this battle be drawn here (not too many blocks for the shader)? */
    fits: (forms: Formation[]) => forms.length <= MAX_BLOCKS,

    /**
     * Draw every man of `swarm`. `matrix`: field px (+ metres up) to clip space; `k`: pixels per metre at depth 1;
     * `mpp`: metres per field px. Returns the number of men drawn alive.
     */
    draw(
      swarm: SwarmCrowd,
      forms: Formation[],
      matrix: Float32Array,
      k: number,
      mpp: number,
      heights: SwarmDrawHeights | null,
      standM: number,
      flyM: number,
      deadDim: number,
    ): number {
      const d = swarm.drawState;
      if (!d) return 0;
      const S = d.S;
      const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
      const nowSec = performance.now() * 0.001;

      // Per block: dot size, height above ground, Moonlit atlas index, and screen facing sign.
      for (let b = 0; b < forms.length; b++) {
        const f = forms[b];
        const baseSize = Math.max(0.35, f.gap * mpp * 0.55, d.radius[b] * 1.6 * mpp);
        const scale = unitAtlasScale(f.defId);
        const screenFacingX = matrix[0] * f.fx + matrix[4] * f.fy;
        blockData[b * 4] = baseSize * (f.isFlying ? Math.max(1.5, scale) : scale);
        blockData[b * 4 + 1] = f.isFlying ? flyM : standM;
        blockData[b * 4 + 2] = unitAtlasIndex(f.defId);
        blockData[b * 4 + 3] = screenFacingX < 0 ? -1.0 : 1.0;
      }

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (heights && texFor !== heights) {
        texFor = heights;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, heights.cols, heights.rows, 0, gl.RED, gl.FLOAT, heights.data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }

      const gpuBufs = swarm.gpuDrawBuffers;
      if (gpuBufs) {
        gl.useProgram(gpuProg);
        gl.bindVertexArray(gpuVao);
        if (gpuBufs.posVel !== lastGpuPosVel) {
          lastGpuPosVel = gpuBufs.posVel;
          gl.bindBuffer(gl.ARRAY_BUFFER, gpuBufs.posVel);
          gl.enableVertexAttribArray(0);
          gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, gpuBufs.prevState);
          gl.enableVertexAttribArray(1);
          gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
        }
        if (gpuBufs.blk !== lastGpuBlk) {
          lastGpuBlk = gpuBufs.blk;
          gl.bindBuffer(gl.ARRAY_BUFFER, gpuBufs.blk);
          gl.enableVertexAttribArray(2);
          gl.vertexAttribPointer(2, 1, gl.UNSIGNED_SHORT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, gpuBufs.color);
          gl.enableVertexAttribArray(3);
          gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 0, 0);
        }
        gl.uniform4fv(GU.block, blockData);
        gl.uniformMatrix4fv(GU.matrix, false, matrix);
        gl.uniform1f(GU.k, k);
        gl.uniform1f(GU.dpr, dpr);
        gl.uniform1f(GU.maxPt, maxPt);
        gl.uniform1f(GU.time, nowSec);
        gl.uniform1f(GU.tick, d.tick);
        gl.uniform1f(GU.frac, d.frac);
        gl.uniform1f(GU.dim, deadDim);
        gl.uniform1i(GU.atlas, 2);
        gl.uniform1i(GU.heights, 0);
        gl.uniform4f(GU.hdim, heights ? heights.cols : 0, heights ? heights.rows : 0, heights ? heights.width : 1, heights ? heights.height : 1);
        if (gpuBufs.n > 0) gl.drawArrays(gl.POINTS, 0, gpuBufs.n);
        gl.bindVertexArray(null);
        return gpuBufs.n - d.dead;
      }

      gl.useProgram(prog);
      gl.bindVertexArray(vao);

      // Once per battle: colour and block of every man, and allocate dynamic per-soldier buffers.
      if (staticFor !== S) {
        staticFor = S;
        uploadedTick = -1;
        deadSeen = -1;
        if (S.n > 0) {
          uploadStatic(buf.a_color, new Uint8Array(d.colors.buffer, d.colors.byteOffset, S.n * 4));
          uploadStatic(buf.a_blk, S.blk);
          allocDynamic(buf.a_cx, S.x[S.cur]);
          allocDynamic(buf.a_cy, S.y[S.cur]);
          allocDynamic(buf.a_px, S.px);
          allocDynamic(buf.a_py, S.py);
          allocDynamic(buf.a_moved, S.movedAt);
          allocDynamic(buf.a_span, S.span);
          allocDynamic(buf.a_alive, S.alive);
          uploadedTick = d.tick;
          deadSeen = d.dead;
        }
      }

      // Once per battle step: where every man stands now and stood before his last move.
      if (S.n > 0 && uploadedTick !== d.tick) {
        uploadedTick = d.tick;
        subDynamic(buf.a_cx, S.x[S.cur]);
        subDynamic(buf.a_cy, S.y[S.cur]);
        subDynamic(buf.a_px, S.px);
        subDynamic(buf.a_py, S.py);
        subDynamic(buf.a_moved, S.movedAt);
        subDynamic(buf.a_span, S.span);
      }
      if (S.n > 0 && deadSeen !== d.dead) {
        deadSeen = d.dead;
        subDynamic(buf.a_alive, S.alive);
      }

      gl.uniform4fv(U.block, blockData);
      gl.uniformMatrix4fv(U.matrix, false, matrix);
      gl.uniform1f(U.k, k);
      gl.uniform1f(U.dpr, dpr);
      gl.uniform1f(U.maxPt, maxPt);
      gl.uniform1f(U.time, nowSec);
      gl.uniform1f(U.tick, d.tick);
      gl.uniform1f(U.frac, d.frac);
      gl.uniform1f(U.dim, deadDim);
      gl.uniform1i(U.atlas, 2);
      gl.uniform1i(U.heights, 0);
      gl.uniform4f(U.hdim, heights ? heights.cols : 0, heights ? heights.rows : 0, heights ? heights.width : 1, heights ? heights.height : 1);

      if (S.n > 0) gl.drawArrays(gl.POINTS, 0, S.n);
      gl.bindVertexArray(null);
      return S.n - d.dead;
    },

    dispose() {
      for (const b of Object.values(buf)) gl.deleteBuffer(b);
      gl.deleteVertexArray(vao);
      gl.deleteVertexArray(gpuVao);
      gl.deleteTexture(tex);
      gl.deleteTexture(atlasTex);
      gl.deleteProgram(prog);
      gl.deleteProgram(gpuProg);
    },
  };
};

export type SwarmDraw = ReturnType<typeof createSwarmDraw>;
