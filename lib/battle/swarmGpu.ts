/**
 * TRUE 1:1 GPU WebGL2 Transform Feedback + FBO Simulation Engine for the mass free walk.
 * Every individual soldier (up to 1M+) runs the exact physics of `lib/battle/swarmKernel.ts`
 * and `lib/battle/fluidField.ts` on the GPU, while preserving MapLibre's WebGL2 state.
 */

export const GPU_MAX_BLOCKS = 192;

export interface GpuBlockInputs {
  speed: Float64Array;
  hold: Float64Array;
  reach: Float64Array;
  state: Uint8Array;      // ST_ADV=0, ST_HOLD=1, ST_ENG=2, ST_ROUT=3
  fx: Float64Array;
  fy: Float64Array;
  shooter: Uint8Array;
  gap: Float64Array;
  area: Float32Array;
  weight: Float32Array;
  // For slotted/flying soldiers:
  anchorX: Float64Array;
  anchorY: Float64Array;
  files: Int32Array;
  gapY: Float64Array;
  // Previous centroids for numerically stable variance calculation:
  prevCx: Float64Array;
  prevCy: Float64Array;
  // Front-line death probabilities per tier (computed by CPU applyDeaths from previous tick's tier counts):
  killP4: Float32Array;
  killP3: Float32Array;
  killP2: Float32Array;
  killP1: Float32Array;
  killP0: Float32Array;
  meanWeight: number;
}

export interface GpuReadback {
  valid: boolean;
  tick: number;
  // Per-block (length B):
  cx: Float64Array;
  cy: Float64Array;
  alive: Float64Array;
  inRange: Int32Array;
  bx0: Float64Array;
  by0: Float64Array;
  bx1: Float64Array;
  by1: Float64Array;
  stdAlong: Float64Array;
  stdSide: Float64Array;
  meanAlong: Float64Array;
  meanSide: Float64Array;
  tier4: Float64Array;
  tier3: Float64Array;
  tier2: Float64Array;
  tier1: Float64Array;
  // Per block pair (length B * B):
  contactX: Float64Array;
  contactY: Float64Array;
  contactN: Float64Array;
  cmin: Float64Array; // Infinity when no contact
}

export interface GpuDrawBuffers {
  n: number;
  posVel: WebGLBuffer;     // vec4(x, y, vx, vy)
  prevState: WebGLBuffer;  // vec4(px, py, state, movedAt) where alive = state > 0.5
  blk: WebGLBuffer;        // Uint16Array(n)
  color: WebGLBuffer;      // Uint8Array(n * 4)
}

export interface GpuFluidNavReadback {
  team: 0 | 1;
  occ: Uint8Array;
  cong: Uint8Array;
}

export interface SwarmGpuInit {
  n: number;
  B: number;
  width: number;
  height: number;
  mPerPx: number;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  team: Uint8Array;
  alive: Uint8Array;
  slotted: Uint8Array;
  flying: Uint8Array;
  blk: Uint16Array;
  paceK: Float32Array;
  runK: Float32Array;
  slot: Int32Array;
  jx: Float32Array;
  jy: Float32Array;
  colors: Uint32Array;
  fineCell: number;
  fineCols: number;
  fineRows: number;
  navCell: number;
  navCols: number;
  navRows: number;
  navKind: Uint8Array;
  fluidCell: number;
  fluidCols: number;
  fluidRows: number;
  fluidShift: number;
  fluidKind: Uint8Array;
  fluidCellCap: number;
  fDist: [Float32Array, Float32Array];
  fDx: [Float32Array, Float32Array];
  fDy: [Float32Array, Float32Array];
}

interface SavedGlState {
  fb: WebGLFramebuffer | null;
  vp: Int32Array;
  scissorTest: boolean;
  blend: boolean;
  depthTest: boolean;
  depthMask: boolean;
  cullFace: boolean;
  activeTex: number;
  vao: WebGLVertexArrayObject | null;
  prog: WebGLProgram | null;
  arrayBuf: WebGLBuffer | null;
  unpackAlign: number;
  packAlign: number;
  unpackFlipY: boolean;
  unpackPremul: boolean;
  unpackRowLength: number;
  unpackSkipRows: number;
  unpackSkipPixels: number;
}

const resetUnpackState = (gl: WebGL2RenderingContext, align = 1) => {
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, align);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
};

const saveGlState = (gl: WebGL2RenderingContext): SavedGlState => ({
  fb: gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null,
  vp: gl.getParameter(gl.VIEWPORT) as Int32Array,
  scissorTest: gl.isEnabled(gl.SCISSOR_TEST),
  blend: gl.isEnabled(gl.BLEND),
  depthTest: gl.isEnabled(gl.DEPTH_TEST),
  depthMask: gl.getParameter(gl.DEPTH_WRITEMASK) as boolean,
  cullFace: gl.isEnabled(gl.CULL_FACE),
  activeTex: gl.getParameter(gl.ACTIVE_TEXTURE) as number,
  vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null,
  prog: gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null,
  arrayBuf: gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null,
  unpackAlign: gl.getParameter(gl.UNPACK_ALIGNMENT) as number,
  packAlign: gl.getParameter(gl.PACK_ALIGNMENT) as number,
  unpackFlipY: Boolean(gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL)),
  unpackPremul: Boolean(gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL)),
  unpackRowLength: gl.getParameter(gl.UNPACK_ROW_LENGTH) as number,
  unpackSkipRows: gl.getParameter(gl.UNPACK_SKIP_ROWS) as number,
  unpackSkipPixels: gl.getParameter(gl.UNPACK_SKIP_PIXELS) as number,
});

const resetGlState = (gl: WebGL2RenderingContext) => {
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.disable(gl.RASTERIZER_DISCARD);
  gl.blendEquation(gl.FUNC_ADD);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.colorMask(true, true, true, true);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(true);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.CULL_FACE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindVertexArray(null);
  gl.useProgram(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
};
const restoreGlState = (gl: WebGL2RenderingContext, s: SavedGlState) => {
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.disable(gl.RASTERIZER_DISCARD);
  gl.blendEquation(gl.FUNC_ADD);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.colorMask(true, true, true, true);
  gl.depthFunc(gl.LEQUAL);
  gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
  gl.viewport(s.vp[0], s.vp[1], s.vp[2], s.vp[3]);
  if (s.scissorTest) gl.enable(gl.SCISSOR_TEST);
  else gl.disable(gl.SCISSOR_TEST);
  if (s.blend) gl.enable(gl.BLEND);
  else gl.disable(gl.BLEND);
  if (s.depthTest) gl.enable(gl.DEPTH_TEST);
  else gl.disable(gl.DEPTH_TEST);
  gl.depthMask(s.depthMask);
  if (s.cullFace) gl.enable(gl.CULL_FACE);
  else gl.disable(gl.CULL_FACE);
  gl.activeTexture(s.activeTex);
  gl.bindVertexArray(s.vao);
  gl.useProgram(s.prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, s.arrayBuf);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, s.unpackAlign);
  gl.pixelStorei(gl.PACK_ALIGNMENT, s.packAlign);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, s.unpackFlipY ? 1 : 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, s.unpackPremul ? 1 : 0);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, s.unpackRowLength);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, s.unpackSkipRows);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, s.unpackSkipPixels);
};

const compileProgram = (
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
  tfVaryings?: string[],
): WebGLProgram | null => {
  const prog = gl.createProgram();
  if (!prog) return null;
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    gl.deleteProgram(prog);
    return null;
  }
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    console.warn('SwarmGpu VS error:', gl.getShaderInfoLog(vs));
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(prog);
    return null;
  }
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    console.warn('SwarmGpu FS error:', gl.getShaderInfoLog(fs));
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(prog);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  if (tfVaryings) {
    gl.transformFeedbackVaryings(prog, tfVaryings, gl.SEPARATE_ATTRIBS);
  }
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('SwarmGpu link error:', gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
};

const createTex2D = (
  gl: WebGL2RenderingContext,
  internalFormat: number,
  w: number,
  h: number,
  format: number,
  type: number,
  data: ArrayBufferView | null = null,
): WebGLTexture | null => {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, data);
  return tex;
};

// ---------------- Shaders ----------------

const QUAD_VS = `#version 300 es
precision highp float;
void main() {
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  gl_Position = vec4(x, y, 0.0, 1.0);
}`;

const FINE_DENSITY_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posVel;
layout(location = 1) in vec4 a_prevState;
layout(location = 2) in vec4 a_meta; // team, slotted, flying, blk
uniform float u_invFineCell;
uniform int u_fineCols;
uniform int u_fineRows;
flat out float v_team;
void main() {
  if (a_prevState.z < 0.5 || a_meta.z > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_team = 0.0;
    return;
  }
  int fx = clamp(int(floor(a_posVel.x * u_invFineCell)), 0, u_fineCols - 1);
  int fy = clamp(int(floor(a_posVel.y * u_invFineCell)), 0, u_fineRows - 1);
  gl_Position = vec4(
    ((float(fx) + 0.5) / float(u_fineCols)) * 2.0 - 1.0,
    ((float(fy) + 0.5) / float(u_fineRows)) * 2.0 - 1.0,
    0.0,
    1.0
  );
  gl_PointSize = 1.0;
  v_team = a_meta.x;
}`;

const FINE_DENSITY_FS = `#version 300 es
precision highp float;
flat in float v_team;
out vec4 outColor;
void main() {
  outColor = v_team < 0.5 ? vec4(1.0, 0.0, 0.0, 0.0) : vec4(0.0, 1.0, 0.0, 0.0);
}`;

const FINE_REP_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posVel;
layout(location = 1) in vec4 a_prevState;
layout(location = 2) in vec4 a_meta;
uniform float u_invFineCell;
uniform int u_fineCols;
uniform int u_fineRows;
flat out vec4 v_rep;
void main() {
  if (a_prevState.z < 0.5 || a_meta.z > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_rep = vec4(-1.0);
    return;
  }
  int fx = clamp(int(floor(a_posVel.x * u_invFineCell)), 0, u_fineCols - 1);
  int fy = clamp(int(floor(a_posVel.y * u_invFineCell)), 0, u_fineRows - 1);
  int t = a_meta.x < 0.5 ? 0 : 1;
  int px = t * u_fineCols + fx;
  gl_Position = vec4(
    ((float(px) + 0.5) / float(2 * u_fineCols)) * 2.0 - 1.0,
    ((float(fy) + 0.5) / float(u_fineRows)) * 2.0 - 1.0,
    0.0,
    1.0
  );
  gl_PointSize = 1.0;
  v_rep = vec4(a_posVel.x, a_posVel.y, a_meta.w, float(gl_VertexID));
}`;

const PASS_VEC4_FS = `#version 300 es
precision highp float;
flat in vec4 v_rep;
out vec4 outColor;
void main() {
  outColor = v_rep;
}`;

const FLUID_RAW_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posVel;
layout(location = 1) in vec4 a_prevState;
layout(location = 2) in vec4 a_meta;
uniform highp sampler2D u_blockTex;
uniform float u_invNavCell;
uniform int u_navCols;
uniform int u_navRows;
uniform int u_fluidCols;
uniform int u_fluidRows;
uniform int u_fluidShift;
flat out vec4 v_splat;
void main() {
  if (a_prevState.z < 0.5 || a_meta.z > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_splat = vec4(0.0);
    return;
  }
  int ncx = clamp(int(floor(a_posVel.x * u_invNavCell)), 0, u_navCols - 1);
  int ncy = clamp(int(floor(a_posVel.y * u_invNavCell)), 0, u_navRows - 1);
  int flx = min(u_fluidCols - 1, ncx >> u_fluidShift);
  int fly = min(u_fluidRows - 1, ncy >> u_fluidShift);
  int t = a_meta.x < 0.5 ? 0 : 1;
  int blk = int(a_meta.w + 0.5);
  vec4 row3 = texelFetch(u_blockTex, ivec2(blk, 3), 0);
  vec4 row5 = texelFetch(u_blockTex, ivec2(blk, 5), 0);
  float w = row5.y;
  int px = t * u_fluidCols + flx;
  gl_Position = vec4(
    ((float(px) + 0.5) / float(2 * u_fluidCols)) * 2.0 - 1.0,
    ((float(fly) + 0.5) / float(u_fluidRows)) * 2.0 - 1.0,
    0.0,
    1.0
  );
  gl_PointSize = 1.0;
  v_splat = vec4(w, row3.z * w, row3.w * w, 0.0);
}`;

const FLUID_RAW_FS = `#version 300 es
precision highp float;
flat in vec4 v_splat;
out vec4 outColor;
void main() {
  outColor = v_splat;
}`;

const FLUID_BLUR_H_FS = `#version 300 es
precision highp float;
precision highp usampler2D;
uniform sampler2D u_fluidRaw;
uniform usampler2D u_fluidKind;
uniform int u_fluidCols;
uniform float u_invCap;
layout(location = 0) out vec4 outA;
layout(location = 1) out vec4 outB;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (texelFetch(u_fluidKind, p, 0).r >= 3u) {
    outA = vec4(0.0);
    outB = vec4(0.0);
    return;
  }
  bool okL1 = p.x > 0 && texelFetch(u_fluidKind, p - ivec2(1, 0), 0).r < 3u;
  bool okL2 = okL1 && p.x > 1 && texelFetch(u_fluidKind, p - ivec2(2, 0), 0).r < 3u;
  bool okR1 = p.x + 1 < u_fluidCols && texelFetch(u_fluidKind, p + ivec2(1, 0), 0).r < 3u;
  bool okR2 = okR1 && p.x + 2 < u_fluidCols && texelFetch(u_fluidKind, p + ivec2(2, 0), 0).r < 3u;
  int xL1 = okL1 ? p.x - 1 : p.x;
  int xL2 = okL2 ? p.x - 2 : xL1;
  int xR1 = okR1 ? p.x + 1 : p.x;
  int xR2 = okR2 ? p.x + 2 : xR1;

  vec2 r0 = 0.1 * texelFetch(u_fluidRaw, ivec2(xL2, p.y), 0).gb
          + 0.2 * texelFetch(u_fluidRaw, ivec2(xL1, p.y), 0).gb
          + 0.4 * texelFetch(u_fluidRaw, p, 0).gb
          + 0.2 * texelFetch(u_fluidRaw, ivec2(xR1, p.y), 0).gb
          + 0.1 * texelFetch(u_fluidRaw, ivec2(xR2, p.y), 0).gb;
  vec2 r1 = 0.1 * texelFetch(u_fluidRaw, ivec2(u_fluidCols + xL2, p.y), 0).gb
          + 0.2 * texelFetch(u_fluidRaw, ivec2(u_fluidCols + xL1, p.y), 0).gb
          + 0.4 * texelFetch(u_fluidRaw, ivec2(u_fluidCols + p.x, p.y), 0).gb
          + 0.2 * texelFetch(u_fluidRaw, ivec2(u_fluidCols + xR1, p.y), 0).gb
          + 0.1 * texelFetch(u_fluidRaw, ivec2(u_fluidCols + xR2, p.y), 0).gb;
  outA = vec4(r0.x * u_invCap, r1.x * u_invCap, 0.0, 0.0);
  outB = vec4(r0.y * u_invCap, r1.y * u_invCap, 0.0, 0.0);
}`;

const FLUID_BLUR_V_FS = `#version 300 es
precision highp float;
precision highp usampler2D;
uniform sampler2D u_fluidTmpA;
uniform sampler2D u_fluidTmpB;
uniform usampler2D u_fluidKind;
uniform int u_fluidRows;
layout(location = 0) out vec4 outRho;
layout(location = 1) out vec4 outPres;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (texelFetch(u_fluidKind, p, 0).r >= 3u) {
    outRho = vec4(0.0);
    outPres = vec4(0.0);
    return;
  }
  bool okU1 = p.y > 0 && texelFetch(u_fluidKind, p - ivec2(0, 1), 0).r < 3u;
  bool okU2 = okU1 && p.y > 1 && texelFetch(u_fluidKind, p - ivec2(0, 2), 0).r < 3u;
  bool okD1 = p.y + 1 < u_fluidRows && texelFetch(u_fluidKind, p + ivec2(0, 1), 0).r < 3u;
  bool okD2 = okD1 && p.y + 2 < u_fluidRows && texelFetch(u_fluidKind, p + ivec2(0, 2), 0).r < 3u;
  int yU1 = okU1 ? p.y - 1 : p.y;
  int yU2 = okU2 ? p.y - 2 : yU1;
  int yD1 = okD1 ? p.y + 1 : p.y;
  int yD2 = okD2 ? p.y + 2 : yD1;

  vec2 rho = 0.1 * texelFetch(u_fluidTmpA, ivec2(p.x, yU2), 0).rg
           + 0.2 * texelFetch(u_fluidTmpA, ivec2(p.x, yU1), 0).rg
           + 0.4 * texelFetch(u_fluidTmpA, p, 0).rg
           + 0.2 * texelFetch(u_fluidTmpA, ivec2(p.x, yD1), 0).rg
           + 0.1 * texelFetch(u_fluidTmpA, ivec2(p.x, yD2), 0).rg;
  vec2 pres = 0.1 * texelFetch(u_fluidTmpB, ivec2(p.x, yU2), 0).rg
            + 0.2 * texelFetch(u_fluidTmpB, ivec2(p.x, yU1), 0).rg
            + 0.4 * texelFetch(u_fluidTmpB, p, 0).rg
            + 0.2 * texelFetch(u_fluidTmpB, ivec2(p.x, yD1), 0).rg
            + 0.1 * texelFetch(u_fluidTmpB, ivec2(p.x, yD2), 0).rg;
  outRho = vec4(rho, 0.0, 0.0);
  outPres = vec4(pres, 0.0, 0.0);
}`;

const FLUID_SOLVE_FS = `#version 300 es
precision highp float;
precision highp usampler2D;
uniform sampler2D u_fluidRaw;
uniform sampler2D u_fluidRho;
uniform sampler2D u_fluidPres;
uniform usampler2D u_fluidKind;
uniform int u_fluidCols;
uniform int u_fluidRows;
uniform float u_meanWeight;
layout(location = 0) out vec4 outGrad;
layout(location = 1) out vec4 outClash;
layout(location = 2) out vec4 outFlags;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 rhoC = texelFetch(u_fluidRho, p, 0).rg;
  float r0 = rhoC.r;
  float r1 = rhoC.g;
  float cong0 = r0 > 0.45 ? (r0 >= 2.0 ? 14.0 : floor((r0 - 0.45) * 9.0 + 0.5)) : 0.0;
  float cong1 = r1 > 0.45 ? (r1 >= 2.0 ? 14.0 : floor((r1 - 0.45) * 9.0 + 0.5)) : 0.0;

  if (texelFetch(u_fluidKind, p, 0).r >= 3u) {
    outGrad = vec4(0.0);
    outClash = vec4(0.0);
    outFlags = vec4(0.0, 0.0, cong0, cong1);
    return;
  }

  float p0C = r0 > 0.85 ? r0 - 0.85 : 0.0;
  float p1C = r1 > 0.85 ? r1 - 0.85 : 0.0;

  bool openL = p.x > 0 && texelFetch(u_fluidKind, p - ivec2(1, 0), 0).r < 3u;
  bool openR = p.x + 1 < u_fluidCols && texelFetch(u_fluidKind, p + ivec2(1, 0), 0).r < 3u;
  bool openU = p.y > 0 && texelFetch(u_fluidKind, p - ivec2(0, 1), 0).r < 3u;
  bool openD = p.y + 1 < u_fluidRows && texelFetch(u_fluidKind, p + ivec2(0, 1), 0).r < 3u;

  vec2 rhoL = openL ? texelFetch(u_fluidRho, p - ivec2(1, 0), 0).rg : rhoC;
  vec2 rhoR = openR ? texelFetch(u_fluidRho, p + ivec2(1, 0), 0).rg : rhoC;
  vec2 rhoU = openU ? texelFetch(u_fluidRho, p - ivec2(0, 1), 0).rg : rhoC;
  vec2 rhoD = openD ? texelFetch(u_fluidRho, p + ivec2(0, 1), 0).rg : rhoC;

  float p0L = openL ? max(0.0, rhoL.r - 0.85) : p0C;
  float p0R = openR ? max(0.0, rhoR.r - 0.85) : p0C;
  float p0U = openU ? max(0.0, rhoU.r - 0.85) : p0C;
  float p0D = openD ? max(0.0, rhoD.r - 0.85) : p0C;

  float p1L = openL ? max(0.0, rhoL.g - 0.85) : p1C;
  float p1R = openR ? max(0.0, rhoR.g - 0.85) : p1C;
  float p1U = openU ? max(0.0, rhoU.g - 0.85) : p1C;
  float p1D = openD ? max(0.0, rhoD.g - 0.85) : p1C;

  outGrad = vec4(-(p0R - p0L) * 0.5, -(p0D - p0U) * 0.5, -(p1R - p1L) * 0.5, -(p1D - p1U) * 0.5);

  float enemyNear0 = 0.0;
  float enemyNear1 = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    int yy = p.y + dy;
    if (yy < 0 || yy >= u_fluidRows) continue;
    for (int dx = -1; dx <= 1; dx++) {
      int xx = p.x + dx;
      if (xx < 0 || xx >= u_fluidCols) continue;
      if (texelFetch(u_fluidKind, ivec2(xx, yy), 0).r >= 3u) continue;
      if (texelFetch(u_fluidRaw, ivec2(u_fluidCols + xx, yy), 0).r > 0.5) enemyNear0 = 1.0;
      if (texelFetch(u_fluidRaw, ivec2(xx, yy), 0).r > 0.5) enemyNear1 = 1.0;
    }
  }

  if (enemyNear0 < 0.5 && enemyNear1 < 0.5) {
    outClash = vec4(0.0);
    outFlags = vec4(0.0, 0.0, cong0, cong1);
    return;
  }

  vec2 presC = texelFetch(u_fluidPres, p, 0).rg;
  float p0 = presC.r;
  float p1 = presC.g;
  float presFloor = 0.25 * u_meanWeight;
  float invMean = 1.0 / max(0.1, u_meanWeight);
  float a = (p0 - p1) / (p0 + p1 + presFloor);

  float cnt0C = texelFetch(u_fluidRaw, p, 0).r;
  float cnt1C = texelFetch(u_fluidRaw, ivec2(u_fluidCols + p.x, p.y), 0).r;
  bool activeCell = (enemyNear0 > 0.5 && enemyNear1 > 0.5)
                 || (cnt0C > 0.5 && enemyNear0 > 0.5)
                 || (cnt1C > 0.5 && enemyNear1 > 0.5);
  float cl = (activeCell && p0 > 0.0 && p1 > 0.0) ? min(p0, p1) * invMean : 0.0;

  float dC = p0 - p1;
  vec2 presL = openL ? texelFetch(u_fluidPres, p - ivec2(1, 0), 0).rg : presC;
  vec2 presR = openR ? texelFetch(u_fluidPres, p + ivec2(1, 0), 0).rg : presC;
  vec2 presU = openU ? texelFetch(u_fluidPres, p - ivec2(0, 1), 0).rg : presC;
  vec2 presD = openD ? texelFetch(u_fluidPres, p + ivec2(0, 1), 0).rg : presC;
  float dL = openL ? presL.r - presL.g : dC;
  float dR = openR ? presR.r - presR.g : dC;
  float dU = openU ? presU.r - presU.g : dC;
  float dD = openD ? presD.r - presD.g : dC;

  float gx = -(dR - dL) * 0.5;
  float gy = -(dD - dU) * 0.5;
  float len2 = gx * gx + gy * gy;
  float nx = 0.0, ny = 0.0;
  if (len2 > 1e-8) {
    float invLen = inversesqrt(len2);
    nx = gx * invLen;
    ny = gy * invLen;
  }
  outClash = vec4(cl, a, nx, ny);
  outFlags = vec4(enemyNear0, enemyNear1, cong0, cong1);
}`;

const WALK_TF_VS = `#version 300 es
precision highp float;
precision highp usampler2D;

layout(location = 0) in vec4 a_posVel;    // x, y, vx, vy
layout(location = 1) in vec4 a_prevState; // px, py, state, movedAt
layout(location = 2) in vec4 a_meta;      // team, slotted, flying, blk
layout(location = 3) in vec4 a_props;     // paceK, runK, slot, 0
layout(location = 4) in vec2 a_jitter;    // jx, jy

uniform highp sampler2D u_blockTex;   // GPU_MAX_BLOCKS x 8 RGBA32F
uniform usampler2D u_navKind;
uniform highp sampler2D u_route0;
uniform highp sampler2D u_route1;
uniform sampler2D u_fineDensity;
uniform highp sampler2D u_fineRep;
uniform highp sampler2D u_fluidGrad;
uniform highp sampler2D u_fluidClash;
uniform highp sampler2D u_fluidFlags;

uniform int u_tick;
uniform float u_ms;
uniform float u_mPerPx;
uniform vec2 u_fieldOk;
uniform float u_fineCell;
uniform float u_invFineCell;
uniform float u_fineDensityScale;
uniform int u_fineCols;
uniform int u_fineRows;
uniform float u_navCell;
uniform float u_invNavCell;
uniform int u_navCols;
uniform int u_navRows;
uniform int u_fluidCols;
uniform int u_fluidRows;
uniform int u_fluidShift;

out vec4 outPosVel;
out vec4 outPrevState;
out vec4 outContact;

float dotHash(uint n) {
  uint x = (n ^ 0x9e3779b9u) * 0x85ebca6bu;
  x ^= x >> 13u;
  x *= 0xc2b2ae35u;
  x ^= x >> 16u;
  return float(x) / 4294967296.0;
}

bool blockedAt(float x, float y) {
  int bx = int(floor(x * u_invNavCell));
  int by = int(floor(y * u_invNavCell));
  if (bx < 0 || by < 0 || bx >= u_navCols || by >= u_navRows) return false;
  return texelFetch(u_navKind, ivec2(bx, by), 0).r >= 3u;
}

float sampleOwnDensity(int x, int y, int t) {
  if (x < 0 || y < 0 || x >= u_fineCols || y >= u_fineRows) return 0.0;
  vec2 d = texelFetch(u_fineDensity, ivec2(x, y), 0).rg;
  return t == 0 ? d.r : d.g;
}

void main() {
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  float px = a_posVel.x;
  float py = a_posVel.y;
  float vx = a_posVel.z;
  float vy = a_posVel.w;

  bool alive = a_prevState.z > 0.5;
  if (!alive) {
    outPosVel = vec4(px, py, 0.0, 0.0);
    outPrevState = vec4(px, py, 0.0, a_prevState.w);
    outContact = vec4(0.0);
    return;
  }

  int blk = int(a_meta.w + 0.5);
  vec4 bRow0 = texelFetch(u_blockTex, ivec2(blk, 0), 0); // speed, hold, reach, state
  vec4 bRow1 = texelFetch(u_blockTex, ivec2(blk, 1), 0); // fx, fy, gap, shooter
  vec4 bRow2 = texelFetch(u_blockTex, ivec2(blk, 2), 0); // anchorX, anchorY, files, gapY
  vec4 bRow4 = texelFetch(u_blockTex, ivec2(blk, 4), 0); // killP4, killP3, killP2, killP1
  vec4 bRow5 = texelFetch(u_blockTex, ivec2(blk, 5), 0); // killP0, 0, 0, 0

  float speed = bRow0.x;
  float hold = bRow0.y;
  float bReach = bRow0.z;
  int st = int(bRow0.w + 0.5);
  float fx = bRow1.x;
  float fy = bRow1.y;
  float gap = bRow1.z;
  bool shooter = bRow1.w > 0.5;

  // Front-line death check from previous tick's front tier
  float prevFront = mod(floor(a_prevState.z + 0.5), 8.0) - 1.0;
  float kp = prevFront >= 3.5 ? bRow4.x
           : prevFront >= 2.5 ? bRow4.y
           : prevFront >= 1.5 ? bRow4.z
           : prevFront >= 0.5 ? bRow4.w
           : bRow5.x;
  if (kp > 0.0) {
    float h = dotHash(uint(gl_VertexID) * 7919u + uint(blk) * 104729u + uint(u_tick) * 31337u);
    if (h < kp) {
      float dx = px + (dotHash(uint(gl_VertexID) * 5u + 1u) - 0.5) * gap * 0.7;
      float dy = py + (dotHash(uint(gl_VertexID) * 5u + 2u) - 0.5) * gap * 0.7;
      if (blockedAt(dx, dy)) {
        dx = px;
        dy = py;
      }
      outPosVel = vec4(dx, dy, 0.0, 0.0);
      outPrevState = vec4(dx, dy, 0.0, float(u_tick));
      outContact = vec4(0.0);
      return;
    }
  }

  // Slotted / flying soldiers follow formation slot
  if (a_meta.y > 0.5) {
    float slot = a_props.z;
    float files = max(1.0, bRow2.z);
    float lateral = (mod(slot, files) - (files - 1.0) * 0.5) * gap;
    float back = floor(slot / files) * bRow2.w;
    float sx = bRow2.x - fy * lateral - fx * back;
    float sy = bRow2.y + fx * lateral - fy * back;
    float tx = sx + a_jitter.x * 0.3 - px;
    float ty = sy + a_jitter.y * 0.3 - py;
    float d = length(vec2(tx, ty));
    float svx = 0.0, svy = 0.0;
    if (d > 1e-6) {
      float v = min(speed * 2.2, d / 300.0);
      svx = (tx / d) * v;
      svy = (ty / d) * v;
    }
    float qx = px + svx * u_ms;
    float qy = py + svy * u_ms;
    outPosVel = vec4(qx, qy, svx, svy);
    outPrevState = vec4(px, py, 1.0, float(u_tick));
    outContact = vec4(0.0);
    return;
  }

  // Ground soldier: exact kWalk port
  int t = a_meta.x < 0.5 ? 0 : 1;
  float pace = speed * a_props.x;
  int ncx = clamp(int(floor(px * u_invNavCell)), 0, u_navCols - 1);
  int ncy = clamp(int(floor(py * u_invNavCell)), 0, u_navRows - 1);
  uint gk = texelFetch(u_navKind, ivec2(ncx, ncy), 0).r;

  // Route map bilinear 4-tap
  float fd = 1e9, dirx = 0.0, diry = 0.0;
  bool hasField = (t == 0) ? (u_fieldOk.x > 0.5) : (u_fieldOk.y > 0.5);
  if (hasField) {
    float rgx = px * u_invNavCell - 0.5;
    float rgy = py * u_invNavCell - 0.5;
    int rx0 = int(floor(rgx)), ry0 = int(floor(rgy));
    float rtx = rgx - float(rx0), rty = rgy - float(ry0);
    float sx = 0.0, sy = 0.0, sd = 0.0, sw = 0.0;
    for (int q = 0; q < 4; q++) {
      int rcx = rx0 + (q & 1);
      int rcy = ry0 + (q >> 1);
      if (rcx < 0 || rcy < 0 || rcx >= u_navCols || rcy >= u_navRows) continue;
      if (texelFetch(u_navKind, ivec2(rcx, rcy), 0).r >= 3u) continue;
      vec4 rs = (t == 0) ? texelFetch(u_route0, ivec2(rcx, rcy), 0) : texelFetch(u_route1, ivec2(rcx, rcy), 0);
      if (rs.r >= 1e8) continue;
      float wgt = ((q & 1) != 0 ? rtx : 1.0 - rtx) * ((q >> 1) != 0 ? rty : 1.0 - rty) + 1e-6;
      sx += rs.g * wgt;
      sy += rs.b * wgt;
      sd += rs.r * wgt;
      sw += wgt;
    }
    if (sw > 0.0) {
      fd = sd / sw;
      float l = length(vec2(sx, sy));
      if (l > 1e-9) {
        dirx = sx / l;
        diry = sy / l;
      }
    }
  }

  int flx = min(u_fluidCols - 1, ncx >> u_fluidShift);
  int fly = min(u_fluidRows - 1, ncy >> u_fluidShift);
  vec4 fGrad = texelFetch(u_fluidGrad, ivec2(flx, fly), 0);
  vec4 fClash = texelFetch(u_fluidClash, ivec2(flx, fly), 0);
  vec4 fFlags = texelFetch(u_fluidFlags, ivec2(flx, fly), 0);

  float cl = fClash.r;
  float enemyAdj = (t == 0) ? fFlags.r : fFlags.g;
  float sign = (t == 0) ? 1.0 : -1.0;
  float adv = fClash.g * sign;
  float cnx = fClash.b * sign;
  float cny = fClash.a * sign;

  float reach = hold * 2.5;
  int cx = clamp(int(floor(px * u_invFineCell)), 0, u_fineCols - 1);
  int cy = clamp(int(floor(py * u_invFineCell)), 0, u_fineRows - 1);
  int enemyOff = (1 - t) * u_fineCols;
  int ownOff = t * u_fineCols;

  bool nearFound = false;
  float nd2 = 1e20;
  vec2 nearPos = vec2(0.0);
  float eBlk = -1.0;
  float front = 0.0;
  vec4 contact = vec4(0.0);

  if (st != 3 && (!hasField || (enemyAdj > 0.5 && fd * u_navCell * 0.85 <= reach + u_fineCell))) {
    int r = clamp(int(ceil(reach * u_invFineCell)), 1, 2);
    for (int ring = 0; ring <= 2; ring++) {
      if (ring > r) break;
      float rLim = float(ring - 1) * u_fineCell;
      if (nearFound && ring > 0 && nd2 <= rLim * rLim) break;
      int y0 = cy - ring, y1 = cy + ring, x0 = cx - ring, x1 = cx + ring;
      int yy0 = max(0, y0), yy1 = min(u_fineRows - 1, y1);
      int xx0 = max(0, x0), xx1 = min(u_fineCols - 1, x1);
      for (int yy = yy0; yy <= yy1; yy++) {
        bool full = (yy == y0 || yy == y1);
        if (full) {
          for (int xx = xx0; xx <= xx1; xx++) {
            vec4 rep = texelFetch(u_fineRep, ivec2(enemyOff + xx, yy), 0);
            if (rep.w < -0.5) continue;
            vec2 d = rep.xy - vec2(px, py);
            float d2 = dot(d, d);
            if (d2 < nd2) {
              nd2 = d2;
              nearFound = true;
              nearPos = rep.xy;
              eBlk = rep.z;
            }
          }
        } else {
          if (x0 >= 0) {
            vec4 rep = texelFetch(u_fineRep, ivec2(enemyOff + x0, yy), 0);
            if (rep.w >= -0.5) {
              vec2 d = rep.xy - vec2(px, py);
              float d2 = dot(d, d);
              if (d2 < nd2) {
                nd2 = d2;
                nearFound = true;
                nearPos = rep.xy;
                eBlk = rep.z;
              }
            }
          }
          if (x1 < u_fineCols && x1 != x0) {
            vec4 rep = texelFetch(u_fineRep, ivec2(enemyOff + x1, yy), 0);
            if (rep.w >= -0.5) {
              vec2 d = rep.xy - vec2(px, py);
              float d2 = dot(d, d);
              if (d2 < nd2) {
                nd2 = d2;
                nearFound = true;
                nearPos = rep.xy;
                eBlk = rep.z;
              }
            }
          }
        }
      }
    }
    if (nearFound && nd2 < reach * reach) {
      float distNear = sqrt(nd2);
      if (nd2 < hold * hold * 1.65 * 1.65) {
        vec2 cSum = texelFetch(u_fineDensity, ivec2(cx, cy), 0).rg;
        if (cx > 0) cSum += texelFetch(u_fineDensity, ivec2(cx - 1, cy), 0).rg;
        if (cx + 1 < u_fineCols) cSum += texelFetch(u_fineDensity, ivec2(cx + 1, cy), 0).rg;
        if (cy > 0) cSum += texelFetch(u_fineDensity, ivec2(cx, cy - 1), 0).rg;
        if (cy + 1 < u_fineRows) cSum += texelFetch(u_fineDensity, ivec2(cx, cy + 1), 0).rg;
        float eCnt = (t == 0) ? cSum.g : cSum.r;
        float aCnt = (t == 0) ? cSum.r : cSum.g;
        if ((eCnt >= 2.5 && eCnt >= aCnt * 2.0 - 0.1) || (adv <= -0.55 && eCnt >= 1.5)) front = 4.0;
        else if ((eCnt >= 1.5 && eCnt > aCnt + 0.5) || adv <= -0.30) front = 3.0;
        else front = 2.0;
        contact = vec4((px + nearPos.x) * 0.5, (py + nearPos.y) * 0.5, distNear, eBlk + 1.0);
      } else {
        contact = vec4(-1.0, -1.0, distNear, eBlk + 257.0);
      }
    }
  }
  if (front < 0.5 && fd < 1e8 && fd * u_navCell * u_mPerPx <= 10.0) front = 1.0;

  bool inMelee = nearFound && nd2 < reach * reach;
  bool shooterInRange = shooter && st != 3 && bReach > 0.0
    && (inMelee || (fd < 1e8 && fd * u_navCell <= bReach * 1.25));

  float paceGk = (gk == 1u) ? 1.25 : (gk == 2u ? 0.6 : 1.0);
  float most = (st == 3) ? speed * 1.55
    : (shooterInRange && !inMelee) ? speed * 0.75
    : (st == 2 || inMelee) ? speed * 1.15
    : (gk == 1u) ? speed * 1.28 : (gk == 2u) ? speed * 0.72 : speed * 1.12;

  float wx = 0.0, wy = 0.0;
  if (st == 3) {
    if (fd < 1e8 && (dirx != 0.0 || diry != 0.0)) { wx = -dirx; wy = -diry; }
    else { wx = -fx; wy = -fy; }
    float run = speed * 1.3 * a_props.y;
    wx *= run;
    wy *= run;
  } else if (inMelee) {
    if (nd2 > hold * hold) {
      float d = sqrt(nd2);
      wx = ((nearPos.x - px) / d) * pace;
      wy = ((nearPos.y - py) / d) * pace;
    } else if (nd2 < hold * hold * 0.6724 && nd2 > 1e-8) {
      float d = sqrt(nd2);
      wx = -((nearPos.x - px) / d) * pace * 0.85;
      wy = -((nearPos.y - py) / d) * pace * 0.85;
    }
  } else if (shooterInRange) {
    // stand: this individual shooter is in firing range
  } else if (fd < 1e8 && (dirx != 0.0 || diry != 0.0)) {
    float v = pace * paceGk;
    wx = dirx * v;
    wy = diry * v;
  }

  // Hydrostatic lateral spreading gradient + clash forces
  if (st != 3) {
    float pgx = (t == 0) ? fGrad.r : fGrad.b;
    float pgy = (t == 0) ? fGrad.g : fGrad.a;
    if (shooterInRange && !inMelee) {
      wx += pgx * pace * 0.35;
      wy += pgy * pace * 0.35;
    } else {
      if (cl > 0.02) {
        if (nearFound && nd2 <= hold * hold) {
          float pgNorm = pgx * cnx + pgy * cny;
          if (pgNorm > 0.0) {
            pgx -= cnx * pgNorm;
            pgy -= cny * pgNorm;
          }
        }
        wx += pgx * pace * 0.95;
        wy += pgy * pace * 0.95;
        if (adv > 0.52) {
          float surge = pace * 0.55 * min(1.0, (adv - 0.3) * 1.4);
          wx += cnx * surge;
          wy += cny * surge;
        } else {
          float push = adv * pace * 0.45;
          wx += cnx * push;
          wy += cny * push;
        }
        float ctx = -cny, cty = cnx;
        float tang = pgx * ctx + pgy * cty;
        wx += ctx * tang * pace * 0.45;
        wy += cty * tang * pace * 0.45;
        if ((!nearFound || nd2 >= reach * reach) && enemyAdj > 0.5 && adv < -0.25) {
          wx = wx * 0.7 + ctx * tang * pace * 0.35;
          wy = wy * 0.7 + cty * tang * pace * 0.35;
        }
      } else {
        if (dirx != 0.0 || diry != 0.0) {
          float along = pgx * dirx + pgy * diry;
          pgx -= dirx * along;
          pgy -= diry * along;
        }
        wx += pgx * pace * 0.9;
        wy += pgy * pace * 0.9;
      }
    }
  }

  // Own-side separation gradient + shared-cell push
  {
    float fgx = px * u_invFineCell - 0.5;
    float fgy = py * u_invFineCell - 0.5;
    int fx0 = int(floor(fgx)), fy0 = int(floor(fgy));
    float ftx = fgx - float(fx0), fty = fgy - float(fy0);
    int fx1 = fx0 + 1, fy1 = fy0 + 1;
    float c00 = sampleOwnDensity(fx0, fy0, t);
    float c10 = sampleOwnDensity(fx1, fy0, t);
    float c01 = sampleOwnDensity(fx0, fy1, t);
    float c11 = sampleOwnDensity(fx1, fy1, t);
    float sx = -((c10 - c00) * (1.0 - fty) + (c11 - c01) * fty) * u_fineDensityScale;
    float sy = -((c01 - c00) * (1.0 - ftx) + (c11 - c10) * ftx) * u_fineDensityScale;

    vec2 ownD = texelFetch(u_fineDensity, ivec2(cx, cy), 0).rg;
    float ownCnt = (t == 0) ? ownD.r : ownD.g;
    if (ownCnt >= 1.5) {
      vec4 ownRep = texelFetch(u_fineRep, ivec2(ownOff + cx, cy), 0);
      if (ownRep.w >= -0.5 && abs(ownRep.w - float(gl_VertexID)) > 0.5) {
        float ddx = px - ownRep.x, ddy = py - ownRep.y;
        float d = sqrt(ddx * ddx + ddy * ddy);
        if (d > 1e-6) {
          sx += (ddx / d) * 1.6;
          sy += (ddy / d) * 1.6;
        } else {
          float a2 = dotHash(uint(gl_VertexID) * 31u + uint(ownRep.w + 0.5)) * 6.28318530718;
          sx += cos(a2) * 1.6;
          sy += sin(a2) * 1.6;
        }
      }
    }
    if (st != 3 && !(shooterInRange && !inMelee) && cl > 0.02 && nearFound && nd2 <= hold * hold) {
      float sNorm = sx * cnx + sy * cny;
      if (sNorm > 0.0) {
        sx -= cnx * sNorm;
        sy -= cny * sNorm;
      }
    }
    wx += sx * pace * 0.8;
    wy += sy * pace * 0.8;
  }

  float wl = length(vec2(wx, wy));
  if (wl > most) { wx *= most / wl; wy *= most / wl; }

  float ax = wx - vx, ay = wy - vy;
  float al = length(vec2(ax, ay)), amax = (most / 400.0) * u_ms;
  if (al > amax) { ax *= amax / al; ay *= amax / al; }
  vx += ax;
  vy += ay;
  float vl = length(vec2(vx, vy));
  if (vl > most) { vx *= most / vl; vy *= most / vl; }

  float qx = px, qy = py;
  float nx = qx + vx * u_ms, ny = qy + vy * u_ms;
  if (!blockedAt(nx, ny)) { qx = nx; qy = ny; }
  else if (!blockedAt(nx, qy)) { qx = nx; vy *= 0.3; }
  else if (!blockedAt(qx, ny)) { qy = ny; vx *= 0.3; }
  else { vx *= 0.3; vy *= 0.3; }

  outPosVel = vec4(qx, qy, vx, vy);
  outPrevState = vec4(px, py, 1.0 + front + (shooterInRange ? 8.0 : 0.0), float(u_tick));
  outContact = contact;
}`;

const DUMMY_FS = `#version 300 es
precision highp float;
out vec4 outColor;
void main() {
  outColor = vec4(0.0);
}`;

const REDUCE_ADD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posVel;
layout(location = 1) in vec4 a_prevState;
layout(location = 2) in vec4 a_meta;
uniform highp sampler2D u_blockTex;
uniform int u_B;
flat out vec4 v_att0;
flat out vec4 v_att1;
flat out vec4 v_att2;
void main() {
  if (a_prevState.z < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_att0 = vec4(0.0);
    v_att1 = vec4(0.0);
    v_att2 = vec4(0.0);
    return;
  }
  int blk = int(a_meta.w + 0.5);
  vec4 bRow1 = texelFetch(u_blockTex, ivec2(blk, 1), 0); // fx, fy
  vec4 bRow3 = texelFetch(u_blockTex, ivec2(blk, 3), 0); // prevCx, prevCy
  float dx = a_posVel.x - bRow3.x;
  float dy = a_posVel.y - bRow3.y;
  float along = dx * bRow1.x + dy * bRow1.y;
  float side = -dx * bRow1.y + dy * bRow1.x;
  float st = floor(a_prevState.z + 0.5);
  float inRange = st >= 8.5 ? 1.0 : 0.0;
  float fr = mod(st, 8.0) - 1.0;
  int stripe = (gl_VertexID ^ (gl_VertexID >> 6)) & 63;
  gl_Position = vec4(
    ((float(blk) + 0.5) / float(u_B)) * 2.0 - 1.0,
    ((float(stripe) + 0.5) / 64.0) * 2.0 - 1.0,
    0.0,
    1.0
  );
  gl_PointSize = 1.0;
  v_att0 = vec4(a_posVel.x, a_posVel.y, 1.0, inRange);
  v_att1 = vec4(along, side, along * along, side * side);
  v_att2 = vec4(
    fr > 3.5 ? 1.0 : 0.0,
    (fr > 2.5 && fr < 3.5) ? 1.0 : 0.0,
    (fr > 1.5 && fr < 2.5) ? 1.0 : 0.0,
    (fr > 0.5 && fr < 1.5) ? 1.0 : 0.0
  );
}`;

const REDUCE_ADD_FS = `#version 300 es
precision highp float;
flat in vec4 v_att0;
flat in vec4 v_att1;
flat in vec4 v_att2;
layout(location = 0) out vec4 out0;
layout(location = 1) out vec4 out1;
layout(location = 2) out vec4 out2;
void main() {
  out0 = v_att0;
  out1 = v_att1;
  out2 = v_att2;
}`;

const REDUCE_ADD_MERGE_FS = `#version 300 es
precision highp float;
uniform highp sampler2D u_tex0;
uniform highp sampler2D u_tex1;
uniform highp sampler2D u_tex2;
layout(location = 0) out vec4 out0;
layout(location = 1) out vec4 out1;
layout(location = 2) out vec4 out2;
void main() {
  int b = int(gl_FragCoord.x);
  vec4 s0 = vec4(0.0);
  vec4 s1 = vec4(0.0);
  vec4 s2 = vec4(0.0);
  for (int y = 0; y < 64; y++) {
    s0 += texelFetch(u_tex0, ivec2(b, y), 0);
    s1 += texelFetch(u_tex1, ivec2(b, y), 0);
    s2 += texelFetch(u_tex2, ivec2(b, y), 0);
  }
  out0 = s0;
  out1 = s1;
  out2 = s2;
}`;

const REDUCE_MINMAX_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_posVel;
layout(location = 1) in vec4 a_prevState;
layout(location = 2) in vec4 a_meta;
uniform int u_B;
flat out vec4 v_rep;
void main() {
  if (a_prevState.z < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_rep = vec4(1e9);
    return;
  }
  int blk = int(a_meta.w + 0.5);
  int stripe = (gl_VertexID ^ (gl_VertexID >> 6)) & 63;
  gl_Position = vec4(
    ((float(blk) + 0.5) / float(u_B)) * 2.0 - 1.0,
    ((float(stripe) + 0.5) / 64.0) * 2.0 - 1.0,
    0.0,
    1.0
  );
  gl_PointSize = 1.0;
  v_rep = vec4(a_posVel.x, a_posVel.y, -a_posVel.x, -a_posVel.y);
}`;

const REDUCE_MINMAX_MERGE_FS = `#version 300 es
precision highp float;
uniform highp sampler2D u_tex0;
out vec4 outColor;
void main() {
  int b = int(gl_FragCoord.x);
  vec4 m = vec4(1e9);
  for (int y = 0; y < 64; y++) {
    m = min(m, texelFetch(u_tex0, ivec2(b, y), 0));
  }
  outColor = m;
}`;

const CONTACT_SUM_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_contact;
layout(location = 1) in vec4 a_meta;
uniform int u_B;
flat out vec4 v_rep;
void main() {
  if (a_contact.w < 0.5 || a_contact.w > 255.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_rep = vec4(0.0);
    return;
  }
  float eb = floor(a_contact.w - 1.0 + 0.5);
  float fb = float(int(a_meta.w + 0.5));
  gl_Position = vec4(
    ((fb + 0.5) / float(u_B)) * 2.0 - 1.0,
    ((eb + 0.5) / float(u_B)) * 2.0 - 1.0,
    0.0,
    1.0
  );
  gl_PointSize = 1.0;
  v_rep = vec4(a_contact.x, a_contact.y, 1.0, 0.0);
}`;

const CONTACT_MIN_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_contact;
layout(location = 1) in vec4 a_meta;
uniform int u_B;
flat out vec4 v_rep;
void main() {
  if (a_contact.w < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    v_rep = vec4(1e9);
    return;
  }
  float eb = a_contact.w > 255.5 ? floor(a_contact.w - 257.0 + 0.5) : floor(a_contact.w - 1.0 + 0.5);
  float fb = float(int(a_meta.w + 0.5));
  gl_Position = vec4(
    ((fb + 0.5) / float(u_B)) * 2.0 - 1.0,
    ((eb + 0.5) / float(u_B)) * 2.0 - 1.0,
    0.0,
    1.0
  );
  gl_PointSize = 1.0;
  v_rep = vec4(a_contact.z, 0.0, 0.0, 0.0);
}`;

const PBO_SLOTS = 4;

export class SwarmGpu {
  private readonly gl: WebGL2RenderingContext;
  readonly n: number;
  readonly B: number;
  readonly mPerPx: number;
  readonly fineCell: number;
  readonly fineCols: number;
  readonly fineRows: number;
  readonly navCell: number;
  readonly navCols: number;
  readonly navRows: number;
  readonly fluidCell: number;
  readonly fluidCols: number;
  readonly fluidRows: number;
  readonly fluidShift: number;
  private readonly fluidCellCap: number;
  private readonly reduceIndexCount: number;
  private readonly blockReduceWeight: Float32Array;
  private cur = 0;
  private fluidTicks = 0;

  // Per-soldier GPU buffers
  private bufPosVel: [WebGLBuffer, WebGLBuffer];
  private bufPrevState: [WebGLBuffer, WebGLBuffer];
  private bufContact: WebGLBuffer;
  private bufMeta: WebGLBuffer;
  private bufProps: WebGLBuffer;
  private bufJitter: WebGLBuffer;
  private bufBlk: WebGLBuffer;
  private bufColor: WebGLBuffer;
  private bufReduceIdx: WebGLBuffer;

  // Transform feedback & VAOs
  private tfObj: [WebGLTransformFeedback, WebGLTransformFeedback];
  private tfVao: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  private pointBaseVao: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  private reduceBaseVao: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  private reduceContactVao: WebGLVertexArrayObject;
  private quadVao: WebGLVertexArrayObject;

  // Textures & FBOs
  private blockTex: WebGLTexture;
  private blockData = new Float32Array(GPU_MAX_BLOCKS * 8 * 4);
  private navKindTex: WebGLTexture;
  private routeTex: [WebGLTexture, WebGLTexture];
  private routeUploadBuf: Float32Array;

  private fineDensityTex: WebGLTexture;
  private fineDensityFBO: WebGLFramebuffer;
  private fineRepTex: WebGLTexture;
  private fineRepFBO: WebGLFramebuffer;

  private fluidKindTex: WebGLTexture;
  private fluidRawTex: WebGLTexture;
  private fluidRawFBO: WebGLFramebuffer;
  private fluidTmpATex: WebGLTexture;
  private fluidTmpBTex: WebGLTexture;
  private fluidBlurHFBO: WebGLFramebuffer;
  private fluidRhoTex: WebGLTexture;
  private fluidPresTex: WebGLTexture;
  private fluidBlurVFBO: WebGLFramebuffer;
  private fluidGradTex: WebGLTexture;
  private fluidClashTex: WebGLTexture;
  private fluidFlagsTex: WebGLTexture;
  private fluidSolveFBO: WebGLFramebuffer;

  private reduceAddStripeTex: [WebGLTexture, WebGLTexture, WebGLTexture];
  private reduceAddStripeFBO: WebGLFramebuffer;
  private reduceAddTex: [WebGLTexture, WebGLTexture, WebGLTexture];
  private reduceAddFBO: WebGLFramebuffer;
  private reduceMinMaxStripeTex: WebGLTexture;
  private reduceMinMaxStripeFBO: WebGLFramebuffer;
  private reduceMinMaxTex: WebGLTexture;
  private reduceMinMaxFBO: WebGLFramebuffer;
  private contactSumTex: WebGLTexture;
  private contactSumFBO: WebGLFramebuffer;
  private contactMinTex: WebGLTexture;
  private contactMinFBO: WebGLFramebuffer;

  // Programs & cached uniform locations
  private progFineDensity: WebGLProgram;
  private progFineRep: WebGLProgram;
  private progFluidRaw: WebGLProgram;
  private progFluidBlurH: WebGLProgram;
  private progFluidBlurV: WebGLProgram;
  private progFluidSolve: WebGLProgram;
  private progWalkTf: WebGLProgram;
  private progReduceAdd: WebGLProgram;
  private progReduceAddMerge: WebGLProgram;
  private progReduceMinMax: WebGLProgram;
  private progReduceMinMaxMerge: WebGLProgram;
  private progContactSum: WebGLProgram;
  private progContactMin: WebGLProgram;

  private uWalkTick: WebGLUniformLocation | null;
  private uWalkMs: WebGLUniformLocation | null;
  private uWalkFieldOk: WebGLUniformLocation | null;
  private uFluidSolveMeanW: WebGLUniformLocation | null;

  // Double/triple-buffered async readback PBO ring
  private pboRing: WebGLBuffer[];
  private pboSync: (WebGLSync | null)[] = new Array(PBO_SLOTS).fill(null);
  private pboTick = new Int32Array(PBO_SLOTS);
  private pboSeq = new Float64Array(PBO_SLOTS);
  private pboPrevCx: Float64Array[];
  private pboPrevCy: Float64Array[];
  private pboFx: Float64Array[];
  private pboFy: Float64Array[];
  private pboWriteIdx = 0;
  private pboNextSeq = 1;
  private pboInFlight = 0;
  private pboScratch: Float32Array;
  private pboOffsets: [number, number, number, number, number, number];
  private readonly readback: GpuReadback;

  // Async fluid->nav readback PBO
  private fluidNavPbo: WebGLBuffer;
  private fluidNavSync: WebGLSync | null = null;
  private fluidNavTeam: 0 | 1 = 0;
  private fluidNavScratch: Float32Array;
  private fluidNavOcc: Uint8Array;
  private fluidNavCong: Uint8Array;

  private disposed = false;

  private constructor(
    gl: WebGL2RenderingContext,
    init: SwarmGpuInit,
    fineCell: number,
    fineCols: number,
    fineRows: number,
    reduceIndexCount: number,
    blockReduceWeight: Float32Array,
    res: {
      bufPosVel: [WebGLBuffer, WebGLBuffer];
      bufPrevState: [WebGLBuffer, WebGLBuffer];
      bufContact: WebGLBuffer;
      bufMeta: WebGLBuffer;
      bufProps: WebGLBuffer;
      bufJitter: WebGLBuffer;
      bufBlk: WebGLBuffer;
      bufColor: WebGLBuffer;
      bufReduceIdx: WebGLBuffer;
      tfObj: [WebGLTransformFeedback, WebGLTransformFeedback];
      tfVao: [WebGLVertexArrayObject, WebGLVertexArrayObject];
      pointBaseVao: [WebGLVertexArrayObject, WebGLVertexArrayObject];
      reduceBaseVao: [WebGLVertexArrayObject, WebGLVertexArrayObject];
      reduceContactVao: WebGLVertexArrayObject;
      quadVao: WebGLVertexArrayObject;
      blockTex: WebGLTexture;
      navKindTex: WebGLTexture;
      routeTex: [WebGLTexture, WebGLTexture];
      fineDensityTex: WebGLTexture;
      fineDensityFBO: WebGLFramebuffer;
      fineRepTex: WebGLTexture;
      fineRepFBO: WebGLFramebuffer;
      fluidKindTex: WebGLTexture;
      fluidRawTex: WebGLTexture;
      fluidRawFBO: WebGLFramebuffer;
      fluidTmpATex: WebGLTexture;
      fluidTmpBTex: WebGLTexture;
      fluidBlurHFBO: WebGLFramebuffer;
      fluidRhoTex: WebGLTexture;
      fluidPresTex: WebGLTexture;
      fluidBlurVFBO: WebGLFramebuffer;
      fluidGradTex: WebGLTexture;
      fluidClashTex: WebGLTexture;
      fluidFlagsTex: WebGLTexture;
      fluidSolveFBO: WebGLFramebuffer;
      reduceAddStripeTex: [WebGLTexture, WebGLTexture, WebGLTexture];
      reduceAddStripeFBO: WebGLFramebuffer;
      reduceAddTex: [WebGLTexture, WebGLTexture, WebGLTexture];
      reduceAddFBO: WebGLFramebuffer;
      reduceMinMaxStripeTex: WebGLTexture;
      reduceMinMaxStripeFBO: WebGLFramebuffer;
      reduceMinMaxTex: WebGLTexture;
      reduceMinMaxFBO: WebGLFramebuffer;
      contactSumTex: WebGLTexture;
      contactSumFBO: WebGLFramebuffer;
      contactMinTex: WebGLTexture;
      contactMinFBO: WebGLFramebuffer;
      progFineDensity: WebGLProgram;
      progFineRep: WebGLProgram;
      progFluidRaw: WebGLProgram;
      progFluidBlurH: WebGLProgram;
      progFluidBlurV: WebGLProgram;
      progFluidSolve: WebGLProgram;
      progWalkTf: WebGLProgram;
      progReduceAdd: WebGLProgram;
      progReduceAddMerge: WebGLProgram;
      progReduceMinMax: WebGLProgram;
      progReduceMinMaxMerge: WebGLProgram;
      progContactSum: WebGLProgram;
      progContactMin: WebGLProgram;
      pboRing: WebGLBuffer[];
      fluidNavPbo: WebGLBuffer;
    },
  ) {
    this.gl = gl;
    this.n = init.n;
    this.B = init.B;
    this.mPerPx = init.mPerPx;
    this.fineCell = fineCell;
    this.fineCols = fineCols;
    this.fineRows = fineRows;
    this.reduceIndexCount = reduceIndexCount;
    this.blockReduceWeight = blockReduceWeight;
    this.navCell = init.navCell;
    this.navCols = init.navCols;
    this.navRows = init.navRows;
    this.fluidCell = init.fluidCell;
    this.fluidCols = init.fluidCols;
    this.fluidRows = init.fluidRows;
    this.fluidShift = init.fluidShift;
    this.fluidCellCap = init.fluidCellCap;
    this.routeUploadBuf = new Float32Array(init.navCols * init.navRows * 4);

    this.bufPosVel = res.bufPosVel;
    this.bufPrevState = res.bufPrevState;
    this.bufContact = res.bufContact;
    this.bufMeta = res.bufMeta;
    this.bufProps = res.bufProps;
    this.bufJitter = res.bufJitter;
    this.bufBlk = res.bufBlk;
    this.bufColor = res.bufColor;
    this.bufReduceIdx = res.bufReduceIdx;
    this.tfObj = res.tfObj;
    this.tfVao = res.tfVao;
    this.pointBaseVao = res.pointBaseVao;
    this.reduceBaseVao = res.reduceBaseVao;
    this.reduceContactVao = res.reduceContactVao;
    this.quadVao = res.quadVao;
    this.blockTex = res.blockTex;
    this.navKindTex = res.navKindTex;
    this.routeTex = res.routeTex;
    this.fineDensityTex = res.fineDensityTex;
    this.fineDensityFBO = res.fineDensityFBO;
    this.fineRepTex = res.fineRepTex;
    this.fineRepFBO = res.fineRepFBO;
    this.fluidKindTex = res.fluidKindTex;
    this.fluidRawTex = res.fluidRawTex;
    this.fluidRawFBO = res.fluidRawFBO;
    this.fluidTmpATex = res.fluidTmpATex;
    this.fluidTmpBTex = res.fluidTmpBTex;
    this.fluidBlurHFBO = res.fluidBlurHFBO;
    this.fluidRhoTex = res.fluidRhoTex;
    this.fluidPresTex = res.fluidPresTex;
    this.fluidBlurVFBO = res.fluidBlurVFBO;
    this.fluidGradTex = res.fluidGradTex;
    this.fluidClashTex = res.fluidClashTex;
    this.fluidFlagsTex = res.fluidFlagsTex;
    this.fluidSolveFBO = res.fluidSolveFBO;
    this.reduceAddStripeTex = res.reduceAddStripeTex;
    this.reduceAddStripeFBO = res.reduceAddStripeFBO;
    this.reduceAddTex = res.reduceAddTex;
    this.reduceAddFBO = res.reduceAddFBO;
    this.reduceMinMaxStripeTex = res.reduceMinMaxStripeTex;
    this.reduceMinMaxStripeFBO = res.reduceMinMaxStripeFBO;
    this.reduceMinMaxTex = res.reduceMinMaxTex;
    this.reduceMinMaxFBO = res.reduceMinMaxFBO;
    this.contactSumTex = res.contactSumTex;
    this.contactSumFBO = res.contactSumFBO;
    this.contactMinTex = res.contactMinTex;
    this.contactMinFBO = res.contactMinFBO;

    this.progFineDensity = res.progFineDensity;
    this.progFineRep = res.progFineRep;
    this.progFluidRaw = res.progFluidRaw;
    this.progFluidBlurH = res.progFluidBlurH;
    this.progFluidBlurV = res.progFluidBlurV;
    this.progFluidSolve = res.progFluidSolve;
    this.progWalkTf = res.progWalkTf;
    this.progReduceAdd = res.progReduceAdd;
    this.progReduceAddMerge = res.progReduceAddMerge;
    this.progReduceMinMax = res.progReduceMinMax;
    this.progReduceMinMaxMerge = res.progReduceMinMaxMerge;
    this.progContactSum = res.progContactSum;
    this.progContactMin = res.progContactMin;

    this.uWalkTick = gl.getUniformLocation(this.progWalkTf, 'u_tick');
    this.uWalkMs = gl.getUniformLocation(this.progWalkTf, 'u_ms');
    this.uWalkFieldOk = gl.getUniformLocation(this.progWalkTf, 'u_fieldOk');
    this.uFluidSolveMeanW = gl.getUniformLocation(this.progFluidSolve, 'u_meanWeight');

    const B = init.B;
    this.pboRing = res.pboRing;
    this.pboPrevCx = Array.from({ length: PBO_SLOTS }, () => new Float64Array(B));
    this.pboPrevCy = Array.from({ length: PBO_SLOTS }, () => new Float64Array(B));
    this.pboFx = Array.from({ length: PBO_SLOTS }, () => new Float64Array(B));
    this.pboFy = Array.from({ length: PBO_SLOTS }, () => new Float64Array(B));
    const bBytes = B * 16;
    const bbBytes = B * B * 16;
    this.pboOffsets = [0, bBytes, bBytes * 2, bBytes * 3, bBytes * 4, bBytes * 4 + bbBytes];
    this.pboScratch = new Float32Array((4 * B + 2 * B * B) * 4);

    this.readback = {
      valid: false,
      tick: -1,
      cx: new Float64Array(B),
      cy: new Float64Array(B),
      alive: new Float64Array(B),
      inRange: new Int32Array(B),
      bx0: new Float64Array(B),
      by0: new Float64Array(B),
      bx1: new Float64Array(B),
      by1: new Float64Array(B),
      stdAlong: new Float64Array(B),
      stdSide: new Float64Array(B),
      meanAlong: new Float64Array(B),
      meanSide: new Float64Array(B),
      tier4: new Float64Array(B),
      tier3: new Float64Array(B),
      tier2: new Float64Array(B),
      tier1: new Float64Array(B),
      contactX: new Float64Array(B * B),
      contactY: new Float64Array(B * B),
      contactN: new Float64Array(B * B),
      cmin: new Float64Array(B * B).fill(Infinity),
    };

    const fluidN = init.fluidCols * init.fluidRows;
    this.fluidNavPbo = res.fluidNavPbo;
    this.fluidNavScratch = new Float32Array(2 * fluidN * 4);
    this.fluidNavOcc = new Uint8Array(fluidN);
    this.fluidNavCong = new Uint8Array(fluidN);
  }

  static create(gl: WebGL2RenderingContext, init: SwarmGpuInit): SwarmGpu | null {
    if (init.n <= 0 || init.B <= 0 || init.B > GPU_MAX_BLOCKS) return null;
    if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('EXT_float_blend')) {
      return null;
    }

    const fineCell = Math.max(init.fineCell, init.width / 1022, init.height / 1022);
    const fineCols = Math.min(1024, Math.ceil(init.width / fineCell) + 2);
    const fineRows = Math.min(1024, Math.ceil(init.height / fineCell) + 2);
    const fineDensityScale = Math.min(1.0, (init.fineCell / fineCell) * (init.fineCell / fineCell));

    const saved = saveGlState(gl);
    const bufs: WebGLBuffer[] = [];
    const vaos: WebGLVertexArrayObject[] = [];
    const tfs: WebGLTransformFeedback[] = [];
    const texs: WebGLTexture[] = [];
    const fbos: WebGLFramebuffer[] = [];
    const progs: WebGLProgram[] = [];

    const cleanup = (): null => {
      for (const f of fbos) gl.deleteFramebuffer(f);
      for (const t of texs) gl.deleteTexture(t);
      for (const tf of tfs) gl.deleteTransformFeedback(tf);
      for (const v of vaos) gl.deleteVertexArray(v);
      for (const b of bufs) gl.deleteBuffer(b);
      for (const p of progs) gl.deleteProgram(p);
      restoreGlState(gl, saved);
      return null;
    };

    const mkBuf = (): WebGLBuffer | null => {
      const b = gl.createBuffer();
      if (b) bufs.push(b);
      return b;
    };
    const mkVao = (): WebGLVertexArrayObject | null => {
      const v = gl.createVertexArray();
      if (v) vaos.push(v);
      return v;
    };
    const mkTf = (): WebGLTransformFeedback | null => {
      const tf = gl.createTransformFeedback();
      if (tf) tfs.push(tf);
      return tf;
    };
    const mkTex = (ifmt: number, w: number, h: number, fmt: number, type: number, data: ArrayBufferView | null = null): WebGLTexture | null => {
      const t = createTex2D(gl, ifmt, w, h, fmt, type, data);
      if (t) texs.push(t);
      return t;
    };
    const mkFbo = (): WebGLFramebuffer | null => {
      const f = gl.createFramebuffer();
      if (f) fbos.push(f);
      return f;
    };
    const mkProg = (vs: string, fs: string, tf?: string[]): WebGLProgram | null => {
      const p = compileProgram(gl, vs, fs, tf);
      if (p) progs.push(p);
      return p;
    };

    try {
      const n = init.n;
      const B = init.B;
      const posVelInit = new Float32Array(n * 4);
      const prevStateInit = new Float32Array(n * 4);
      const metaInit = new Float32Array(n * 4);
      const propsInit = new Float32Array(n * 4);
      const jitterInit = new Float32Array(n * 2);

      for (let i = 0; i < n; i++) {
        const o4 = i * 4;
        const o2 = i * 2;
        posVelInit[o4] = init.x[i];
        posVelInit[o4 + 1] = init.y[i];
        posVelInit[o4 + 2] = init.vx[i];
        posVelInit[o4 + 3] = init.vy[i];

        prevStateInit[o4] = init.x[i];
        prevStateInit[o4 + 1] = init.y[i];
        prevStateInit[o4 + 2] = init.alive[i] ? 1.0 : 0.0;
        prevStateInit[o4 + 3] = -1.0;

        metaInit[o4] = init.team[i];
        metaInit[o4 + 1] = init.slotted[i];
        metaInit[o4 + 2] = init.flying[i];
        metaInit[o4 + 3] = init.blk[i];

        propsInit[o4] = init.paceK[i];
        propsInit[o4 + 1] = init.runK[i];
        propsInit[o4 + 2] = init.slot[i];
        propsInit[o4 + 3] = 0.0;

        jitterInit[o2] = init.jx[i];
        jitterInit[o2 + 1] = init.jy[i];
      }

      const bPosVel0 = mkBuf();
      const bPosVel1 = mkBuf();
      const bPrev0 = mkBuf();
      const bPrev1 = mkBuf();
      const bContact = mkBuf();
      const bMeta = mkBuf();
      const bProps = mkBuf();
      const bJitter = mkBuf();
      const bBlk = mkBuf();
      const bColor = mkBuf();
      if (!bPosVel0 || !bPosVel1 || !bPrev0 || !bPrev1 || !bContact || !bMeta || !bProps || !bJitter || !bBlk || !bColor) {
        return cleanup();
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, bPosVel0);
      gl.bufferData(gl.ARRAY_BUFFER, posVelInit, gl.DYNAMIC_COPY);
      gl.bindBuffer(gl.ARRAY_BUFFER, bPosVel1);
      gl.bufferData(gl.ARRAY_BUFFER, posVelInit, gl.DYNAMIC_COPY);

      gl.bindBuffer(gl.ARRAY_BUFFER, bPrev0);
      gl.bufferData(gl.ARRAY_BUFFER, prevStateInit, gl.DYNAMIC_COPY);
      gl.bindBuffer(gl.ARRAY_BUFFER, bPrev1);
      gl.bufferData(gl.ARRAY_BUFFER, prevStateInit, gl.DYNAMIC_COPY);

      gl.bindBuffer(gl.ARRAY_BUFFER, bContact);
      gl.bufferData(gl.ARRAY_BUFFER, n * 16, gl.DYNAMIC_COPY);

      gl.bindBuffer(gl.ARRAY_BUFFER, bMeta);
      gl.bufferData(gl.ARRAY_BUFFER, metaInit, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bProps);
      gl.bufferData(gl.ARRAY_BUFFER, propsInit, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bJitter);
      gl.bufferData(gl.ARRAY_BUFFER, jitterInit, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bBlk);
      gl.bufferData(gl.ARRAY_BUFFER, init.blk, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bColor);
      gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(init.colors.buffer, init.colors.byteOffset, n * 4), gl.STATIC_DRAW);

      const SMALL_EXACT = 1024;
      const TARGET_LARGE = 48000;
      const blkCount = new Int32Array(B);
      for (let i = 0; i < n; i++) {
        const b = init.blk[i];
        if (b >= 0 && b < B) blkCount[b]++;
      }
      const want = new Int32Array(B);
      let largeTotal = 0;
      for (let b = 0; b < B; b++) {
        if (blkCount[b] <= SMALL_EXACT) want[b] = blkCount[b];
        else largeTotal += blkCount[b];
      }
      for (let b = 0; b < B; b++) {
        if (blkCount[b] > SMALL_EXACT) {
          want[b] = Math.min(blkCount[b], Math.max(SMALL_EXACT, Math.round(TARGET_LARGE * (blkCount[b] / Math.max(1, largeTotal)))));
        }
      }
      const indices: number[] = [];
      const acc = new Int32Array(B);
      const picked = new Int32Array(B);
      for (let i = 0; i < n; i++) {
        const b = init.blk[i];
        if (b < 0 || b >= B) continue;
        acc[b] += want[b];
        if (acc[b] >= blkCount[b]) {
          acc[b] -= blkCount[b];
          indices.push(i);
          picked[b]++;
        }
      }
      const blockReduceWeight = new Float32Array(B);
      for (let b = 0; b < B; b++) {
        blockReduceWeight[b] = picked[b] > 0 ? blkCount[b] / picked[b] : 1.0;
      }
      const bufReduceIdx = mkBuf();
      if (!bufReduceIdx) return cleanup();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufReduceIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

      const tf0 = mkTf();
      const tf1 = mkTf();
      const tfVao0 = mkVao();
      const tfVao1 = mkVao();
      const pbVao0 = mkVao();
      const pbVao1 = mkVao();
      const rbVao0 = mkVao();
      const rbVao1 = mkVao();
      const rcVao = mkVao();
      const qVao = mkVao();
      if (!tf0 || !tf1 || !tfVao0 || !tfVao1 || !pbVao0 || !pbVao1 || !rbVao0 || !rbVao1 || !rcVao || !qVao) return cleanup();

      const setupPointBase = (vao: WebGLVertexArrayObject, pv: WebGLBuffer, ps: WebGLBuffer, byteStride = 0) => {
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, pv);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, byteStride, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, ps);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, byteStride, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, bMeta);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, byteStride, 0);
      };
      setupPointBase(pbVao0, bPosVel0, bPrev0, 0);
      setupPointBase(pbVao1, bPosVel1, bPrev1, 0);
      setupPointBase(rbVao0, bPosVel0, bPrev0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufReduceIdx);
      setupPointBase(rbVao1, bPosVel1, bPrev1, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufReduceIdx);

      const setupTfVao = (vao: WebGLVertexArrayObject, pv: WebGLBuffer, ps: WebGLBuffer) => {
        setupPointBase(vao, pv, ps, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, bProps);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, bJitter);
        gl.enableVertexAttribArray(4);
        gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0);
      };
      setupTfVao(tfVao0, bPosVel0, bPrev0);
      setupTfVao(tfVao1, bPosVel1, bPrev1);

      gl.bindVertexArray(rcVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, bContact);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, bMeta);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufReduceIdx);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

      const setupTfObj = (tf: WebGLTransformFeedback, pv: WebGLBuffer, ps: WebGLBuffer) => {
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, pv);
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 1, ps);
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 2, bContact);
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
        gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
      };
      setupTfObj(tf0, bPosVel0, bPrev0);
      setupTfObj(tf1, bPosVel1, bPrev1);

      // Textures
      resetUnpackState(gl, 1);
      const blockTex = mkTex(gl.RGBA32F, GPU_MAX_BLOCKS, 8, gl.RGBA, gl.FLOAT, null);
      const navKindTex = mkTex(gl.R8UI, init.navCols, init.navRows, gl.RED_INTEGER, gl.UNSIGNED_BYTE, init.navKind);
      const fluidKindTex = mkTex(gl.R8UI, init.fluidCols, init.fluidRows, gl.RED_INTEGER, gl.UNSIGNED_BYTE, init.fluidKind);

      const navN = init.navCols * init.navRows;
      const routeInit = new Float32Array(navN * 4);
      const packRoute = (t: 0 | 1) => {
        const dArr = init.fDist[t];
        const dxArr = init.fDx[t];
        const dyArr = init.fDy[t];
        for (let i = 0; i < navN; i++) {
          const o = i * 4;
          const d = dArr[i];
          routeInit[o] = Number.isFinite(d) ? d : 1e9;
          routeInit[o + 1] = dxArr[i];
          routeInit[o + 2] = dyArr[i];
          routeInit[o + 3] = 1.0;
        }
        return routeInit;
      };
      const routeTex0 = mkTex(gl.RGBA32F, init.navCols, init.navRows, gl.RGBA, gl.FLOAT, packRoute(0));
      const routeTex1 = mkTex(gl.RGBA32F, init.navCols, init.navRows, gl.RGBA, gl.FLOAT, packRoute(1));

      const fineDensityTex = mkTex(gl.RG16F, fineCols, fineRows, gl.RG, gl.HALF_FLOAT, null);
      const fineRepTex = mkTex(gl.RGBA32F, 2 * fineCols, fineRows, gl.RGBA, gl.FLOAT, null);

      const flCols = init.fluidCols;
      const flRows = init.fluidRows;
      const fluidRawTex = mkTex(gl.RGBA32F, 2 * flCols, flRows, gl.RGBA, gl.FLOAT, null);
      const fluidTmpATex = mkTex(gl.RGBA32F, flCols, flRows, gl.RGBA, gl.FLOAT, null);
      const fluidTmpBTex = mkTex(gl.RGBA32F, flCols, flRows, gl.RGBA, gl.FLOAT, null);
      const fluidRhoTex = mkTex(gl.RGBA32F, flCols, flRows, gl.RGBA, gl.FLOAT, null);
      const fluidPresTex = mkTex(gl.RGBA32F, flCols, flRows, gl.RGBA, gl.FLOAT, null);
      const fluidGradTex = mkTex(gl.RGBA32F, flCols, flRows, gl.RGBA, gl.FLOAT, null);
      const fluidClashTex = mkTex(gl.RGBA32F, flCols, flRows, gl.RGBA, gl.FLOAT, null);
      const fluidFlagsTex = mkTex(gl.RGBA32F, flCols, flRows, gl.RGBA, gl.FLOAT, null);

      const reduceAddStripeTex0 = mkTex(gl.RGBA32F, B, 64, gl.RGBA, gl.FLOAT, null);
      const reduceAddStripeTex1 = mkTex(gl.RGBA32F, B, 64, gl.RGBA, gl.FLOAT, null);
      const reduceAddStripeTex2 = mkTex(gl.RGBA32F, B, 64, gl.RGBA, gl.FLOAT, null);
      const reduceAddTex0 = mkTex(gl.RGBA32F, B, 1, gl.RGBA, gl.FLOAT, null);
      const reduceAddTex1 = mkTex(gl.RGBA32F, B, 1, gl.RGBA, gl.FLOAT, null);
      const reduceAddTex2 = mkTex(gl.RGBA32F, B, 1, gl.RGBA, gl.FLOAT, null);
      const reduceMinMaxStripeTex = mkTex(gl.RGBA32F, B, 64, gl.RGBA, gl.FLOAT, null);
      const reduceMinMaxTex = mkTex(gl.RGBA32F, B, 1, gl.RGBA, gl.FLOAT, null);
      const contactSumTex = mkTex(gl.RGBA32F, B, B, gl.RGBA, gl.FLOAT, null);
      const contactMinTex = mkTex(gl.RGBA32F, B, B, gl.RGBA, gl.FLOAT, null);

      if (
        !blockTex || !navKindTex || !fluidKindTex || !routeTex0 || !routeTex1 ||
        !fineDensityTex || !fineRepTex || !fluidRawTex || !fluidTmpATex || !fluidTmpBTex ||
        !fluidRhoTex || !fluidPresTex || !fluidGradTex || !fluidClashTex || !fluidFlagsTex ||
        !reduceAddStripeTex0 || !reduceAddStripeTex1 || !reduceAddStripeTex2 ||
        !reduceAddTex0 || !reduceAddTex1 || !reduceAddTex2 ||
        !reduceMinMaxStripeTex || !reduceMinMaxTex || !contactSumTex || !contactMinTex
      ) {
        return cleanup();
      }

      // FBOs
      const checkFbo = (fbo: WebGLFramebuffer, drawBufs: number[]): boolean => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.drawBuffers(drawBufs);
        return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      };

      const fineDensityFBO = mkFbo();
      const fineRepFBO = mkFbo();
      const fluidRawFBO = mkFbo();
      const fluidBlurHFBO = mkFbo();
      const fluidBlurVFBO = mkFbo();
      const fluidSolveFBO = mkFbo();
      const reduceAddStripeFBO = mkFbo();
      const reduceAddFBO = mkFbo();
      const reduceMinMaxStripeFBO = mkFbo();
      const reduceMinMaxFBO = mkFbo();
      const contactSumFBO = mkFbo();
      const contactMinFBO = mkFbo();
      if (
        !fineDensityFBO || !fineRepFBO || !fluidRawFBO || !fluidBlurHFBO ||
        !fluidBlurVFBO || !fluidSolveFBO || !reduceAddStripeFBO || !reduceAddFBO ||
        !reduceMinMaxStripeFBO || !reduceMinMaxFBO || !contactSumFBO || !contactMinFBO
      ) {
        return cleanup();
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, fineDensityFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fineDensityTex, 0);
      if (!checkFbo(fineDensityFBO, [gl.COLOR_ATTACHMENT0])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, fineRepFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fineRepTex, 0);
      if (!checkFbo(fineRepFBO, [gl.COLOR_ATTACHMENT0])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, fluidRawFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fluidRawTex, 0);
      if (!checkFbo(fluidRawFBO, [gl.COLOR_ATTACHMENT0])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, fluidBlurHFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fluidTmpATex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, fluidTmpBTex, 0);
      if (!checkFbo(fluidBlurHFBO, [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, fluidBlurVFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fluidRhoTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, fluidPresTex, 0);
      if (!checkFbo(fluidBlurVFBO, [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, fluidSolveFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fluidGradTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, fluidClashTex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, fluidFlagsTex, 0);
      if (!checkFbo(fluidSolveFBO, [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, reduceAddStripeFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, reduceAddStripeTex0, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, reduceAddStripeTex1, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, reduceAddStripeTex2, 0);
      if (!checkFbo(reduceAddStripeFBO, [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, reduceAddFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, reduceAddTex0, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, reduceAddTex1, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, reduceAddTex2, 0);
      if (!checkFbo(reduceAddFBO, [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, reduceMinMaxStripeFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, reduceMinMaxStripeTex, 0);
      if (!checkFbo(reduceMinMaxStripeFBO, [gl.COLOR_ATTACHMENT0])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, reduceMinMaxFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, reduceMinMaxTex, 0);
      if (!checkFbo(reduceMinMaxFBO, [gl.COLOR_ATTACHMENT0])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, contactSumFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, contactSumTex, 0);
      if (!checkFbo(contactSumFBO, [gl.COLOR_ATTACHMENT0])) return cleanup();

      gl.bindFramebuffer(gl.FRAMEBUFFER, contactMinFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, contactMinTex, 0);
      if (!checkFbo(contactMinFBO, [gl.COLOR_ATTACHMENT0])) return cleanup();

      // Programs
      const progFineDensity = mkProg(FINE_DENSITY_VS, FINE_DENSITY_FS);
      const progFineRep = mkProg(FINE_REP_VS, PASS_VEC4_FS);
      const progFluidRaw = mkProg(FLUID_RAW_VS, FLUID_RAW_FS);
      const progFluidBlurH = mkProg(QUAD_VS, FLUID_BLUR_H_FS);
      const progFluidBlurV = mkProg(QUAD_VS, FLUID_BLUR_V_FS);
      const progFluidSolve = mkProg(QUAD_VS, FLUID_SOLVE_FS);
      const progWalkTf = mkProg(WALK_TF_VS, DUMMY_FS, ['outPosVel', 'outPrevState', 'outContact']);
      const progReduceAdd = mkProg(REDUCE_ADD_VS, REDUCE_ADD_FS);
      const progReduceAddMerge = mkProg(QUAD_VS, REDUCE_ADD_MERGE_FS);
      const progReduceMinMax = mkProg(REDUCE_MINMAX_VS, PASS_VEC4_FS);
      const progReduceMinMaxMerge = mkProg(QUAD_VS, REDUCE_MINMAX_MERGE_FS);
      const progContactSum = mkProg(CONTACT_SUM_VS, PASS_VEC4_FS);
      const progContactMin = mkProg(CONTACT_MIN_VS, PASS_VEC4_FS);

      if (
        !progFineDensity || !progFineRep || !progFluidRaw || !progFluidBlurH || !progFluidBlurV ||
        !progFluidSolve || !progWalkTf || !progReduceAdd || !progReduceAddMerge ||
        !progReduceMinMax || !progReduceMinMaxMerge || !progContactSum || !progContactMin
      ) {
        return cleanup();
      }

      // Bind static uniforms once per program
      const invFineCell = 1 / fineCell;
      const invNavCell = 1 / init.navCell;

      gl.useProgram(progFineDensity);
      gl.uniform1f(gl.getUniformLocation(progFineDensity, 'u_invFineCell'), invFineCell);
      gl.uniform1i(gl.getUniformLocation(progFineDensity, 'u_fineCols'), fineCols);
      gl.uniform1i(gl.getUniformLocation(progFineDensity, 'u_fineRows'), fineRows);

      gl.useProgram(progFineRep);
      gl.uniform1f(gl.getUniformLocation(progFineRep, 'u_invFineCell'), invFineCell);
      gl.uniform1i(gl.getUniformLocation(progFineRep, 'u_fineCols'), fineCols);
      gl.uniform1i(gl.getUniformLocation(progFineRep, 'u_fineRows'), fineRows);

      gl.useProgram(progFluidRaw);
      gl.uniform1i(gl.getUniformLocation(progFluidRaw, 'u_blockTex'), 0);
      gl.uniform1f(gl.getUniformLocation(progFluidRaw, 'u_invNavCell'), invNavCell);
      gl.uniform1i(gl.getUniformLocation(progFluidRaw, 'u_navCols'), init.navCols);
      gl.uniform1i(gl.getUniformLocation(progFluidRaw, 'u_navRows'), init.navRows);
      gl.uniform1i(gl.getUniformLocation(progFluidRaw, 'u_fluidCols'), flCols);
      gl.uniform1i(gl.getUniformLocation(progFluidRaw, 'u_fluidRows'), flRows);
      gl.uniform1i(gl.getUniformLocation(progFluidRaw, 'u_fluidShift'), init.fluidShift);

      gl.useProgram(progFluidBlurH);
      gl.uniform1i(gl.getUniformLocation(progFluidBlurH, 'u_fluidRaw'), 0);
      gl.uniform1i(gl.getUniformLocation(progFluidBlurH, 'u_fluidKind'), 1);
      gl.uniform1i(gl.getUniformLocation(progFluidBlurH, 'u_fluidCols'), flCols);
      gl.uniform1f(gl.getUniformLocation(progFluidBlurH, 'u_invCap'), 1 / init.fluidCellCap);

      gl.useProgram(progFluidBlurV);
      gl.uniform1i(gl.getUniformLocation(progFluidBlurV, 'u_fluidTmpA'), 0);
      gl.uniform1i(gl.getUniformLocation(progFluidBlurV, 'u_fluidTmpB'), 1);
      gl.uniform1i(gl.getUniformLocation(progFluidBlurV, 'u_fluidKind'), 2);
      gl.uniform1i(gl.getUniformLocation(progFluidBlurV, 'u_fluidRows'), flRows);

      gl.useProgram(progFluidSolve);
      gl.uniform1i(gl.getUniformLocation(progFluidSolve, 'u_fluidRaw'), 0);
      gl.uniform1i(gl.getUniformLocation(progFluidSolve, 'u_fluidRho'), 1);
      gl.uniform1i(gl.getUniformLocation(progFluidSolve, 'u_fluidPres'), 2);
      gl.uniform1i(gl.getUniformLocation(progFluidSolve, 'u_fluidKind'), 3);
      gl.uniform1i(gl.getUniformLocation(progFluidSolve, 'u_fluidCols'), flCols);
      gl.uniform1i(gl.getUniformLocation(progFluidSolve, 'u_fluidRows'), flRows);

      gl.useProgram(progWalkTf);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_blockTex'), 0);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_navKind'), 1);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_route0'), 2);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_route1'), 3);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fineDensity'), 4);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fineRep'), 5);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fluidGrad'), 6);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fluidClash'), 7);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fluidFlags'), 8);
      gl.uniform1f(gl.getUniformLocation(progWalkTf, 'u_mPerPx'), init.mPerPx);
      gl.uniform1f(gl.getUniformLocation(progWalkTf, 'u_fineCell'), fineCell);
      gl.uniform1f(gl.getUniformLocation(progWalkTf, 'u_invFineCell'), invFineCell);
      gl.uniform1f(gl.getUniformLocation(progWalkTf, 'u_fineDensityScale'), fineDensityScale);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fineCols'), fineCols);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fineRows'), fineRows);
      gl.uniform1f(gl.getUniformLocation(progWalkTf, 'u_navCell'), init.navCell);
      gl.uniform1f(gl.getUniformLocation(progWalkTf, 'u_invNavCell'), invNavCell);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_navCols'), init.navCols);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_navRows'), init.navRows);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fluidCols'), flCols);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fluidRows'), flRows);
      gl.uniform1i(gl.getUniformLocation(progWalkTf, 'u_fluidShift'), init.fluidShift);

      gl.useProgram(progReduceAdd);
      gl.uniform1i(gl.getUniformLocation(progReduceAdd, 'u_blockTex'), 0);
      gl.uniform1i(gl.getUniformLocation(progReduceAdd, 'u_B'), B);

      gl.useProgram(progReduceAddMerge);
      gl.uniform1i(gl.getUniformLocation(progReduceAddMerge, 'u_tex0'), 0);
      gl.uniform1i(gl.getUniformLocation(progReduceAddMerge, 'u_tex1'), 1);
      gl.uniform1i(gl.getUniformLocation(progReduceAddMerge, 'u_tex2'), 2);

      gl.useProgram(progReduceMinMax);
      gl.uniform1i(gl.getUniformLocation(progReduceMinMax, 'u_B'), B);

      gl.useProgram(progReduceMinMaxMerge);
      gl.uniform1i(gl.getUniformLocation(progReduceMinMaxMerge, 'u_tex0'), 0);

      gl.useProgram(progContactSum);
      gl.uniform1i(gl.getUniformLocation(progContactSum, 'u_B'), B);

      gl.useProgram(progContactMin);
      gl.uniform1i(gl.getUniformLocation(progContactMin, 'u_B'), B);

      // PBOs
      const pboBytes = (4 * B + 2 * B * B) * 16;
      const pboRing: WebGLBuffer[] = [];
      for (let i = 0; i < PBO_SLOTS; i++) {
        const p = mkBuf();
        if (!p) return cleanup();
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, p);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, pboBytes, gl.STREAM_READ);
        pboRing.push(p);
      }
      const fluidNavPbo = mkBuf();
      if (!fluidNavPbo) return cleanup();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, fluidNavPbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, 2 * flCols * flRows * 16, gl.STREAM_READ);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

      restoreGlState(gl, saved);

      return new SwarmGpu(gl, init, fineCell, fineCols, fineRows, indices.length, blockReduceWeight, {
        bufPosVel: [bPosVel0, bPosVel1],
        bufPrevState: [bPrev0, bPrev1],
        bufContact: bContact,
        bufMeta: bMeta,
        bufProps: bProps,
        bufJitter: bJitter,
        bufBlk: bBlk,
        bufColor: bColor,
        bufReduceIdx,
        tfObj: [tf0, tf1],
        tfVao: [tfVao0, tfVao1],
        pointBaseVao: [pbVao0, pbVao1],
        reduceBaseVao: [rbVao0, rbVao1],
        reduceContactVao: rcVao,
        quadVao: qVao,
        blockTex,
        navKindTex,
        routeTex: [routeTex0, routeTex1],
        fineDensityTex,
        fineDensityFBO,
        fineRepTex,
        fineRepFBO,
        fluidKindTex,
        fluidRawTex,
        fluidRawFBO,
        fluidTmpATex,
        fluidTmpBTex,
        fluidBlurHFBO,
        fluidRhoTex,
        fluidPresTex,
        fluidBlurVFBO,
        fluidGradTex,
        fluidClashTex,
        fluidFlagsTex,
        fluidSolveFBO,
        reduceAddStripeTex: [reduceAddStripeTex0, reduceAddStripeTex1, reduceAddStripeTex2],
        reduceAddStripeFBO,
        reduceAddTex: [reduceAddTex0, reduceAddTex1, reduceAddTex2],
        reduceAddFBO,
        reduceMinMaxStripeTex,
        reduceMinMaxStripeFBO,
        reduceMinMaxTex,
        reduceMinMaxFBO,
        contactSumTex,
        contactSumFBO,
        contactMinTex,
        contactMinFBO,
        progFineDensity,
        progFineRep,
        progFluidRaw,
        progFluidBlurH,
        progFluidBlurV,
        progFluidSolve,
        progWalkTf,
        progReduceAdd,
        progReduceAddMerge,
        progReduceMinMax,
        progReduceMinMaxMerge,
        progContactSum,
        progContactMin,
        pboRing,
        fluidNavPbo,
      });
    } catch {
      return cleanup();
    }
  }

  get drawBuffers(): GpuDrawBuffers {
    return {
      n: this.n,
      posVel: this.bufPosVel[this.cur],
      prevState: this.bufPrevState[this.cur],
      blk: this.bufBlk,
      color: this.bufColor,
    };
  }

  get lastReadback(): GpuReadback {
    return this.readback;
  }

  uploadNavKind(navKind: Uint8Array, fluidKind: Uint8Array) {
    if (this.disposed) return;
    const gl = this.gl;
    resetUnpackState(gl, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.navKindTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.navCols, this.navRows, gl.RED_INTEGER, gl.UNSIGNED_BYTE, navKind);
    gl.bindTexture(gl.TEXTURE_2D, this.fluidKindTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.fluidCols, this.fluidRows, gl.RED_INTEGER, gl.UNSIGNED_BYTE, fluidKind);
    resetGlState(gl);
  }

  uploadRoute(team: 0 | 1, rgba: Float32Array) {
    if (this.disposed) return;
    const gl = this.gl;
    resetUnpackState(gl, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.routeTex[team]);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.navCols, this.navRows, gl.RGBA, gl.FLOAT, rgba);
    resetGlState(gl);
  }

  uploadRouteFromFields(team: 0 | 1, dist: Float32Array, dx: Float32Array, dy: Float32Array) {
    if (this.disposed) return;
    const navN = this.navCols * this.navRows;
    const buf = this.routeUploadBuf;
    for (let i = 0; i < navN; i++) {
      const o = i * 4;
      const d = dist[i];
      buf[o] = Number.isFinite(d) ? d : 1e9;
      buf[o + 1] = dx[i];
      buf[o + 2] = dy[i];
      buf[o + 3] = 1.0;
    }
    this.uploadRoute(team, buf);
  }

  private pollReadback() {
    if (this.pboInFlight === 0) return;
    const gl = this.gl;
    for (;;) {
      let oldest = -1;
      let minSeq = Infinity;
      for (let s = 0; s < PBO_SLOTS; s++) {
        if (this.pboSync[s] !== null && this.pboSeq[s] < minSeq) {
          minSeq = this.pboSeq[s];
          oldest = s;
        }
      }
      if (oldest < 0) return;
      const sync = this.pboSync[oldest]!;
      const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status !== gl.SIGNALED) return;

      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pboRing[oldest]);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.pboScratch);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteSync(sync);
      this.pboSync[oldest] = null;
      this.pboInFlight--;

      this.unpackReadback(oldest);
    }
  }

  private unpackReadback(slot: number) {
    const B = this.B;
    const rb = this.readback;
    const d = this.pboScratch;
    const prevCx = this.pboPrevCx[slot];
    const prevCy = this.pboPrevCy[slot];
    const bFx = this.pboFx[slot];
    const bFy = this.pboFy[slot];

    const o0 = 0;
    const o1 = B * 4;
    const o2 = B * 8;
    const o3 = B * 12;
    const o4 = B * 16;
    const o5 = B * 16 + B * B * 4;

    for (let b = 0; b < B; b++) {
      const wb = this.blockReduceWeight[b];
      const i4 = b * 4;
      const sx = d[o0 + i4];
      const sy = d[o0 + i4 + 1];
      const cnt = d[o0 + i4 + 2];
      const inR = d[o0 + i4 + 3];

      rb.alive[b] = cnt * wb;
      rb.inRange[b] = Math.round(inR * wb);
      if (cnt > 0.5) {
        rb.cx[b] = sx / cnt;
        rb.cy[b] = sy / cnt;

        const sumA = d[o1 + i4];
        const sumS = d[o1 + i4 + 1];
        const sumA2 = d[o1 + i4 + 2];
        const sumS2 = d[o1 + i4 + 3];
        const mA = sumA / cnt;
        const mS = sumS / cnt;
        const vA = Math.max(0, sumA2 / cnt - mA * mA);
        const vS = Math.max(0, sumS2 / cnt - mS * mS);
        rb.stdAlong[b] = Math.sqrt(vA);
        rb.stdSide[b] = Math.sqrt(vS);
        rb.meanAlong[b] = prevCx[b] * bFx[b] + prevCy[b] * bFy[b] + mA;
        rb.meanSide[b] = -prevCx[b] * bFy[b] + prevCy[b] * bFx[b] + mS;

        const minX = d[o3 + i4];
        const minY = d[o3 + i4 + 1];
        const minNegX = d[o3 + i4 + 2];
        const minNegY = d[o3 + i4 + 3];
        rb.bx0[b] = minX < 1e8 ? minX : 0;
        rb.by0[b] = minY < 1e8 ? minY : 0;
        rb.bx1[b] = minNegX < 1e8 ? -minNegX : 0;
        rb.by1[b] = minNegY < 1e8 ? -minNegY : 0;
      } else {
        rb.cx[b] = 0;
        rb.cy[b] = 0;
        rb.stdAlong[b] = 0;
        rb.stdSide[b] = 0;
        rb.meanAlong[b] = 0;
        rb.meanSide[b] = 0;
        rb.bx0[b] = 0;
        rb.by0[b] = 0;
        rb.bx1[b] = 0;
        rb.by1[b] = 0;
      }

      rb.tier4[b] = d[o2 + i4] * wb;
      rb.tier3[b] = d[o2 + i4 + 1] * wb;
      rb.tier2[b] = d[o2 + i4 + 2] * wb;
      rb.tier1[b] = d[o2 + i4 + 3] * wb;
    }

    for (let a = 0; a < B; a++) {
      const wa = this.blockReduceWeight[a];
      for (let b = 0; b < B; b++) {
        // Texture coordinate (x = a, y = b) -> row b, col a in readPixels
        const texIdx = (b * B + a) * 4;
        const pairIdx = a * B + b;
        rb.contactX[pairIdx] = d[o4 + texIdx] * wa;
        rb.contactY[pairIdx] = d[o4 + texIdx + 1] * wa;
        rb.contactN[pairIdx] = d[o4 + texIdx + 2] * wa;
        const cm = d[o5 + texIdx];
        rb.cmin[pairIdx] = cm < 1e8 ? cm : Infinity;
      }
    }

    rb.tick = this.pboTick[slot];
    rb.valid = true;
  }

  private uploadBlocks(blocks: GpuBlockInputs) {
    const gl = this.gl;
    const B = this.B;
    const bd = this.blockData;
    const stride = GPU_MAX_BLOCKS * 4;
    for (let k = 0; k < B; k++) {
      const o = k * 4;
      // Row 0: speed, hold, reach, state
      bd[o] = blocks.speed[k];
      bd[o + 1] = blocks.hold[k];
      bd[o + 2] = blocks.reach[k];
      bd[o + 3] = blocks.state[k];
      // Row 1: fx, fy, gap, shooter
      const r1 = stride + o;
      bd[r1] = blocks.fx[k];
      bd[r1 + 1] = blocks.fy[k];
      bd[r1 + 2] = blocks.gap[k];
      bd[r1 + 3] = blocks.shooter[k];
      // Row 2: anchorX, anchorY, files, gapY
      const r2 = stride * 2 + o;
      bd[r2] = blocks.anchorX[k];
      bd[r2 + 1] = blocks.anchorY[k];
      bd[r2 + 2] = blocks.files[k];
      bd[r2 + 3] = blocks.gapY[k];
      // Row 3: prevCx, prevCy, area, weight
      const r3 = stride * 3 + o;
      bd[r3] = blocks.prevCx[k];
      bd[r3 + 1] = blocks.prevCy[k];
      bd[r3 + 2] = blocks.area[k];
      bd[r3 + 3] = blocks.weight[k];
      // Row 4: killP4, killP3, killP2, killP1
      const r4 = stride * 4 + o;
      bd[r4] = blocks.killP4[k];
      bd[r4 + 1] = blocks.killP3[k];
      bd[r4 + 2] = blocks.killP2[k];
      bd[r4 + 3] = blocks.killP1[k];
      // Row 5: killP0, blockReduceWeight, 0, 0
      const r5 = stride * 5 + o;
      bd[r5] = blocks.killP0[k];
      bd[r5 + 1] = this.blockReduceWeight[k];
      bd[r5 + 2] = 0;
      bd[r5 + 3] = 0;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blockTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GPU_MAX_BLOCKS, 6, gl.RGBA, gl.FLOAT, bd.subarray(0, stride * 6));
  }

  stepTick(tick: number, ms: number, blocks: GpuBlockInputs, fieldOk0: boolean, fieldOk1: boolean, doReadback = true) {
    if (this.disposed) return;
    const gl = this.gl;

    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    resetUnpackState(gl, 1);

    // 1. Poll previous PBO readbacks (non-blocking)
    this.pollReadback();

    // Upload per-block uniforms into blockTex
    this.uploadBlocks(blocks);

    const cur = this.cur;
    const n = this.n;
    const B = this.B;
    const rc = this.reduceIndexCount;

    // 2. Pass 1: Fine Density Splat (RG16F, additive)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fineDensityFBO);
    gl.viewport(0, 0, this.fineCols, this.fineRows);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.progFineDensity);
    gl.bindVertexArray(this.pointBaseVao[cur]);
    gl.drawArrays(gl.POINTS, 0, n);

    // 3. Pass 2: Fine Representative (RGBA32F, no depth test)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fineRepFBO);
    gl.viewport(0, 0, 2 * this.fineCols, this.fineRows);
    gl.disable(gl.BLEND);
    gl.clearColor(-1, -1, -1, -1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.progFineRep);
    gl.bindVertexArray(this.pointBaseVao[cur]);
    gl.drawArrays(gl.POINTS, 0, n);

    // 4. Pass 3: FluidField on GPU (every 2nd tick after initial solve)
    if (this.fluidTicks === 0 || (tick & 1) === 1) {
      // Pass 3a: fluidRawFBO (2*fluidCols x fluidRows, additive)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fluidRawFBO);
      gl.viewport(0, 0, 2 * this.fluidCols, this.fluidRows);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.blockTex);
      gl.useProgram(this.progFluidRaw);
      gl.bindVertexArray(this.reduceBaseVao[cur]);
      if (rc > 0) gl.drawElements(gl.POINTS, rc, gl.UNSIGNED_INT, 0);

      // Pass 3b: Horizontal 5-tap blur -> MRT (fluidTmpA, fluidTmpB)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fluidBlurHFBO);
      gl.viewport(0, 0, this.fluidCols, this.fluidRows);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidRawTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidKindTex);
      gl.useProgram(this.progFluidBlurH);
      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Pass 3c: Vertical 5-tap blur -> MRT (fluidRho, fluidPres)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fluidBlurVFBO);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidTmpATex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidTmpBTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidKindTex);
      gl.useProgram(this.progFluidBlurV);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Pass 3d: Fluid solve -> MRT (fluidGrad, fluidClash, fluidFlags)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fluidSolveFBO);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidRawTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidRhoTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidPresTex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidKindTex);
      gl.useProgram(this.progFluidSolve);
      gl.uniform1f(this.uFluidSolveMeanW, blocks.meanWeight);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    this.fluidTicks++;

    // 5. Pass 4: 1:1 Per-Soldier Walk + Deaths (Transform Feedback)
    // Not the screen (null): a draw call there, even one that paints nothing, can make the browser show a new, empty
    // screen picture if the map is not redrawn in the same screen refresh. This runs 10 times a second. Likely cause of
    // the blinking recorded on 2026-12-07 (not reproduced by a test). Any off-screen target the pass does not read will
    // do; RASTERIZER_DISCARD keeps it unwritten.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.contactMinFBO);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.useProgram(this.progWalkTf);
    gl.uniform1i(this.uWalkTick, tick);
    gl.uniform1f(this.uWalkMs, ms);
    gl.uniform2f(this.uWalkFieldOk, fieldOk0 ? 1.0 : 0.0, fieldOk1 ? 1.0 : 0.0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blockTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.navKindTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.routeTex[0]);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.routeTex[1]);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.fineDensityTex);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.fineRepTex);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.fluidGradTex);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.fluidClashTex);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D, this.fluidFlagsTex);

    const next = 1 - cur;
    gl.bindVertexArray(this.tfVao[cur]);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.tfObj[next]);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, n);
    gl.endTransformFeedback();
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.disable(gl.RASTERIZER_DISCARD);

    this.cur = next;

    // 6. Pass 5: 64-Way Striped + Balanced Reduction FBOs + Non-Blocking PBO Enqueue
    const slot = this.pboWriteIdx;
    if (doReadback && this.pboSync[slot] === null) {
      // Pass 5a-1: reduceAddStripeFBO (B x 64, 3 MRT RGBA32F, additive)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduceAddStripeFBO);
      gl.viewport(0, 0, B, 64);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.blockTex);
      gl.useProgram(this.progReduceAdd);
      gl.bindVertexArray(this.reduceBaseVao[next]);
      if (rc > 0) gl.drawElements(gl.POINTS, rc, gl.UNSIGNED_INT, 0);

      // Pass 5a-2: merge 64 stripes -> reduceAddFBO (B x 1, no blend)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduceAddFBO);
      gl.viewport(0, 0, B, 1);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.reduceAddStripeTex[0]);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.reduceAddStripeTex[1]);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.reduceAddStripeTex[2]);
      gl.useProgram(this.progReduceAddMerge);
      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Pass 5b-1: reduceMinMaxStripeFBO (B x 64, RGBA32F, MIN)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduceMinMaxStripeFBO);
      gl.viewport(0, 0, B, 64);
      gl.enable(gl.BLEND);
      gl.clearColor(1e9, 1e9, 1e9, 1e9);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendEquation(gl.MIN);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.progReduceMinMax);
      gl.bindVertexArray(this.reduceBaseVao[next]);
      if (rc > 0) gl.drawElements(gl.POINTS, rc, gl.UNSIGNED_INT, 0);

      // Pass 5b-2: merge 64 stripes -> reduceMinMaxFBO (B x 1, no blend)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduceMinMaxFBO);
      gl.viewport(0, 0, B, 1);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.reduceMinMaxStripeTex);
      gl.useProgram(this.progReduceMinMaxMerge);
      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Pass 5c: contactSumFBO (B x B, RGBA32F, additive)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.contactSumFBO);
      gl.viewport(0, 0, B, B);
      gl.enable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.progContactSum);
      gl.bindVertexArray(this.reduceContactVao);
      if (rc > 0) gl.drawElements(gl.POINTS, rc, gl.UNSIGNED_INT, 0);

      // Pass 5d: contactMinFBO (B x B, RGBA32F, MIN)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.contactMinFBO);
      gl.viewport(0, 0, B, B);
      gl.clearColor(1e9, 1e9, 1e9, 1e9);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendEquation(gl.MIN);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.progContactMin);
      gl.bindVertexArray(this.reduceContactVao);
      if (rc > 0) gl.drawElements(gl.POINTS, rc, gl.UNSIGNED_INT, 0);

      // Async PBO Readback Enqueue
      this.pboWriteIdx = (slot + 1) % PBO_SLOTS;
      this.pboTick[slot] = tick;
      this.pboSeq[slot] = this.pboNextSeq++;
      this.pboPrevCx[slot].set(blocks.prevCx.subarray(0, B));
      this.pboPrevCy[slot].set(blocks.prevCy.subarray(0, B));
      this.pboFx[slot].set(blocks.fx.subarray(0, B));
      this.pboFy[slot].set(blocks.fy.subarray(0, B));

      const offs = this.pboOffsets;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pboRing[slot]);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduceAddFBO);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, B, 1, gl.RGBA, gl.FLOAT, offs[0]);
      gl.readBuffer(gl.COLOR_ATTACHMENT1);
      gl.readPixels(0, 0, B, 1, gl.RGBA, gl.FLOAT, offs[1]);
      gl.readBuffer(gl.COLOR_ATTACHMENT2);
      gl.readPixels(0, 0, B, 1, gl.RGBA, gl.FLOAT, offs[2]);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduceMinMaxFBO);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, B, 1, gl.RGBA, gl.FLOAT, offs[3]);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.contactSumFBO);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, B, B, gl.RGBA, gl.FLOAT, offs[4]);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.contactMinFBO);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, B, B, gl.RGBA, gl.FLOAT, offs[5]);

      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.pboSync[slot] = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      this.pboInFlight++;
      gl.flush();
    }

    resetGlState(gl);
  }

  enqueueFluidNavReadback(team: 0 | 1) {
    if (this.disposed || this.fluidNavSync !== null) return;
    const gl = this.gl;
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.fluidNavPbo);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fluidRawFBO);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels((1 - team) * this.fluidCols, 0, this.fluidCols, this.fluidRows, gl.RGBA, gl.FLOAT, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fluidSolveFBO);
    gl.readBuffer(gl.COLOR_ATTACHMENT2);
    gl.readPixels(0, 0, this.fluidCols, this.fluidRows, gl.RGBA, gl.FLOAT, this.fluidCols * this.fluidRows * 16);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);

    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.fluidNavTeam = team;
    this.fluidNavSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    resetGlState(gl);
  }

  pollFluidNavReadback(): GpuFluidNavReadback | null {
    if (this.disposed || this.fluidNavSync === null) return null;
    const gl = this.gl;
    if (gl.getSyncParameter(this.fluidNavSync, gl.SYNC_STATUS) !== gl.SIGNALED) return null;

    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.fluidNavPbo);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.fluidNavScratch);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteSync(this.fluidNavSync);
    this.fluidNavSync = null;
    resetGlState(gl);

    const fluidN = this.fluidCols * this.fluidRows;
    const s = this.fluidNavScratch;
    const occ = this.fluidNavOcc;
    const cong = this.fluidNavCong;
    const base = fluidN * 4;
    const ch = 2 + this.fluidNavTeam;
    for (let i = 0; i < fluidN; i++) {
      occ[i] = s[i * 4] > 0.5 ? 1 : 0;
      const c = Math.round(s[base + i * 4 + ch]);
      cong[i] = c <= 0 ? 0 : c >= 255 ? 255 : c;
    }
    return { team: this.fluidNavTeam, occ, cong };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    const saved = saveGlState(gl);

    for (let s = 0; s < PBO_SLOTS; s++) {
      if (this.pboSync[s]) {
        gl.deleteSync(this.pboSync[s]!);
        this.pboSync[s] = null;
      }
      gl.deleteBuffer(this.pboRing[s]);
    }
    this.pboInFlight = 0;
    if (this.fluidNavSync) {
      gl.deleteSync(this.fluidNavSync);
      this.fluidNavSync = null;
    }
    gl.deleteBuffer(this.fluidNavPbo);

    gl.deleteFramebuffer(this.fineDensityFBO);
    gl.deleteFramebuffer(this.fineRepFBO);
    gl.deleteFramebuffer(this.fluidRawFBO);
    gl.deleteFramebuffer(this.fluidBlurHFBO);
    gl.deleteFramebuffer(this.fluidBlurVFBO);
    gl.deleteFramebuffer(this.fluidSolveFBO);
    gl.deleteFramebuffer(this.reduceAddStripeFBO);
    gl.deleteFramebuffer(this.reduceAddFBO);
    gl.deleteFramebuffer(this.reduceMinMaxStripeFBO);
    gl.deleteFramebuffer(this.reduceMinMaxFBO);
    gl.deleteFramebuffer(this.contactSumFBO);
    gl.deleteFramebuffer(this.contactMinFBO);

    gl.deleteTexture(this.blockTex);
    gl.deleteTexture(this.navKindTex);
    gl.deleteTexture(this.routeTex[0]);
    gl.deleteTexture(this.routeTex[1]);
    gl.deleteTexture(this.fineDensityTex);
    gl.deleteTexture(this.fineRepTex);
    gl.deleteTexture(this.fluidKindTex);
    gl.deleteTexture(this.fluidRawTex);
    gl.deleteTexture(this.fluidTmpATex);
    gl.deleteTexture(this.fluidTmpBTex);
    gl.deleteTexture(this.fluidRhoTex);
    gl.deleteTexture(this.fluidPresTex);
    gl.deleteTexture(this.fluidGradTex);
    gl.deleteTexture(this.fluidClashTex);
    gl.deleteTexture(this.fluidFlagsTex);
    gl.deleteTexture(this.reduceAddStripeTex[0]);
    gl.deleteTexture(this.reduceAddStripeTex[1]);
    gl.deleteTexture(this.reduceAddStripeTex[2]);
    gl.deleteTexture(this.reduceAddTex[0]);
    gl.deleteTexture(this.reduceAddTex[1]);
    gl.deleteTexture(this.reduceAddTex[2]);
    gl.deleteTexture(this.reduceMinMaxStripeTex);
    gl.deleteTexture(this.reduceMinMaxTex);
    gl.deleteTexture(this.contactSumTex);
    gl.deleteTexture(this.contactMinTex);

    gl.deleteTransformFeedback(this.tfObj[0]);
    gl.deleteTransformFeedback(this.tfObj[1]);
    gl.deleteVertexArray(this.tfVao[0]);
    gl.deleteVertexArray(this.tfVao[1]);
    gl.deleteVertexArray(this.pointBaseVao[0]);
    gl.deleteVertexArray(this.pointBaseVao[1]);
    gl.deleteVertexArray(this.reduceBaseVao[0]);
    gl.deleteVertexArray(this.reduceBaseVao[1]);
    gl.deleteVertexArray(this.reduceContactVao);
    gl.deleteVertexArray(this.quadVao);

    gl.deleteBuffer(this.bufPosVel[0]);
    gl.deleteBuffer(this.bufPosVel[1]);
    gl.deleteBuffer(this.bufPrevState[0]);
    gl.deleteBuffer(this.bufPrevState[1]);
    gl.deleteBuffer(this.bufContact);
    gl.deleteBuffer(this.bufMeta);
    gl.deleteBuffer(this.bufProps);
    gl.deleteBuffer(this.bufJitter);
    gl.deleteBuffer(this.bufBlk);
    gl.deleteBuffer(this.bufColor);
    gl.deleteBuffer(this.bufReduceIdx);

    gl.deleteProgram(this.progFineDensity);
    gl.deleteProgram(this.progFineRep);
    gl.deleteProgram(this.progFluidRaw);
    gl.deleteProgram(this.progFluidBlurH);
    gl.deleteProgram(this.progFluidBlurV);
    gl.deleteProgram(this.progFluidSolve);
    gl.deleteProgram(this.progWalkTf);
    gl.deleteProgram(this.progReduceAdd);
    gl.deleteProgram(this.progReduceAddMerge);
    gl.deleteProgram(this.progReduceMinMax);
    gl.deleteProgram(this.progReduceMinMaxMerge);
    gl.deleteProgram(this.progContactSum);
    gl.deleteProgram(this.progContactMin);

    restoreGlState(gl, saved);
  }
}
