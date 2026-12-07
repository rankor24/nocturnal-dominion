/**
 * Reworked building collapse for the map view (switch: lib/battle/fxLook.ts, `?fx=v2`). Picture only: it reads the
 * battle's ground and soldiers and changes nothing in them.
 *
 * A fallen building leaves a lumpy mound of broken masonry on its own footprint (painted as brick, stone, plaster and
 * timber in the shader), loose pieces (blocks, wall slabs, beams, roof tiles) that fall and come to rest on it, and
 * dust: a surge rolling out along the streets, billows, a haze that hangs on, small kicks under men walking over it.
 * The kicks ask the battle where a man stands now (BattleSim.posOf). In the huge battles run on the graphics card the
 * answer is approximate: a spot inside his regiment, not his own.
 * The same mound heights go to the battle layer, so soldiers climb over the rubble instead of wading through it.
 */
import type * as maplibregl from 'maplibre-gl';
import type { BattleSim } from './battleSim';
import { GROUND, type GroundData } from './ground';
import type { FieldHeights, FieldMapping } from './mapBattleLayer';

const FALL_MS = 2200;        // as components/battle/MapBattleView.tsx: how long the walls take to come down
const MAX_PIECES = 60000;    // about 300 fallen houses before the oldest heap starts to lose its loose pieces
const MAX_DUST = 2400;
const GRAVITY = 9.8e-6;      // metres per ms²
const STAND_CELL_M = 1.5;    // the standing-height grid the soldiers read
const STAND_MAX = 1536;      // texels per side at most
const LIFT_M = 0.12;         // the mound's skirt sits just above the street
const OLD = -1e12;           // born long ago: a ruin from an earlier battle

export interface RuinsV2 {
  /** Drawn under the soldiers: mounds and loose pieces. */
  readonly under: maplibregl.CustomLayerInterface;
  /** Drawn over the soldiers: dust. */
  readonly over: maplibregl.CustomLayerInterface;
  /** The ground of this battle (a new object starts a new battle). Ruins of earlier battles appear at once. */
  setScene: (ground: GroundData | null, mapping: FieldMapping | null) => void;
  /** Terrain heights as the map read them (takes the place of the battle layer's own setHeights). */
  setTerrain: (heights: FieldHeights | null) => void;
  /** Building `id` (map feature id) falls now. */
  collapse: (id: number) => void;
  /** Move the falling pieces and the dust on by `ms` of battle time. */
  advance: (ms: number) => void;
}

interface Ruin {
  x0: number; y0: number;        // field px of grid node (0, 0)
  step: number;                  // field px between nodes
  nx: number; ny: number;
  h: Float32Array;               // mound height per node, m
  cover: Float32Array;           // 0..1: how solid the debris is there
  cx: number; cy: number; radiusM: number; tallM: number;
  born: number;
  smokeMs: number;
  vao: WebGLVertexArrayObject | null; vbo: WebGLBuffer | null; ibo: WebGLBuffer | null; count: number; stale: boolean;
}

interface Dust {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  size: number; grow: number; age: number; life: number; alpha: number; color: number; rot: number; drag: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const hash = (x: number, y: number) => {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};
/** Smooth value noise, 0..1. */
const noise = (x: number, y: number) => {
  const i = Math.floor(x), j = Math.floor(y), tx = smooth(x - i), ty = smooth(y - j);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
};

/** a * b for column-major 4x4 matrices, in double precision. */
const mul = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = sum;
  }
  return out;
};

const program = (gl: WebGL2RenderingContext, vs: string, fs: string) => {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`ruins shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`ruins program: ${gl.getProgramInfoLog(p)}`);
  return p;
};

// ---------------------------------------------------------------- shaders

const MOUND_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_grow;
uniform float u_mpp;
in vec2 a_xy;
in float a_base;
in float a_h;
in float a_cover;
out vec3 v_m;
out float v_cover;
out float v_h;
void main() {
  float z = a_base + a_h * u_grow;
  v_m = vec3(a_xy.x * u_mpp, -a_xy.y * u_mpp, z);
  v_cover = a_cover * smoothstep(0.0, 0.5, u_grow);
  v_h = a_h;
  gl_Position = u_matrix * vec4(a_xy, z, 1.0);
}`;

// Broken masonry: angular lumps (two sizes of cell pattern, mixed in patches), dark gaps, a coat of dust lying in
// drifts over much of it, lit like the city.
const MOUND_FS = `#version 300 es
precision highp float;
uniform vec3 u_light;
in vec3 v_m;
in float v_cover;
in float v_h;
out vec4 outColor;
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0)), f.x), f.y);
}
/* x: gap to the next lump, y: this lump's own number */
vec2 lumps(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)), c = i + g;
    vec2 r = g + vec2(h21(c), h21(c + 19.7)) - f;
    float d = abs(r.x) * 0.8 + abs(r.y) * 0.8 + length(r) * 0.35;   // angular, not round
    if (d < d1) { d2 = d1; d1 = d; id = h21(c + 5.3); } else if (d < d2) d2 = d;
  }
  return vec2(d2 - d1, id);
}
void main() {
  if (v_cover < 0.03) discard;
  vec2 w = v_m.xy + vec2(0.8, 0.6) * v_m.z + vec2(vnoise(v_m.xy * 1.7), vnoise(v_m.xy * 1.7 + 41.0)) * 0.35;   // crooked edges, no smear down steep sides
  vec2 fine = lumps(w / 0.36);
  vec2 big = lumps(mat2(0.8, -0.6, 0.6, 0.8) * w / 1.15);
  bool large = big.y > 0.80 && big.x > 0.10;                                           // slabs lying among the small stuff
  float id = large ? fract(big.y * 7.31) : fine.y;
  float gap = smoothstep(0.02, 0.28, large ? big.x - 0.08 : fine.x);
  vec3 mat = id < 0.30 ? vec3(0.37, 0.21, 0.16)   // brick
           : id < 0.52 ? vec3(0.25, 0.16, 0.14)   // burnt brick
           : id < 0.76 ? vec3(0.28, 0.25, 0.25)   // stone
           : id < 0.88 ? vec3(0.41, 0.35, 0.31)   // plaster
           :             vec3(0.16, 0.10, 0.08);  // timber
  vec3 col = mat * mix(0.62, 1.0, gap) * (0.70 + 0.6 * vnoise(v_m.xy * 6.0));
  float far = clamp(length(fwidth(v_m.xy)) * 2.4 - 0.45, 0.0, 1.0);                    // lumps under a pixel: their average
  col = mix(col, vec3(0.27, 0.20, 0.18), far);
  float drift = smoothstep(0.34, 0.72, vnoise(v_m.xy * 0.28) * 0.7 + vnoise(v_m.xy * 0.9) * 0.3);
  col = mix(col, vec3(0.29, 0.25, 0.24) * (0.8 + 0.45 * vnoise(v_m.xy * 3.0)), drift * 0.70);
  vec3 n = normalize(cross(dFdx(v_m), dFdy(v_m)));
  if (n.z < 0.0) n = -n;
  col *= 0.24 + 1.30 * max(dot(n, u_light), 0.0);
  col *= vec3(0.98, 0.94, 1.03);                                  // the city's night light
  col *= mix(0.55, 1.18, clamp(v_h / 2.4, 0.0, 1.0));             // darker in the hollows
  col = mix(vec3(0.17, 0.145, 0.165), col, smoothstep(0.40, 0.95, v_cover));  // the edge is a skirt of dust
  outColor = vec4(col, smoothstep(0.03, 0.55, v_cover));
}`;

const PIECE_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_mpp;
in vec3 a_corner;
in vec3 i_pos;
in vec3 i_rot;
in vec3 i_size;
in vec3 i_color;
out vec3 v_m;
out vec3 v_color;
float h(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  float s = float(gl_InstanceID % 977) * 13.17 + float(gl_VertexID) * 7.31;
  vec3 l = a_corner * (vec3(0.68) + 0.64 * vec3(h(s), h(s + 1.0), h(s + 2.0))) * i_size;   // no two alike
  vec3 c = cos(i_rot), n = sin(i_rot);
  l = vec3(l.x, c.x * l.y - n.x * l.z, n.x * l.y + c.x * l.z);
  l = vec3(c.y * l.x + n.y * l.z, l.y, -n.y * l.x + c.y * l.z);
  l = vec3(c.z * l.x - n.z * l.y, n.z * l.x + c.z * l.y, l.z);
  vec3 w = vec3(i_pos.x + l.x / u_mpp, i_pos.y - l.y / u_mpp, i_pos.z + l.z);   // field px across, metres up
  v_m = vec3(w.x * u_mpp, -w.y * u_mpp, w.z);
  v_color = i_color;
  gl_Position = u_matrix * vec4(w, 1.0);
}`;

const PIECE_FS = `#version 300 es
precision highp float;
uniform vec3 u_light;
in vec3 v_m;
in vec3 v_color;
out vec4 outColor;
void main() {
  vec3 n = normalize(cross(dFdx(v_m), dFdy(v_m)));
  vec3 col = v_color * (0.34 + 1.20 * max(dot(n, u_light), 0.0));
  col *= vec3(0.97, 0.93, 1.03);
  outColor = vec4(col, 1.0);
}`;

const DUST_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_k;
uniform float u_max;
in vec3 a_pos;
in vec4 a_color;
in float a_size;
in float a_rot;
out vec4 v_color;
out float v_rot;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  // a cloud has body: test its depth from its upper side, so the street does not slice it flat along the bottom
  vec4 top = u_matrix * vec4(a_pos + vec3(0.0, 0.0, a_size * 0.6), 1.0);
  gl_Position.z = top.z / max(0.0001, top.w) * gl_Position.w;
  gl_PointSize = clamp(u_k * a_size / max(0.0001, gl_Position.w), 1.0, u_max);
  v_color = a_color;
  v_rot = a_rot;
}`;

const DUST_FS = `#version 300 es
precision mediump float;
uniform sampler2D u_puff;
in vec4 v_color;
in float v_rot;
out vec4 outColor;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float c = cos(v_rot), s = sin(v_rot);
  float a = texture(u_puff, mat2(c, -s, s, c) * q + 0.5).a;
  outColor = vec4(v_color.rgb * (1.2 - 0.45 * gl_PointCoord.y), v_color.a * a);   // lit from above
}`;

/** A cloud puff: a soft round falloff broken up by noise. */
const puffPixels = (n: number) => {
  const px = new Uint8Array(n * n * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot(x - n / 2, y - n / 2) / (n / 2);
    const lumps = 0.6 * noise(x / 17, y / 17) + 0.3 * noise(x / 8, y / 8) + 0.1 * noise(x / 4, y / 4);
    const edge = Math.max(0, 1 - (r * (1.35 - 0.7 * lumps)) ** 2);
    px[(y * n + x) * 4 + 3] = Math.round(255 * clamp(edge * edge * (0.45 + 1.1 * lumps), 0, 1) * (r < 0.98 ? 1 : 0));
  }
  return px;
};

// Piece colours, 0..1: the same brick, stone, plaster, tile and timber as the mound.
const BLOCK = [[0.36, 0.20, 0.16], [0.24, 0.14, 0.13], [0.27, 0.24, 0.26], [0.36, 0.31, 0.29], [0.19, 0.16, 0.17]];
const TILE = [[0.38, 0.17, 0.14], [0.30, 0.14, 0.13]];
const TIMBER = [[0.15, 0.10, 0.07], [0.21, 0.14, 0.10]];
const SLAB = [[0.34, 0.30, 0.29], [0.28, 0.22, 0.23], [0.32, 0.21, 0.18]];
const DUSTS = [0x8d8290, 0x766b76, 0x9c9094, 0x857a7e];
const SMOKE = 0x2c2630;      // the black smoke of the upgraded shell burst (lib/battle/fxV2Map.ts)

const CORNERS = new Float32Array([-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1].map(v => v / 2));
const CUBE = new Uint16Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);

const STRIDE = 12;           // x, y, z, rx, ry, rz, sx, sy, sz, r, g, b

export const createRuinsV2 = (opts: { standOn: (heights: FieldHeights | null) => void; sim: () => BattleSim | null }): RuinsV2 => {
  let map: maplibregl.Map | null = null;
  let ground: GroundData | null = null;
  let mapping: FieldMapping | null = null;
  let model: Float64Array | null = null;
  let light = [0, 0, 1];
  let mpp = 1;
  let terrain: FieldHeights | null = null;
  let clock = 0;
  let ruins: Ruin[] = [];
  let byBuilding: number[][] = [];
  let fallen = new Uint8Array(0);          // ground cells that are now debris
  const down = new Set<number>();          // buildings already fallen here

  // standing heights (terrain + rubble)
  let sCols = 0, sRows = 0;
  let base = new Float32Array(0), rubble = new Float32Array(0), stand = new Float32Array(0);
  let standStale = false, standWait = 0;

  // loose pieces
  const inst = new Float32Array(MAX_PIECES * STRIDE);
  const vel = new Float32Array(MAX_PIECES * 3);
  const spin = new Float32Array(MAX_PIECES * 3);
  const size = new Float32Array(MAX_PIECES * 3);
  const wait = new Float32Array(MAX_PIECES);
  const state = new Uint8Array(MAX_PIECES);      // 0 at rest, 1 still part of the wall, 2 falling, 3 falling after a bounce
  const home = new Int32Array(MAX_PIECES);
  let pieces = 0, nextPiece = 0;
  let lo = MAX_PIECES, hi = -1;                  // the pieces changed since the last upload
  const touch = (i: number) => { if (i < lo) lo = i; if (i > hi) hi = i; };

  let dust: Dust[] = [];
  let kickWait = 0;

  // GL
  let moundProg: WebGLProgram | null = null, pieceProg: WebGLProgram | null = null, dustProg: WebGLProgram | null = null;
  let pieceVao: WebGLVertexArrayObject | null = null, dustVao: WebGLVertexArrayObject | null = null;
  let pieceBuf: WebGLBuffer | null = null, dustBuf: WebGLBuffer | null = null, puffTex: WebGLTexture | null = null;
  let maxPoint = 64;
  const owned: WebGLBuffer[] = [];

  const terrainAt = (x: number, y: number) => {
    const t = terrain;
    if (!t) return 0;
    const fx = clamp((x / t.width) * (t.cols - 1), 0, t.cols - 1.001), fy = clamp((y / t.height) * (t.rows - 1), 0, t.rows - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, d = t.data, c = t.cols;
    return d[j * c + i] * (1 - tx) * (1 - ty) + d[j * c + i + 1] * tx * (1 - ty) + d[(j + 1) * c + i] * (1 - tx) * ty + d[(j + 1) * c + i + 1] * tx * ty;
  };

  const cellAt = (x: number, y: number) => {
    const g = ground!;
    const c = Math.floor(x / g.cell), r = Math.floor(y / g.cell);
    return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
  };

  const moundAt = (r: Ruin, x: number, y: number) => {
    const fx = (x - r.x0) / r.step, fy = (y - r.y0) / r.step;
    if (fx < 0 || fy < 0 || fx >= r.nx - 1 || fy >= r.ny - 1) return 0;
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, k = j * r.nx + i;
    return r.h[k] * (1 - tx) * (1 - ty) + r.h[k + 1] * tx * (1 - ty) + r.h[k + r.nx] * (1 - tx) * ty + r.h[k + r.nx + 1] * tx * ty;
  };

  // ------------------------------------------------------------ standing heights

  const resampleBase = () => {
    if (!mapping || !sCols) return;
    const { fieldWidth: w, fieldHeight: h } = mapping.p;
    for (let j = 0; j < sRows; j++) for (let i = 0; i < sCols; i++) {
      const k = j * sCols + i;
      base[k] = terrainAt((i / (sCols - 1)) * w, (j / (sRows - 1)) * h);
      stand[k] = base[k] + rubble[k];
    }
  };

  const initStand = () => {
    if (!mapping) return;
    const { widthM, depthM } = mapping.p;
    const cell = Math.max(STAND_CELL_M, Math.max(widthM, depthM) / (STAND_MAX - 1));
    sCols = Math.ceil(widthM / cell) + 1;
    sRows = Math.ceil(depthM / cell) + 1;
    base = new Float32Array(sCols * sRows);
    rubble = new Float32Array(sCols * sRows);
    stand = new Float32Array(sCols * sRows);
    resampleBase();
  };

  const stamp = (r: Ruin) => {
    if (!mapping) return;
    const { fieldWidth: w, fieldHeight: h } = mapping.p;
    const sx = (sCols - 1) / w, sy = (sRows - 1) / h;
    const i0 = Math.max(0, Math.floor(r.x0 * sx)), i1 = Math.min(sCols - 1, Math.ceil((r.x0 + r.step * (r.nx - 1)) * sx));
    const j0 = Math.max(0, Math.floor(r.y0 * sy)), j1 = Math.min(sRows - 1, Math.ceil((r.y0 + r.step * (r.ny - 1)) * sy));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * sCols + i;
      rubble[k] = Math.max(rubble[k], moundAt(r, i / sx, j / sy) * 0.85);  // feet sink a little into the loose stuff
      stand[k] = base[k] + rubble[k];
    }
    standStale = true;
  };

  /** The height a man stands on at field px (x, y): terrain plus whatever has fallen there. */
  const standAt = (x: number, y: number) => {
    if (!mapping || !sCols) return terrainAt(x, y);
    const i = clamp(Math.round((x / mapping.p.fieldWidth) * (sCols - 1)), 0, sCols - 1);
    const j = clamp(Math.round((y / mapping.p.fieldHeight) * (sRows - 1)), 0, sRows - 1);
    return stand[j * sCols + i];
  };

  /** A new object each time, so the layers that cache the heights as a texture read them again. */
  const publish = () => {
    standStale = false;
    if (!ruins.length || !mapping) { opts.standOn(terrain); return; }
    opts.standOn({ cols: sCols, rows: sRows, width: mapping.p.fieldWidth, height: mapping.p.fieldHeight, data: stand });
  };

  // ------------------------------------------------------------ a fall

  const buildRuin = (cells: number[], tallM: number, born: number): Ruin => {
    const g = ground!, c = g.cell, own = new Set(cells);
    let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity, sumX = 0, sumY = 0;
    for (const k of cells) {
      const col = k % g.cols, row = (k / g.cols) | 0;
      c0 = Math.min(c0, col); c1 = Math.max(c1, col); r0 = Math.min(r0, row); r1 = Math.max(r1, row);
      sumX += col + 0.5; sumY += row + 0.5;
    }
    const margin = 3 / mpp, x0 = c0 * c - margin, y0 = r0 * c - margin, x1 = (c1 + 1) * c + margin, y1 = (r1 + 1) * c + margin;
    const stepM = Math.max(0.9, (Math.max(x1 - x0, y1 - y0) * mpp) / 64), step = stepM / mpp;
    const nx = Math.ceil((x1 - x0) / step) + 1, ny = Math.ceil((y1 - y0) / step) + 1;
    const inside = new Uint8Array(nx * ny), walled = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * step, y = y0 + j * step, mx = x * mpp, my = y * mpp;
      // a ragged edge: look a little off the node, so the ground grid's squares do not show as stairs
      const at = cellAt(x + (noise(mx * 0.45, my * 0.45) - 0.5) * c * 1.8, y + (noise(mx * 0.45 + 31, my * 0.45 + 7) - 0.5) * c * 1.8);
      if (at >= 0 && own.has(at)) inside[j * nx + i] = 1;
      const raw = cellAt(x, y);
      if (raw >= 0 && !own.has(raw) && !fallen[raw] && g.owner[raw] && g.kind[raw] === GROUND.BUILDING) walled[j * nx + i] = 1;
    }
    /** Metres from every node to the nearest node of the other sort (two sweeps). */
    const reach = (from: number) => {
      const d = new Float32Array(nx * ny);
      for (let k = 0; k < d.length; k++) d[k] = inside[k] === from ? 0 : 1e6;
      const diag = stepM * 1.414;
      const relax = (k: number, n: number, cost: number) => { if (d[n] + cost < d[k]) d[k] = d[n] + cost; };
      for (let j = 1; j < ny; j++) for (let i = 1; i < nx - 1; i++) { const k = j * nx + i; relax(k, k - 1, stepM); relax(k, k - nx, stepM); relax(k, k - nx - 1, diag); relax(k, k - nx + 1, diag); }
      for (let j = ny - 2; j >= 0; j--) for (let i = nx - 2; i >= 1; i--) { const k = j * nx + i; relax(k, k + 1, stepM); relax(k, k + nx, stepM); relax(k, k + nx + 1, diag); relax(k, k + nx - 1, diag); }
      return d;
    };
    const depth = reach(0), spill = reach(1);
    const peak = clamp(0.11 * tallM, 0.9, 2.0);
    const h = new Float32Array(nx * ny), cover = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, mx = (x0 + i * step) * mpp, my = (y0 + j * step) * mpp;
      if (walled[k] || i === 0 || j === 0 || i === nx - 1 || j === ny - 1) continue;
      const lumps = 0.9 * noise(mx * 0.24, my * 0.24) + 0.8 * noise(mx * 0.55, my * 0.55) + 0.5 * noise(mx * 1.05, my * 1.05);
      if (inside[k]) {
        h[k] = peak * (0.2 + 0.8 * smooth(depth[k] / 3.2)) * (0.22 + lumps * lumps * 0.4);   // peaks and hollows
        cover[k] = 1;
      } else {
        const t = clamp(1 - spill[k] / 2.8, 0, 1);
        h[k] = 0.4 * t * t * noise(mx * 0.8, my * 0.8);
        cover[k] = t * clamp(2.2 * noise(mx * 0.8 + 11, my * 0.8) - 0.45, 0, 1.2);   // torn, not a straight border
      }
    }
    return {
      x0, y0, step, nx, ny, h, cover,
      cx: (sumX / cells.length) * c, cy: (sumY / cells.length) * c,
      radiusM: Math.sqrt((cells.length * (c * mpp) ** 2) / Math.PI), tallM, born, smokeMs: 0,
      vao: null, vbo: null, ibo: null, count: 0, stale: true,
    };
  };

  const throwPieces = (r: Ruin, index: number, cells: number[], instant: boolean) => {
    const g = ground!, c = g.cell;
    const area = cells.length * (c * mpp) ** 2;
    const n = Math.round(clamp(area / 1.9, 30, 420) * (ruins.length > 150 ? 0.55 : 1));   // a razed quarter needs fewer each
    for (let k = 0; k < n; k++) {
      const cell = cells[(Math.random() * cells.length) | 0];
      let x = ((cell % g.cols) + Math.random()) * c, y = (((cell / g.cols) | 0) + Math.random()) * c;
      const roll = Math.random();
      let s: [number, number, number], palette: number[][];
      if (roll < 0.54) { const a = rnd(0.32, 0.95); s = [a * rnd(0.9, 1.6), a, a * rnd(0.55, 0.95)]; palette = BLOCK; }
      else if (roll < 0.72) { s = [rnd(0.4, 0.55), rnd(0.28, 0.4), 0.09]; palette = TILE; }
      else if (roll < 0.87) { s = [rnd(1.8, 3.8), 0.24, 0.24]; palette = TIMBER; }
      else { s = [rnd(1.2, 2.5), rnd(0.8, 1.6), 0.32]; palette = SLAB; }
      const col = palette[(Math.random() * palette.length) | 0], shade = rnd(0.85, 1.15);
      const i = slot();
      const o = i * STRIDE;
      size.set(s, i * 3);
      home[i] = index;
      const out = Math.atan2(y - r.cy, x - r.cx) + rnd(-0.6, 0.6);
      const speed = (Math.random() < 0.25 ? rnd(2, 5) : rnd(0, 1.2)) / 1000;    // most drop onto the heap, some reach the street
      inst[o + 3] = rnd(-0.4, 0.4); inst[o + 4] = rnd(-0.4, 0.4); inst[o + 5] = rnd(0, Math.PI * 2);
      inst[o + 9] = col[0] * shade; inst[o + 10] = col[1] * shade; inst[o + 11] = col[2] * shade;
      if (instant) {
        const far = Math.random() < 0.22 ? rnd(0.5, 3.5) / mpp : 0;
        x += Math.cos(out) * far; y += Math.sin(out) * far;
        inst[o] = x; inst[o + 1] = y; inst[o + 2] = terrainAt(x, y) + LIFT_M + moundAt(r, x, y) + s[2] * 0.3;
        inst[o + 6] = s[0]; inst[o + 7] = s[1]; inst[o + 8] = s[2];
        state[i] = 0;
        continue;
      }
      inst[o] = x; inst[o + 1] = y; inst[o + 2] = terrainAt(x, y) + rnd(0.25, 1) * r.tallM;
      inst[o + 6] = 0; inst[o + 7] = 0; inst[o + 8] = 0;                      // hidden until it breaks off
      vel[i * 3] = (Math.cos(out) * speed) / mpp; vel[i * 3 + 1] = (Math.sin(out) * speed) / mpp; vel[i * 3 + 2] = rnd(-0.002, 0.0015);
      spin[i * 3] = rnd(-0.006, 0.006); spin[i * 3 + 1] = rnd(-0.006, 0.006); spin[i * 3 + 2] = rnd(-0.003, 0.003);
      wait[i] = FALL_MS * rnd(0.05, 0.7);
      state[i] = 1;
    }
  };

  /** Take the next free slot for a piece (the oldest goes when they run out). */
  const slot = () => {
    const i = nextPiece;
    nextPiece = (nextPiece + 1) % MAX_PIECES;
    pieces = Math.min(MAX_PIECES, pieces + 1);
    touch(i);
    return i;
  };

  /** Stumps of the outer walls: short ragged runs along the footprint's edge, highest where a run starts. */
  const wallStubs = (r: Ruin, index: number, cells: number[]) => {
    const g = ground!, c = g.cell, own = new Set(cells), cm = c * mpp;
    const sides: [number, number, number, number][] = [[-1, 0, 0, 0.5], [1, 0, 1, 0.5], [0, -1, 0.5, 0], [0, 1, 0.5, 1]];
    for (const k of cells) {
      const col = k % g.cols, row = (k / g.cols) | 0;
      for (const [dx, dy, ex, ey] of sides) {
        if (own.has((row + dy) * g.cols + col + dx)) continue;
        const run = noise((col + ex) * cm * 0.16 + dx * 7, (row + ey) * cm * 0.16 + dy * 13);
        if (run < 0.62) continue;
        const tall = clamp((run - 0.62) * 9, 0.2, 1) * clamp(0.16 * r.tallM, 1.2, 2.8) * rnd(0.6, 1.1);
        // short, a little off line and askew: on a big field the ground cells are 4 m and straight runs read as a grid
        const long = Math.min(cm * 0.9, 2.1) * rnd(0.6, 1.15);
        const x = (col + ex + rnd(-0.25, 0.25)) * c, y = (row + ey + rnd(-0.25, 0.25)) * c, i = slot(), o = i * STRIDE;
        const col3 = SLAB[(Math.random() * SLAB.length) | 0];
        size.set([long, 0.55, tall], i * 3);
        home[i] = index;
        state[i] = 0;
        inst.set([x, y, terrainAt(x, y) + tall * 0.45, rnd(-0.12, 0.12), rnd(-0.12, 0.12), (dx ? Math.PI / 2 : 0) + rnd(-0.3, 0.3),
          long, 0.55, tall, col3[0], col3[1], col3[2]], o);
      }
    }
  };

  const puff = (p: Dust) => {
    if (dust.length >= MAX_DUST) dust.splice(0, 128);
    dust.push(p);
  };
  const dustColor = () => DUSTS[(Math.random() * DUSTS.length) | 0];

  /** The cloud of a fall: a surge out along the ground, billows over the heap, a haze that stays a while. */
  const fallDust = (r: Ruin, cells: number[]) => {
    const g = ground!, c = g.cell, own = new Set(cells);
    const rim = cells.filter(k => !own.has(k - 1) || !own.has(k + 1) || !own.has(k - g.cols) || !own.has(k + g.cols));
    const at = (k: number) => [((k % g.cols) + Math.random()) * c, (((k / g.cols) | 0) + Math.random()) * c];
    const R = r.radiusM;
    for (let i = 0, n = Math.round(clamp(R * 2.4, 16, 44)); i < n && rim.length; i++) {
      const [x, y] = at(rim[(Math.random() * rim.length) | 0]);
      const dir = Math.atan2(y - r.cy, x - r.cx) + rnd(-0.35, 0.35), v = rnd(5, 11) / 1000 / mpp;
      puff({ x, y, z: terrainAt(x, y) + rnd(0.6, 1.8), vx: Math.cos(dir) * v, vy: Math.sin(dir) * v, vz: rnd(0.2, 0.9) / 1000, size: rnd(2, 3.5), grow: rnd(2.2, 4) / 1000, age: -FALL_MS * rnd(0.3, 0.75), life: rnd(2600, 4200), alpha: rnd(0.42, 0.62), color: dustColor(), rot: rnd(0, 6.28), drag: 1 / 800 });
    }
    for (let i = 0, n = Math.round(clamp(R * 1.2, 7, 22)); i < n; i++) {
      const [x, y] = at(cells[(Math.random() * cells.length) | 0]);
      puff({ x, y, z: terrainAt(x, y) + rnd(1, Math.max(2, r.tallM * 0.55)), vx: rnd(-1, 1) / 1000 / mpp, vy: rnd(-1, 1) / 1000 / mpp, vz: rnd(0.8, 2.8) / 1000, size: rnd(3, 6.5), grow: rnd(1, 2.2) / 1000, age: -FALL_MS * rnd(0, 0.8), life: rnd(2800, 4800), alpha: rnd(0.34, 0.52), color: dustColor(), rot: rnd(0, 6.28), drag: 1 / 1800 });
    }
    for (let i = 0; i < 3; i++) {
      const [x, y] = at(cells[(Math.random() * cells.length) | 0]);
      puff({ x, y, z: terrainAt(x, y) + rnd(1, 3), vx: rnd(-0.6, 0.6) / 1000 / mpp, vy: rnd(-0.6, 0.6) / 1000 / mpp, vz: rnd(0.1, 0.35) / 1000, size: rnd(6, 11), grow: rnd(0.2, 0.45) / 1000, age: -(FALL_MS + rnd(0, 2200)), life: rnd(7000, 10000), alpha: rnd(0.07, 0.12), color: dustColor(), rot: rnd(0, 6.28), drag: 1 / 6000 });
    }
  };

  const add = (cells: number[], tallM: number, instant: boolean) => {
    if (!ground || !mapping || cells.length === 0) return;
    if (!ruins.length) initStand();
    const r = buildRuin(cells, tallM, instant ? OLD : clock);
    for (const k of cells) fallen[k] = 1;
    ruins.push(r);
    stamp(r);
    wallStubs(r, ruins.length - 1, cells);
    throwPieces(r, ruins.length - 1, cells, instant);
    if (!instant) {
      fallDust(r, cells);
      if (ruins.length % 3 === 1) r.smokeMs = 24000;
    }
  };

  const reset = () => {
    for (const r of ruins) r.stale = true;
    ruins = [];
    dust = [];
    pieces = 0; nextPiece = 0; lo = MAX_PIECES; hi = -1;
    state.fill(0);
    down.clear();
    sCols = 0; sRows = 0;
  };

  /** Ruins left by earlier battles: rubble cells on the ground that no standing building owns. */
  const addOld = () => {
    const g = ground!;
    const seen = new Uint8Array(g.kind.length);
    for (let s = 0; s < g.kind.length; s++) {
      if (seen[s] || g.kind[s] !== GROUND.RUBBLE || g.owner[s]) continue;
      const cells: number[] = [], stack = [s];
      seen[s] = 1;
      while (stack.length) {
        const k = stack.pop()!, col = k % g.cols, row = (k / g.cols) | 0;
        cells.push(k);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = col + dx, y = row + dy;
          if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) continue;
          const n = y * g.cols + x;
          if (!seen[n] && g.kind[n] === GROUND.RUBBLE && !g.owner[n]) { seen[n] = 1; stack.push(n); }
        }
      }
      if (cells.length > 2) add(cells, 10, true);
    }
  };

  // ------------------------------------------------------------ time

  const movePieces = (ms: number) => {
    for (let i = 0; i < pieces; i++) {
      if (!state[i]) continue;
      const o = i * STRIDE, j = i * 3;
      if (state[i] === 1) {
        wait[i] -= ms;
        if (wait[i] > 0) continue;
        state[i] = 2;
        inst[o + 6] = size[j]; inst[o + 7] = size[j + 1]; inst[o + 8] = size[j + 2];
      }
      touch(i);
      vel[j + 2] -= GRAVITY * ms;
      inst[o] += vel[j] * ms; inst[o + 1] += vel[j + 1] * ms; inst[o + 2] += vel[j + 2] * ms;
      inst[o + 3] += spin[j] * ms; inst[o + 4] += spin[j + 1] * ms; inst[o + 5] += spin[j + 2] * ms;
      const x = inst[o], y = inst[o + 1], r = ruins[home[i]];
      const floor = terrainAt(x, y) + LIFT_M + (r ? moundAt(r, x, y) : 0) + size[j + 2] * 0.3;
      if (inst[o + 2] > floor) continue;
      inst[o + 2] = floor;
      if (state[i] === 2 && vel[j + 2] < -0.006) {            // hit hard: one hop, a spurt of dust now and then
        state[i] = 3;
        vel[j + 2] *= -0.2; vel[j] *= 0.45; vel[j + 1] *= 0.45;
        spin[j] *= 0.5; spin[j + 1] *= 0.5;
        if (Math.random() < 0.1) puff({ x, y, z: floor + 0.4, vx: 0, vy: 0, vz: 0.0006, size: 1.4, grow: 0.0028, age: 0, life: 1500, alpha: 0.4, color: dustColor(), rot: rnd(0, 6.28), drag: 0 });
        continue;
      }
      state[i] = 0;
      inst[o + 3] = rnd(-0.45, 0.45); inst[o + 4] = rnd(-0.45, 0.45);
    }
  };

  /** Men walking over debris kick up dust. */
  const kicks = (ms: number) => {
    kickWait += ms;
    if (kickWait < 160) return;
    kickWait = 0;
    const sim = opts.sim();
    if (!sim || !ruins.length || !ground) return;
    const men = sim.particles, at = { x: 0, y: 0 };
    let made = 0;
    for (let k = 0; k < 700 && made < 12 && men.length; k++) {
      const i = (Math.random() * men.length) | 0, d = men[i];
      if (d.dead || d.isFlying) continue;
      if (sim.posOf) sim.posOf(i, at); else { at.x = d.x; at.y = d.y; }
      const cell = cellAt(at.x, at.y);
      if (cell < 0 || !fallen[cell]) continue;
      made++;
      puff({ x: at.x, y: at.y, z: standAt(at.x, at.y) + 0.35, vx:rnd(-0.5, 0.5) / 1000 / mpp, vy: rnd(-0.5, 0.5) / 1000 / mpp, vz: 0.0005, size: 1.1, grow: 0.0022, age: 0, life: rnd(700, 1100), alpha: 0.3, color: dustColor(), rot: rnd(0, 6.28), drag: 0 });
    }
  };

  const advance = (ms: number) => {
    if (ms <= 0 || !ruins.length) return;
    clock += ms;
    movePieces(ms);
    kicks(ms);
    for (const r of ruins) {
      if (r.smokeMs <= 0) continue;
      const before = Math.floor(r.smokeMs / 650);
      r.smokeMs -= ms;
      if (Math.floor(r.smokeMs / 650) === before) continue;
      const x = r.cx + (rnd(-0.3, 0.3) * r.radiusM) / mpp, y = r.cy + (rnd(-0.3, 0.3) * r.radiusM) / mpp;
      puff({ x, y, z: terrainAt(x, y) + moundAt(r, x, y) + 0.5, vx: 0.0004 / mpp, vy: 0.0002 / mpp, vz: rnd(1, 1.7) / 1000, size: 1.5, grow: 0.0009, age: 0, life: 4600, alpha: 0.45 * Math.min(1, r.smokeMs / 6000), color: SMOKE, rot: rnd(0, 6.28), drag: 0 });
    }
    let w = 0;
    for (let i = 0; i < dust.length; i++) {
      const p = dust[i];
      p.age += ms;
      if (p.age >= p.life) continue;
      if (p.age > 0) {
        p.x += p.vx * ms; p.y += p.vy * ms; p.z += p.vz * ms;
        if (p.drag) { const f = Math.exp(-p.drag * ms); p.vx *= f; p.vy *= f; p.vz *= f; }
        p.size += p.grow * ms;
      }
      dust[w++] = p;
    }
    dust.length = w;
    standWait += ms;
    if (standStale && standWait > 150) { standWait = 0; publish(); }
    map?.triggerRepaint();
  };

  // ------------------------------------------------------------ drawing

  const dropMesh = (gl: WebGL2RenderingContext, r: Ruin) => {
    if (r.vao) gl.deleteVertexArray(r.vao);
    if (r.vbo) gl.deleteBuffer(r.vbo);
    if (r.ibo) gl.deleteBuffer(r.ibo);
    r.vao = null; r.vbo = null; r.ibo = null;
  };
  const gone: Ruin[] = [];

  const meshRuin = (gl: WebGL2RenderingContext, r: Ruin) => {
    dropMesh(gl, r);
    const v = new Float32Array(r.nx * r.ny * 5);
    for (let j = 0; j < r.ny; j++) for (let i = 0; i < r.nx; i++) {
      const k = j * r.nx + i, x = r.x0 + i * r.step, y = r.y0 + j * r.step;
      v.set([x, y, terrainAt(x, y) + LIFT_M, r.h[k], r.cover[k]], k * 5);
    }
    const idx: number[] = [];
    for (let j = 0; j < r.ny - 1; j++) for (let i = 0; i < r.nx - 1; i++) {
      const k = j * r.nx + i;
      if (Math.max(r.cover[k], r.cover[k + 1], r.cover[k + r.nx], r.cover[k + r.nx + 1]) < 0.03) continue;
      idx.push(k, k + 1, k + r.nx + 1, k, k + r.nx + 1, k + r.nx);
    }
    r.vao = gl.createVertexArray();
    gl.bindVertexArray(r.vao);
    r.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, r.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    [['a_xy', 2, 0], ['a_base', 1, 8], ['a_h', 1, 12], ['a_cover', 1, 16]].forEach(([name, n, off]) => {
      const loc = gl.getAttribLocation(moundProg!, name as string);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n as number, gl.FLOAT, false, 20, off as number);
    });
    r.ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, r.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    r.count = idx.length;
    r.stale = false;
  };

  const common = (gl: WebGL2RenderingContext) => {
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  };

  const under: maplibregl.CustomLayerInterface = {
    id: 'ruins-under',
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, g) {
      map = m;
      const gl = g as WebGL2RenderingContext;
      moundProg = program(gl, MOUND_VS, MOUND_FS);
      pieceProg = program(gl, PIECE_VS, PIECE_FS);
      pieceVao = gl.createVertexArray();
      gl.bindVertexArray(pieceVao);
      const corners = gl.createBuffer()!, index = gl.createBuffer()!;
      pieceBuf = gl.createBuffer()!;
      owned.push(corners, index, pieceBuf);
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.bufferData(gl.ARRAY_BUFFER, CORNERS, gl.STATIC_DRAW);
      const corner = gl.getAttribLocation(pieceProg, 'a_corner');
      gl.enableVertexAttribArray(corner);
      gl.vertexAttribPointer(corner, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, pieceBuf);
      gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
      ['i_pos', 'i_rot', 'i_size', 'i_color'].forEach((name, k) => {
        const loc = gl.getAttribLocation(pieceProg!, name);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, STRIDE * 4, k * 12);
        gl.vertexAttribDivisor(loc, 1);
      });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, CUBE, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      lo = 0; hi = pieces - 1;
    },
    render(g, args) {
      const gl = g as WebGL2RenderingContext;
      while (gone.length) dropMesh(gl, gone.pop()!);
      if (!model || !ruins.length || !moundProg || !pieceProg) return;
      const matrix = mul(args.defaultProjectionData.mainMatrix, model);
      common(gl);
      gl.depthMask(true);
      gl.useProgram(moundProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(moundProg, 'u_matrix'), false, matrix);
      gl.uniform1f(gl.getUniformLocation(moundProg, 'u_mpp'), mpp);
      gl.uniform3fv(gl.getUniformLocation(moundProg, 'u_light'), light);
      const grow = gl.getUniformLocation(moundProg, 'u_grow');
      for (const r of ruins) {
        if (r.stale || !r.vao) meshRuin(gl, r);
        gl.bindVertexArray(r.vao);
        gl.uniform1f(grow, smooth(((clock - r.born) / FALL_MS - 0.15) / 0.85));
        gl.drawElements(gl.TRIANGLES, r.count, gl.UNSIGNED_INT, 0);
      }
      if (pieces) {
        gl.useProgram(pieceProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(pieceProg, 'u_matrix'), false, matrix);
        gl.uniform1f(gl.getUniformLocation(pieceProg, 'u_mpp'), mpp);
        gl.uniform3fv(gl.getUniformLocation(pieceProg, 'u_light'), light);
        gl.bindVertexArray(pieceVao);
        if (hi >= lo) {
          gl.bindBuffer(gl.ARRAY_BUFFER, pieceBuf);
          gl.bufferSubData(gl.ARRAY_BUFFER, lo * STRIDE * 4, inst, lo * STRIDE, (hi - lo + 1) * STRIDE);
          lo = MAX_PIECES; hi = -1;
        }
        gl.drawElementsInstanced(gl.TRIANGLES, CUBE.length, gl.UNSIGNED_SHORT, 0, pieces);
      }
      gl.bindVertexArray(null);
    },
    onRemove(_m, g) {
      const gl = g as WebGL2RenderingContext;
      for (const r of ruins) { dropMesh(gl, r); r.stale = true; }
      owned.forEach(b => gl.deleteBuffer(b));
      owned.length = 0;
      if (pieceVao) gl.deleteVertexArray(pieceVao);
      if (moundProg) gl.deleteProgram(moundProg);
      if (pieceProg) gl.deleteProgram(pieceProg);
      map = null;
    },
  };

  let dustData = new Float32Array(0);
  const over: maplibregl.CustomLayerInterface = {
    id: 'ruins-over',
    type: 'custom',
    renderingMode: '3d',
    onAdd(_m, g) {
      const gl = g as WebGL2RenderingContext;
      dustProg = program(gl, DUST_VS, DUST_FS);
      dustVao = gl.createVertexArray();
      gl.bindVertexArray(dustVao);
      dustBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
      [['a_pos', 3, 0], ['a_color', 4, 12], ['a_size', 1, 28], ['a_rot', 1, 32]].forEach(([name, n, off]) => {
        const loc = gl.getAttribLocation(dustProg!, name as string);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, n as number, gl.FLOAT, false, 36, off as number);
      });
      gl.bindVertexArray(null);
      puffTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, puffTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, puffPixels(128));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
      maxPoint = Math.min(640, range?.[1] ?? 64);
    },
    render(g, args) {
      const gl = g as WebGL2RenderingContext;
      if (!model || !dust.length || !dustProg) return;
      const matrix = mul(args.defaultProjectionData.mainMatrix, model);
      if (dustData.length < dust.length * 9) dustData = new Float32Array(MAX_DUST * 9);
      let n = 0;
      for (const p of dust) {
        if (p.age <= 0) continue;
        const left = 1 - p.age / p.life;
        const a = p.alpha * Math.min(1, p.age / 180) * Math.pow(left, 1.3);
        dustData.set([p.x, p.y, p.z, ((p.color >> 16) & 255) / 255, ((p.color >> 8) & 255) / 255, (p.color & 255) / 255, a, p.size, p.rot], n++ * 9);
      }
      if (!n) return;
      common(gl);
      gl.depthMask(false);
      gl.useProgram(dustProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(dustProg, 'u_matrix'), false, matrix);
      gl.uniform1f(gl.getUniformLocation(dustProg, 'u_k'), 0.5 * Math.hypot(gl.drawingBufferWidth * matrix[0], gl.drawingBufferHeight * matrix[1]) / mpp);
      gl.uniform1f(gl.getUniformLocation(dustProg, 'u_max'), maxPoint);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, puffTex);
      gl.uniform1i(gl.getUniformLocation(dustProg, 'u_puff'), 0);
      gl.bindVertexArray(dustVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
      gl.bufferData(gl.ARRAY_BUFFER, dustData.subarray(0, n * 9), gl.STREAM_DRAW);
      gl.drawArrays(gl.POINTS, 0, n);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },
    onRemove(_m, g) {
      const gl = g as WebGL2RenderingContext;
      if (dustVao) gl.deleteVertexArray(dustVao);
      if (dustBuf) gl.deleteBuffer(dustBuf);
      if (dustProg) gl.deleteProgram(dustProg);
      if (puffTex) gl.deleteTexture(puffTex);
    },
  };

  return {
    under,
    over,
    advance,
    setScene(g, m) {
      if (g === ground) return;
      gone.push(...ruins);
      reset();
      ground = g;
      mapping = m;
      model = m ? m.modelMatrix() : null;
      if (m) {
        mpp = m.metresPerPx;
        const b = (m.p.bearing * Math.PI) / 180, e = -0.26, n = -0.558;   // the city's light (lib/lod2Layer.ts), east / north
        light = [e * Math.cos(b) - n * Math.sin(b), e * Math.sin(b) + n * Math.cos(b), 0.788];
      }
      if (g) {
        fallen = new Uint8Array(g.kind.length);
        byBuilding = g.buildings.map(() => []);
        for (let k = 0; k < g.owner.length; k++) if (g.owner[k]) byBuilding[g.owner[k] - 1]?.push(k);
        if (m) addOld();
      }
      publish();
      map?.triggerRepaint();
    },
    setTerrain(h) {
      const same = !!h && !!terrain && h.cols === terrain.cols && h.rows === terrain.rows && h.width === terrain.width && h.data.every((v, i) => v === terrain!.data[i]);
      terrain = h;
      if (!ruins.length) { opts.standOn(h); return; }
      if (same) return;
      resampleBase();
      for (const r of ruins) r.stale = true;
      publish();
    },
    collapse(id) {
      if (!ground) return;
      const i = ground.buildings.findIndex(b => b.id === id);
      if (i < 0 || down.has(i)) return;
      down.add(i);
      add(byBuilding[i], ground.buildings[i].h, false);
      map?.triggerRepaint();
    },
  };
};
