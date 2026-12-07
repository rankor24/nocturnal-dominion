import * as maplibregl from 'maplibre-gl';
import { dim32, packColor } from './color';
import { SwarmCrowd } from './swarm';
import { createSwarmDraw, type SwarmDraw } from './swarmDraw';
import {
  MOONLIT_UNIT_FS,
  unitAtlasIndex,
  unitAtlasScale,
  uploadMoonlitAtlasTexture,
} from './unitAtlas';
import { compactInPlace, SHELL } from './effects';
import { FX_V2 } from './fxLook';
import { advanceEffectsV2 } from './fxV2';
import { pushEffectsLinesV2, pushEffectsPointsV2, type MapFxEnv } from './fxV2Map';
import type { BattleSim } from './battleSim';

/**
 * EXPERIMENT: the battle drawn on the 3D map instead of on its own black canvas.
 *
 * The simulation is unchanged: it still runs on a flat field measured in "px" (fieldWidth x fieldHeight).
 * A placement maps that field onto real ground (centre, bearing, metres), and this WebGL layer draws, in 3D:
 *  - living soldiers as round dots standing about chest-high (flyers hover high above the field),
 *  - the fallen as dim dots on the ground,
 *  - arrows and bolts as short streaks flying real arcs through the air, shells as dark balls,
 *  - blood specks, magic beams and blasts.
 * The map's depth buffer is shared, so Riga's buildings hide whatever stands behind them.
 */

export interface FieldPlacement {
  lng: number;
  lat: number;
  /** Direction the player's army faces, degrees clockwise from north. */
  bearing: number;
  /** Real size of the battlefield in metres (across the front, and from army to army). */
  widthM: number;
  depthM: number;
  /** The simulation's own field size, in its px units. */
  fieldWidth: number;
  fieldHeight: number;
}

const STAND_M = 1.0;   // dot centre above the ground for soldiers on foot
const FLY_M = 16;      // flyers
const LAUNCH_M = 1.6;  // arrows leave and land at about head height
const DEAD_DIM = 0.38;
// On the life-size map a blood speck stays by the body: it barely moves, sits on the ground and fades in about a second.
const GORE_DECAY = 0.05;
const GORE_DRIFT = 0.12;

/** Field px -> local metres (east, north) and mercator: everything the layer and the page need. */
export class FieldMapping {
  readonly p: FieldPlacement;
  private origin: maplibregl.MercatorCoordinate;
  private s: number; // mercator units per metre here
  private ex: [number, number]; // ground metres (east, north) per field px along x
  private ey: [number, number]; // ... along y (field y grows toward the player's side)

  constructor(p: FieldPlacement) {
    this.p = p;
    this.origin = maplibregl.MercatorCoordinate.fromLngLat([p.lng, p.lat]);
    this.s = this.origin.meterInMercatorCoordinateUnits();
    const b = (p.bearing * Math.PI) / 180;
    const fwd: [number, number] = [Math.sin(b), Math.cos(b)];   // the player's facing, east/north
    const right: [number, number] = [Math.cos(b), -Math.sin(b)];
    const mx = p.widthM / p.fieldWidth;
    const my = p.depthM / p.fieldHeight;
    this.ex = [right[0] * mx, right[1] * mx];
    this.ey = [-fwd[0] * my, -fwd[1] * my]; // larger field y = further back toward the player
  }

  /** Metres per field px (the field is laid out with the same scale both ways when widthM/depthM match the field's aspect). */
  get metresPerPx() { return this.p.widthM / this.p.fieldWidth; }

  /** Field px (+ height in metres) -> mercator x, y, z. */
  toMercator(x: number, y: number, zM: number, out: Float64Array | number[], o = 0) {
    const dx = x - this.p.fieldWidth / 2;
    const dy = y - this.p.fieldHeight / 2;
    const east = this.ex[0] * dx + this.ey[0] * dy;
    const north = this.ex[1] * dx + this.ey[1] * dy;
    out[o] = this.origin.x + east * this.s;
    out[o + 1] = this.origin.y - north * this.s;
    out[o + 2] = zM * this.s;
  }

  toLngLat(x: number, y: number): [number, number] {
    const m = [0, 0, 0];
    this.toMercator(x, y, 0, m);
    const ll = new maplibregl.MercatorCoordinate(m[0], m[1], 0).toLngLat();
    return [ll.lng, ll.lat];
  }

  /** Column-major matrix: (field px x, field px y, metres up) -> mercator. */
  modelMatrix(): Float64Array {
    const o = [0, 0, 0], ax = [0, 0, 0], ay = [0, 0, 0];
    this.toMercator(0, 0, 0, o);
    this.toMercator(1, 0, 0, ax);
    this.toMercator(0, 1, 0, ay);
    return Float64Array.from([
      ax[0] - o[0], ax[1] - o[1], 0, 0,
      ay[0] - o[0], ay[1] - o[1], 0, 0,
      0, 0, this.s, 0,
      o[0], o[1], 0, 1,
    ]);
  }

  /** Where a map position falls on the simulation field (px), the inverse of toLngLat. */
  fromLngLat(lng: number, lat: number): { x: number; y: number } {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat]);
    const east = (m.x - this.origin.x) / this.s;
    const north = -(m.y - this.origin.y) / this.s;
    const det = this.ex[0] * this.ey[1] - this.ey[0] * this.ex[1];
    const dx = (east * this.ey[1] - this.ey[0] * north) / det;
    const dy = (this.ex[0] * north - this.ex[1] * east) / det;
    return { x: dx + this.p.fieldWidth / 2, y: dy + this.p.fieldHeight / 2 };
  }

  /** The field's four corners as lng/lat, for an outline on the map. */
  corners(): [number, number][] {
    const { fieldWidth: w, fieldHeight: h } = this.p;
    return [this.toLngLat(0, 0), this.toLngLat(w, 0), this.toLngLat(w, h), this.toLngLat(0, h), this.toLngLat(0, 0)];
  }
}

const mul = (a: ArrayLike<number>, b: ArrayLike<number>): Float64Array => {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = sum;
  }
  return out;
};

const MEN_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_k;
uniform float u_dpr;
uniform float u_maxPt;
in vec3 a_pos;
in vec4 a_color;
in float a_size;
in float a_tile;
in float a_facing;
flat out float v_tile;
flat out float v_facing;
flat out float v_ptSize;
out vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  float dotPt = u_k * a_size / max(0.0001, gl_Position.w);
  float boost = mix(1.0, 2.35, smoothstep(4.2, 9.5, dotPt / max(1.0, u_dpr)));
  gl_PointSize = clamp(dotPt * boost, 1.5 * u_dpr, u_maxPt);
  v_ptSize = gl_PointSize;
  v_tile = a_tile;
  v_facing = a_facing;
  v_color = a_color;
}`;

const POINT_VS = `#version 300 es
uniform mat4 u_matrix;
uniform float u_k;
in vec3 a_pos;
in vec4 a_color;
in float a_size;
out vec4 v_color;
out float v_soft;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  // a_size is metres: the same soldier is bigger near the camera and smaller far away. Dust clouds (over 3 m) may grow
  // large and have soft edges.
  v_soft = a_size > 3.0 ? 1.0 : 0.0;
  gl_PointSize = clamp(u_k * a_size / gl_Position.w, 1.5, a_size > 3.0 ? 220.0 : 28.0);
  v_color = a_color;
}`;
const POINT_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
in float v_soft;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d);
  if (r2 > 0.25) discard;
  outColor = v_color;
  if (v_soft > 0.5) outColor.a *= exp(-r2 * 14.0);
}`;
const LINE_VS = `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in vec4 a_color;
out vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  v_color = a_color;
}`;
const LINE_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() { outColor = v_color; }`;

const compile = (gl: WebGL2RenderingContext, vs: string, fs: string) => {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`map battle shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`map battle program: ${gl.getProgramInfoLog(p)}`);
  return p;
};

/** Growable vertex arrays, reused every frame. */
class Batch {
  pos = new Float32Array(3 * 1024);
  col = new Uint32Array(1024);
  size = new Float32Array(1024);
  n = 0;
  reset() { this.n = 0; }
  private grow() {
    const cap = this.col.length * 2;
    const pos = new Float32Array(3 * cap); pos.set(this.pos); this.pos = pos;
    const col = new Uint32Array(cap); col.set(this.col); this.col = col;
    const size = new Float32Array(cap); size.set(this.size); this.size = size;
  }
  push(x: number, y: number, z: number, color: number, size = 0) {
    if (this.n === this.col.length) this.grow();
    const i = this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.col[i] = color;
    this.size[i] = size;
  }
}

class MenBatch {
  pos = new Float32Array(3 * 1024);
  col = new Uint32Array(1024);
  size = new Float32Array(1024);
  tile = new Float32Array(1024);
  facing = new Float32Array(1024);
  n = 0;
  reset() { this.n = 0; }
  private grow() {
    const cap = this.col.length * 2;
    const pos = new Float32Array(3 * cap); pos.set(this.pos); this.pos = pos;
    const col = new Uint32Array(cap); col.set(this.col); this.col = col;
    const size = new Float32Array(cap); size.set(this.size); this.size = size;
    const tile = new Float32Array(cap); tile.set(this.tile); this.tile = tile;
    const facing = new Float32Array(cap); facing.set(this.facing); this.facing = facing;
  }
  push(x: number, y: number, z: number, color: number, size: number, tile: number, facing: number) {
    if (this.n === this.col.length) this.grow();
    const i = this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.col[i] = color;
    this.size[i] = size;
    this.tile[i] = tile;
    this.facing[i] = facing;
  }
}

const SHELL_COLOR = packColor('#1f2937');
const ARROW_COLORS = [packColor('#f4efe4'), packColor('#ffd98a')];

/**
 * A building coming down: bricks thrown out of its walls that fall and stay where they land, and dust clouds that
 * billow up and settle. Field px across, metres up, like everything else here. Picture only.
 */
interface Brick { x: number; y: number; z: number; vx: number; vy: number; vz: number; color: number; size: number; settled: boolean; cx: number; cy: number; r2: number; heap: number }
interface Puff { x: number; y: number; z: number; vz: number; size: number; grow: number; life: number; fade: number; color: number }

const BRICK_COLORS = ['#6b3a2e', '#7a4636', '#5a4a40', '#3d3530', '#8a6a55'].map(c => packColor(c));
const DUST_COLORS = ['#8a8178', '#6f6862', '#9a8f84'];
const GRAVITY = 9.8e-6;      // metres per ms²
const MAX_BRICKS = 20000;    // the oldest settled bricks go first

/** Ground heights over the field (3D terrain, metres incl. exaggeration): `cols` x `rows` samples spanning it. */
export interface FieldHeights { cols: number; rows: number; width: number; height: number; data: Float32Array }

export interface MapBattleLayer extends maplibregl.CustomLayerInterface {
  /** Everything stands on these heights (null: flat). */
  setHeights: (heights: FieldHeights | null) => void;
  /** A building falls at field px (x, y): `radiusPx` its size on the field, `heightM` how tall it stood. */
  addCollapse: (x: number, y: number, radiusPx: number, heightM: number) => void;
  /** Advance the falling bricks and the dust by `ms` of battle time. */
  advanceDebris: (ms: number) => void;
  /** What to draw: the running simulation and where its field lies. */
  setBattle: (sim: BattleSim | null, mapping: FieldMapping | null) => void;
  /** Advance the purely visual effects (specks, beams, blasts) by `timeScale` canvas frames. */
  advanceEffects: (timeScale: number, maxEffects: number) => void;
  /** Dots drawn on the last frame, for the page's status line. */
  lastDrawn: () => number;
  /** Time spent filling the dot buffer on the last frame, ms (test bench readout). */
  lastFillMs: () => number;
  /** WebGL2 context once onAdd has run, if available. */
  getGl: () => WebGL2RenderingContext | null;
}

export const createMapBattleLayer = (id: string): MapBattleLayer => {
  let map: maplibregl.Map | null = null;
  let sim: BattleSim | null = null;
  let mapping: FieldMapping | null = null;
  let model: Float64Array | null = null;
  let pointProg: WebGLProgram | null = null;
  let menProg: WebGLProgram | null = null;
  let lineProg: WebGLProgram | null = null;
  let pointVao: WebGLVertexArrayObject | null = null;
  let menVao: WebGLVertexArrayObject | null = null;
  let lineVao: WebGLVertexArrayObject | null = null;
  let atlasTex: WebGLTexture | null = null;
  let maxPt = 64.0;
  const bufs: Record<string, WebGLBuffer> = {};
  const points = new Batch();
  const men = new MenBatch();
  const lines = new Batch();
  let drawn = 0;
  let fillMs = 0;
  let swarmDraw: SwarmDraw | null = null;
  let glRef: WebGL2RenderingContext | null = null;
  const attachSwarmGpu = () => {
    if (glRef && sim && sim.crowd.mode === 'flow' && sim.crowd.flow instanceof SwarmCrowd) {
      sim.crowd.flow.attachGl(glRef);
    }
  };
  let bricks: Brick[] = [];
  let puffs: Puff[] = [];
  let heights: FieldHeights | null = null;
  const fxEnv: MapFxEnv = { mpp: 1, flyM: FLY_M, standM: STAND_M, launchM: LAUNCH_M, now: 0 };

  /** Ground height at field px (x, y), bilinear between the samples. */
  const heightAt = (x: number, y: number) => {
    const h = heights;
    if (!h) return 0;
    const fx = Math.min(h.cols - 1.001, Math.max(0, (x / h.width) * (h.cols - 1)));
    const fy = Math.min(h.rows - 1.001, Math.max(0, (y / h.height) * (h.rows - 1)));
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    const d = h.data, c = h.cols;
    return d[j * c + i] * (1 - tx) * (1 - ty) + d[j * c + i + 1] * tx * (1 - ty) + d[(j + 1) * c + i] * (1 - tx) * ty + d[(j + 1) * c + i + 1] * tx * ty;
  };
  const pushP = (x: number, y: number, z: number, color: number, size: number) => points.push(x, y, z + heightAt(x, y), color, size);
  const pushM = (x: number, y: number, z: number, color: number, size: number, tile: number, facing: number) =>
    men.push(x, y, z + heightAt(x, y), color, size, tile, facing);
  const pushL = (x: number, y: number, z: number, color: number) => lines.push(x, y, z + heightAt(x, y), color);

  const fillPoints = (menDrawnElsewhere: boolean, m32: Float32Array, nowSec: number) => {
    points.reset();
    men.reset();
    if (!sim || !mapping) return;
    const mpp = mapping.metresPerPx;
    // The fallen first, then the living, so a living unit wins where they overlap.
    const forms = sim.formations;
    const sizeOf = (d: (typeof sim.particles)[number]) => Math.max(0.35, forms[d.stackIndex].gap * mpp * 0.55, d.radius * 1.6 * mpp);
    if (!menDrawnElsewhere) {
      const formFacing = new Float32Array(forms.length);
      for (let i = 0; i < forms.length; i++) {
        const sx = m32[0] * forms[i].fx + m32[4] * forms[i].fy;
        formFacing[i] = sx < 0 ? -1 : 1;
      }
      for (const d of sim.particles) {
        if (!d.dead) continue;
        const uid = unitAtlasIndex(d.defId);
        const scale = unitAtlasScale(d.defId);
        pushM(d.x, d.y, 0.28, dim32(d.color32, DEAD_DIM), sizeOf(d) * 0.9 * scale, uid * 3 + 2, formFacing[d.stackIndex] || 1);
      }
      for (const d of sim.particles) {
        if (d.dead) continue;
        const uid = unitAtlasIndex(d.defId);
        const scale = unitAtlasScale(d.defId);
        const frame = Math.floor(nowSec * 4.5 + d.phase) & 1;
        const sz = sizeOf(d) * (d.isFlying ? Math.max(1.5, scale) : scale);
        pushM(d.x, d.y, d.isFlying ? FLY_M : STAND_M, d.color32, sz, uid * 3 + frame, formFacing[d.stackIndex] || 1);
      }
      drawn = men.n;
    }
    const gore = sim.fx.gore;
    for (let i = 0; i < gore.cap; i++) {
      if (gore.life[i] <= 0) continue;
      const a = Math.round(Math.max(0, Math.min(1, gore.life[i])) * 255);
      pushP(gore.x[i], gore.y[i], 0.12, ((gore.color[i] & 0x00ffffff) | (a << 24)) >>> 0, 0.35);
    }
    if (FX_V2) { fxEnv.mpp = mpp; fxEnv.now = nowSec; pushEffectsPointsV2(sim.fx, fxEnv, pushP); } else {
    const pool = sim.fx.arrows;
    for (let i = 0; i < pool.n; i++) {
      if (pool.kind[i] !== SHELL) continue;
      const t = pool.t[i];
      pushP(pool.sx[i] + (pool.ex[i] - pool.sx[i]) * t, pool.sy[i] + (pool.ey[i] - pool.sy[i]) * t,
        LAUNCH_M + pool.arc[i] * mpp * 4 * t * (1 - t), SHELL_COLOR, 1.4);
    }
    for (const ex of sim.fx.explosions) {
      if (ex.life <= 0) continue;
      pushP(ex.x, ex.y, 1.5, packColor(ex.color, Math.round(Math.max(0, ex.life) * 200)), Math.max(1, ex.radius * 2 * mpp));
    }
    for (const b of sim.fx.breath) {
      if (b.life <= 0) continue;
      pushP(b.x, b.y, 3, packColor(b.color, Math.round(Math.max(0, b.life) * 150)), b.size * 2 * mpp);
    }
    }
    for (const b of bricks) pushP(b.x, b.y, Math.max(0.1, b.z), b.color, b.size);
    for (const p of puffs) {
      const a = Math.max(0, Math.min(1, p.life)) * p.fade;
      pushP(p.x, p.y, p.z, ((p.color & 0x00ffffff) | (Math.round(a * 255) << 24)) >>> 0, p.size);
    }
  };

  const fillLines = () => {
    lines.reset();
    if (!sim || !mapping) return;
    const mpp = mapping.metresPerPx;
    if (FX_V2) { fxEnv.mpp = mpp; fxEnv.now = performance.now() * 0.001; pushEffectsLinesV2(sim.fx, fxEnv, pushL); return; }
    const pool = sim.fx.arrows;
    for (let i = 0; i < pool.n; i++) {
      if (pool.kind[i] === SHELL) continue;
      const t = pool.t[i];
      const t0 = Math.max(0, t - (pool.kind[i] === 1 ? 0.05 : 0.07));
      const color = ARROW_COLORS[pool.team[i]] ?? ARROW_COLORS[0];
      for (const tt of [t0, t]) {
        // Real arc: the canvas's "up the screen" is height above Riga here.
        pushL(pool.sx[i] + (pool.ex[i] - pool.sx[i]) * tt, pool.sy[i] + (pool.ey[i] - pool.sy[i]) * tt,
          LAUNCH_M + pool.arc[i] * mpp * 4 * tt * (1 - tt), color);
      }
    }
    for (const b of sim.fx.beams) {
      if (b.life <= 0) continue;
      const c = packColor(b.color, Math.round(Math.max(0, b.life) * 255));
      pushL(b.x1, b.y1, 2.5, c);
      pushL(b.x2, b.y2, 1.2, c);
    }
  };

  const upload = (gl: WebGL2RenderingContext, batch: Batch, withSize: boolean) => {
    const n = batch.n;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs[withSize ? 'ppos' : 'lpos']);
    gl.bufferData(gl.ARRAY_BUFFER, batch.pos.subarray(0, n * 3), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs[withSize ? 'pcol' : 'lcol']);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(batch.col.buffer, 0, n * 4), gl.STREAM_DRAW);
    if (withSize) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.psize);
      gl.bufferData(gl.ARRAY_BUFFER, batch.size.subarray(0, n), gl.STREAM_DRAW);
    }
  };

  const uploadMen = (gl: WebGL2RenderingContext) => {
    const n = men.n;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.mpos);
    gl.bufferData(gl.ARRAY_BUFFER, men.pos.subarray(0, n * 3), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.mcol);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(men.col.buffer, 0, n * 4), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.msize);
    gl.bufferData(gl.ARRAY_BUFFER, men.size.subarray(0, n), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.mtile);
    gl.bufferData(gl.ARRAY_BUFFER, men.tile.subarray(0, n), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.mfacing);
    gl.bufferData(gl.ARRAY_BUFFER, men.facing.subarray(0, n), gl.STREAM_DRAW);
  };

  const makeMenVao = (gl: WebGL2RenderingContext, prog: WebGLProgram) => {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const attr = (buf: string, name: string, size: number, type: number, normalized: boolean) => {
      bufs[buf] = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs[buf]);
      const loc = gl.getAttribLocation(prog, name);
      if (loc >= 0) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
      }
    };
    attr('mpos', 'a_pos', 3, gl.FLOAT, false);
    attr('mcol', 'a_color', 4, gl.UNSIGNED_BYTE, true);
    attr('msize', 'a_size', 1, gl.FLOAT, false);
    attr('mtile', 'a_tile', 1, gl.FLOAT, false);
    attr('mfacing', 'a_facing', 1, gl.FLOAT, false);
    gl.bindVertexArray(null);
    return vao;
  };

  const makeVao = (gl: WebGL2RenderingContext, prog: WebGLProgram, prefix: 'p' | 'l') => {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const attr = (buf: string, name: string, size: number, type: number, normalized: boolean) => {
      bufs[buf] = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs[buf]);
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
    };
    attr(`${prefix}pos`, 'a_pos', 3, gl.FLOAT, false);
    attr(`${prefix}col`, 'a_color', 4, gl.UNSIGNED_BYTE, true);
    if (prefix === 'p') attr('psize', 'a_size', 1, gl.FLOAT, false);
    gl.bindVertexArray(null);
    return vao;
  };

  return {
    id,
    type: 'custom',
    renderingMode: '3d',

    setBattle(s, m) {
      sim = s;
      mapping = m;
      model = m ? m.modelMatrix() : null;
      attachSwarmGpu();
      map?.triggerRepaint();
    },

    advanceEffects(timeScale, maxEffects) {
      if (!sim || timeScale <= 0) return;
      const fx = sim.fx;
      const g = fx.gore;
      for (let i = 0; i < g.cap; i++) {
        if (g.life[i] <= 0) continue;
        g.x[i] += g.vx[i] * timeScale * GORE_DRIFT;
        g.y[i] += g.vy[i] * timeScale * GORE_DRIFT;
        g.life[i] -= GORE_DECAY * timeScale;
      }
      if (FX_V2) { advanceEffectsV2(fx, timeScale, maxEffects); return; }
      for (const b of fx.breath) { b.x += b.vx * timeScale; b.y += b.vy * timeScale; b.life -= 0.04 * timeScale; b.size += 0.1 * timeScale; }
      for (const e of fx.explosions) { e.life -= 0.05 * timeScale; e.radius = e.maxRadius * (1 - e.life); }
      for (const b of fx.beams) b.life -= 0.05 * timeScale;
      const alive = (e: { life: number }) => e.life > 0;
      compactInPlace(fx.breath, alive, maxEffects);
      compactInPlace(fx.explosions, alive, maxEffects);
      compactInPlace(fx.beams, alive, maxEffects);
    },

    lastDrawn: () => drawn,
    lastFillMs: () => fillMs,
    getGl: () => glRef,

    setHeights(h) {
      heights = h;
      map?.triggerRepaint();
    },

    addCollapse(x, y, radiusPx, heightM) {
      if (!mapping) return;
      const mpp = mapping.metresPerPx;
      const rM = radiusPx * mpp;
      // The heap the building leaves (lib/mapStyle.ts BUILDING_PAINT: an eighth of its height, at least 1.5 m): bricks
      // that land on it settle on a mound over it, so it reads as broken masonry, not a slab; the rest spill round it.
      const heap = Math.min(heightM, Math.max(1.5, 0.12 * heightM));
      const n = Math.round(Math.min(1500, Math.max(200, Math.PI * rM * rM * 1.6))); // about 1.6 lumps per m² of footprint
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * radiusPx;
        const out = (0.001 + Math.random() * (i % 3 === 0 ? 0.007 : 0.002)) / mpp; // px per ms, outward: most stay on the heap
        bricks.push({
          x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, z: heap + Math.random() * (heightM - heap),
          vx: Math.cos(a) * out, vy: Math.sin(a) * out, vz: Math.random() * 0.005,
          color: BRICK_COLORS[(Math.random() * BRICK_COLORS.length) | 0], size: 0.3 + Math.random() * 0.6,
          settled: false, cx: x, cy: y, r2: radiusPx * radiusPx, heap,
        });
      }
      if (bricks.length > MAX_BRICKS) bricks = bricks.slice(bricks.length - MAX_BRICKS);
      const clouds = Math.round(Math.min(40, Math.max(12, rM)));
      for (let i = 0; i < clouds; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * radiusPx * 1.1;
        puffs.push({
          x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, z: Math.random() * heightM * 0.7,
          vz: 0.0006 + Math.random() * 0.0012, size: Math.max(4, rM * (0.35 + Math.random() * 0.4)),
          grow: 0.0025 + Math.random() * 0.004, life: 1, fade: 0.32 + Math.random() * 0.2,
          color: packColor(DUST_COLORS[(Math.random() * DUST_COLORS.length) | 0]),
        });
      }
      map?.triggerRepaint();
    },

    advanceDebris(ms) {
      if (ms <= 0 || (!bricks.length && !puffs.length)) return;
      for (const b of bricks) {
        if (b.settled) continue; // rubble now
        b.x += b.vx * ms; b.y += b.vy * ms;
        b.vz -= GRAVITY * ms; b.z += b.vz * ms;
        // Over the footprint the ground is the heap, a mound highest in the middle.
        const d2 = ((b.x - b.cx) ** 2 + (b.y - b.cy) ** 2) / b.r2;
        const floor = d2 < 1 ? b.heap * (1.15 - 0.6 * d2) + b.size * 0.4 : 0;
        if (b.z <= floor) { b.z = floor; b.settled = true; }
      }
      for (const p of puffs) {
        p.z += p.vz * ms;
        p.size += p.grow * ms;
        p.life -= ms / 4500;
      }
      if (puffs.some(p => p.life <= 0)) puffs = puffs.filter(p => p.life > 0);
    },

    onAdd(m, gl) {
      map = m;
      glRef = (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) || 'drawBuffers' in gl
        ? (gl as WebGL2RenderingContext)
        : null;
      pointProg = compile(gl, POINT_VS, POINT_FS);
      menProg = compile(gl, MEN_VS, MOONLIT_UNIT_FS);
      lineProg = compile(gl, LINE_VS, LINE_FS);
      pointVao = makeVao(gl, pointProg, 'p');
      menVao = makeMenVao(gl, menProg);
      lineVao = makeVao(gl, lineProg, 'l');
      atlasTex = uploadMoonlitAtlasTexture(gl);
      const ptRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
      maxPt = Math.min(128.0, (ptRange && ptRange[1]) || 64.0);
      gl.activeTexture(gl.TEXTURE0);
      attachSwarmGpu();
    },

    render(gl, args) {
      if (!sim || !mapping || !model || !pointProg || !menProg || !lineProg || !map) return;
      const matrix = mul(args.defaultProjectionData.mainMatrix, model);
      const m32 = Float32Array.from(matrix);
      // Pixels per metre at clip depth w = 1, along the field's width: the dots' size scale.
      const mpp = mapping.metresPerPx;
      const k = 0.5 * Math.hypot(gl.drawingBufferWidth * matrix[0], gl.drawingBufferHeight * matrix[1]) / mpp;
      const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
      const nowSec = performance.now() * 0.001;

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const f0 = performance.now();
      attachSwarmGpu();
      // Mass free walk (trial, `motion=swarm`): the men are drawn straight from the engine's arrays (lib/battle/swarmDraw.ts).
      const sw = sim && sim.crowd.mode === 'flow' && sim.crowd.flow instanceof SwarmCrowd && sim.crowd.flow.drawState ? sim.crowd.flow : null;
      if (sw && !swarmDraw) swarmDraw = createSwarmDraw(gl);
      const swarmOn = !!(sw && swarmDraw && sim && swarmDraw.fits(sim.formations));
      fillPoints(swarmOn, m32, nowSec);
      if (swarmOn) {
        drawn = swarmDraw!.draw(sw!, sim!.formations, m32, k, mpp, heights, STAND_M, FLY_M, DEAD_DIM);
      } else if (men.n > 0 && atlasTex) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, atlasTex);
        gl.useProgram(menProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(menProg, 'u_matrix'), false, m32);
        gl.uniform1f(gl.getUniformLocation(menProg, 'u_k'), k);
        gl.uniform1f(gl.getUniformLocation(menProg, 'u_dpr'), dpr);
        gl.uniform1f(gl.getUniformLocation(menProg, 'u_maxPt'), maxPt);
        gl.uniform1i(gl.getUniformLocation(menProg, 'u_atlas'), 2);
        gl.bindVertexArray(menVao);
        uploadMen(gl);
        gl.drawArrays(gl.POINTS, 0, men.n);
        gl.activeTexture(gl.TEXTURE0);
      }
      fillMs = performance.now() - f0;
      if (points.n > 0) {
        gl.useProgram(pointProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(pointProg, 'u_matrix'), false, m32);
        gl.uniform1f(gl.getUniformLocation(pointProg, 'u_k'), k);
        gl.bindVertexArray(pointVao);
        upload(gl, points, true);
        if (FX_V2) gl.depthMask(false); // soft effect blobs must not hide each other: they layer in the order they are pushed
        gl.drawArrays(gl.POINTS, 0, points.n);
        if (FX_V2) gl.depthMask(true);
      }

      fillLines();
      if (lines.n) {
        gl.useProgram(lineProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'u_matrix'), false, m32);
        gl.bindVertexArray(lineVao);
        upload(gl, lines, false);
        gl.drawArrays(gl.LINES, 0, lines.n);
      }
      gl.bindVertexArray(null);
    },

    onRemove(_m, gl) {
      glRef = null;
      swarmDraw?.dispose();
      swarmDraw = null;
      Object.values(bufs).forEach(b => gl.deleteBuffer(b));
      if (pointVao) gl.deleteVertexArray(pointVao);
      if (menVao) gl.deleteVertexArray(menVao);
      if (lineVao) gl.deleteVertexArray(lineVao);
      if (atlasTex) gl.deleteTexture(atlasTex);
      if (pointProg) gl.deleteProgram(pointProg);
      if (menProg) gl.deleteProgram(menProg);
      if (lineProg) gl.deleteProgram(lineProg);
    },
  };
};
