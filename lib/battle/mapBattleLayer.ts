import * as maplibregl from 'maplibre-gl';
import { dim32, packColor } from './color';
import { compactInPlace, SHELL } from './effects';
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

const POINT_VS = `#version 300 es
uniform mat4 u_matrix;
uniform float u_k;
in vec3 a_pos;
in vec4 a_color;
in float a_size;
out vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  // a_size is metres: the same soldier is bigger near the camera and smaller far away
  gl_PointSize = clamp(u_k * a_size / gl_Position.w, 1.5, 28.0);
  v_color = a_color;
}`;
const POINT_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  if (dot(d, d) > 0.25) discard;
  outColor = v_color;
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

const SHELL_COLOR = packColor('#1f2937');
const ARROW_COLORS = [packColor('#f4efe4'), packColor('#ffd98a')];

export interface MapBattleLayer extends maplibregl.CustomLayerInterface {
  /** What to draw: the running simulation and where its field lies. */
  setBattle: (sim: BattleSim | null, mapping: FieldMapping | null) => void;
  /** Advance the purely visual effects (specks, beams, blasts) by `timeScale` canvas frames. */
  advanceEffects: (timeScale: number, maxEffects: number) => void;
  /** Dots drawn on the last frame, for the page's status line. */
  lastDrawn: () => number;
}

export const createMapBattleLayer = (id: string): MapBattleLayer => {
  let map: maplibregl.Map | null = null;
  let sim: BattleSim | null = null;
  let mapping: FieldMapping | null = null;
  let model: Float64Array | null = null;
  let pointProg: WebGLProgram | null = null;
  let lineProg: WebGLProgram | null = null;
  let pointVao: WebGLVertexArrayObject | null = null;
  let lineVao: WebGLVertexArrayObject | null = null;
  const bufs: Record<string, WebGLBuffer> = {};
  const points = new Batch();
  const lines = new Batch();
  let drawn = 0;

  const fillPoints = () => {
    points.reset();
    if (!sim || !mapping) return;
    const mpp = mapping.metresPerPx;
    // The fallen first, then the living, so a living dot wins where they overlap.
    // A dot covers a bit over half the spacing of its block, so ranks read as men with ground between them, not a solid bar.
    const forms = sim.formations;
    const sizeOf = (d: (typeof sim.particles)[number]) => Math.max(0.35, forms[d.stackIndex].gap * mpp * 0.55, d.radius * 1.6 * mpp);
    for (const d of sim.particles) {
      if (!d.dead) continue;
      points.push(d.x, d.y, 0.08, dim32(d.color32, DEAD_DIM), sizeOf(d) * 0.9);
    }
    for (const d of sim.particles) {
      if (d.dead) continue;
      points.push(d.x, d.y, d.isFlying ? FLY_M : STAND_M, d.color32, sizeOf(d) * (d.isFlying ? 1.6 : 1));
    }
    drawn = points.n;
    const gore = sim.fx.gore;
    for (let i = 0; i < gore.cap; i++) {
      if (gore.life[i] <= 0) continue;
      const a = Math.round(Math.max(0, Math.min(1, gore.life[i])) * 255);
      points.push(gore.x[i], gore.y[i], 0.12, ((gore.color[i] & 0x00ffffff) | (a << 24)) >>> 0, 0.35);
    }
    const pool = sim.fx.arrows;
    for (let i = 0; i < pool.n; i++) {
      if (pool.kind[i] !== SHELL) continue;
      const t = pool.t[i];
      points.push(pool.sx[i] + (pool.ex[i] - pool.sx[i]) * t, pool.sy[i] + (pool.ey[i] - pool.sy[i]) * t,
        LAUNCH_M + pool.arc[i] * mpp * 4 * t * (1 - t), SHELL_COLOR, 1.4);
    }
    for (const ex of sim.fx.explosions) {
      if (ex.life <= 0) continue;
      points.push(ex.x, ex.y, 1.5, packColor(ex.color, Math.round(Math.max(0, ex.life) * 200)), Math.max(1, ex.radius * 2 * mpp));
    }
    for (const b of sim.fx.breath) {
      if (b.life <= 0) continue;
      points.push(b.x, b.y, 3, packColor(b.color, Math.round(Math.max(0, b.life) * 150)), b.size * 2 * mpp);
    }
  };

  const fillLines = () => {
    lines.reset();
    if (!sim || !mapping) return;
    const mpp = mapping.metresPerPx;
    const pool = sim.fx.arrows;
    for (let i = 0; i < pool.n; i++) {
      if (pool.kind[i] === SHELL) continue;
      const t = pool.t[i];
      const t0 = Math.max(0, t - (pool.kind[i] === 1 ? 0.05 : 0.07));
      const color = ARROW_COLORS[pool.team[i]] ?? ARROW_COLORS[0];
      for (const tt of [t0, t]) {
        // Real arc: the canvas's "up the screen" is height above Riga here.
        lines.push(pool.sx[i] + (pool.ex[i] - pool.sx[i]) * tt, pool.sy[i] + (pool.ey[i] - pool.sy[i]) * tt,
          LAUNCH_M + pool.arc[i] * mpp * 4 * tt * (1 - tt), color);
      }
    }
    for (const b of sim.fx.beams) {
      if (b.life <= 0) continue;
      const c = packColor(b.color, Math.round(Math.max(0, b.life) * 255));
      lines.push(b.x1, b.y1, 2.5, c);
      lines.push(b.x2, b.y2, 1.2, c);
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
      for (const b of fx.breath) { b.x += b.vx * timeScale; b.y += b.vy * timeScale; b.life -= 0.04 * timeScale; b.size += 0.1 * timeScale; }
      for (const e of fx.explosions) { e.life -= 0.05 * timeScale; e.radius = e.maxRadius * (1 - e.life); }
      for (const b of fx.beams) b.life -= 0.05 * timeScale;
      const alive = (e: { life: number }) => e.life > 0;
      compactInPlace(fx.breath, alive, maxEffects);
      compactInPlace(fx.explosions, alive, maxEffects);
      compactInPlace(fx.beams, alive, maxEffects);
    },

    lastDrawn: () => drawn,

    onAdd(m, gl) {
      map = m;
      pointProg = compile(gl, POINT_VS, POINT_FS);
      lineProg = compile(gl, LINE_VS, LINE_FS);
      pointVao = makeVao(gl, pointProg, 'p');
      lineVao = makeVao(gl, lineProg, 'l');
    },

    render(gl, args) {
      if (!sim || !mapping || !model || !pointProg || !lineProg || !map) return;
      const matrix = mul(args.defaultProjectionData.mainMatrix, model);
      const m32 = Float32Array.from(matrix);
      // Pixels per metre at clip depth w = 1, along the field's width: the dots' size scale.
      const mpp = mapping.metresPerPx;
      const k = 0.5 * Math.hypot(gl.drawingBufferWidth * matrix[0], gl.drawingBufferHeight * matrix[1]) / mpp;

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      fillPoints();
      gl.useProgram(pointProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(pointProg, 'u_matrix'), false, m32);
      gl.uniform1f(gl.getUniformLocation(pointProg, 'u_k'), k);
      gl.bindVertexArray(pointVao);
      upload(gl, points, true);
      gl.drawArrays(gl.POINTS, 0, points.n);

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
      Object.values(bufs).forEach(b => gl.deleteBuffer(b));
      if (pointVao) gl.deleteVertexArray(pointVao);
      if (lineVao) gl.deleteVertexArray(lineVao);
      if (pointProg) gl.deleteProgram(pointProg);
      if (lineProg) gl.deleteProgram(lineProg);
    },
  };
};
