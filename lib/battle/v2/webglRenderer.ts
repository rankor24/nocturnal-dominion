/**
 * WebGL2 Renderer for the Two-Tier Urban Battle Sandbox.
 *
 * Key feature: Single-call instanced shader cluster expansion (`drawArraysInstanced`)
 * draws up to 500,000 crisp human-scaled dots from ~50k-65k simulated agents with zero
 * sparse giant confetti, plus persistent corpse accumulation, ground density/clash glow,
 * arcing arrows, rubble dust clouds, and 3D-shaded Riga buildings.
 */

import { CELL_BUILDING, CELL_ROAD, CELL_RUBBLE, CELL_WATER, UrbanGrid } from './grid';
import { Projectile, SEGMENTS, SQUAD_DEAD, SQUAD_ROUTING, Squad } from './tier0';

const QUAD_VS = `#version 300 es
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_uv * 2.0 - 1.0, 0.0, 1.0);
}`;

const MAP_FS = `#version 300 es
precision mediump float;
uniform sampler2D u_map;
uniform sampler2D u_dens;
uniform vec2 u_pan;
uniform float u_zoom;
uniform float u_showMass;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec2 uv = (v_uv - 0.5) / u_zoom + 0.5 + u_pan;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(0.05, 0.055, 0.065, 1.0);
    return;
  }
  vec2 texUv = vec2(uv.x, 1.0 - uv.y);
  vec4 base = texture(u_map, texUv);
  float d = texture(u_dens, texUv).r;
  // Subtle tactical mass glow under dense formations so 500k armies feel heavy and readable
  vec3 col = base.rgb + vec3(0.09, 0.05, 0.05) * d * u_showMass;
  outColor = vec4(col, 1.0);
}`;

const SOLDIER_VS = `#version 300 es
uniform vec2 u_world;
uniform vec2 u_pan;
uniform float u_zoom;
uniform float u_pxScale;
uniform int u_clusterK;

in vec2 a_pos;
in vec4 a_color;
in float a_size;

out vec4 v_color;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 pos = a_pos;
  float shade = 1.0;
  if (u_clusterK > 1) {
    // Deterministic per-sub-soldier scatter inside a tight human-scale disc (zero CPU cost!)
    float id = float(gl_InstanceID);
    float sub = float(gl_VertexID);
    float a = hash12(vec2(id * 0.37 + sub * 17.3, sub * 3.71 + 1.1)) * 6.2831853;
    float r = sqrt(hash12(vec2(sub * 11.7 + 2.3, id * 0.53 + sub))) * (1.25 + 0.22 * float(u_clusterK));
    pos += vec2(cos(a), sin(a)) * r;
    shade = 0.82 + 0.34 * hash12(vec2(id + sub * 5.1, sub * 9.3));
  }

  vec2 uv = vec2(pos.x / u_world.x, 1.0 - pos.y / u_world.y);
  vec2 screen = (uv - 0.5 - u_pan) * u_zoom + 0.5;
  gl_Position = vec4(screen * 2.0 - 1.0, 0.0, 1.0);

  float ptM = u_clusterK > 1 ? a_size * 0.86 : a_size;
  gl_PointSize = clamp(ptM * u_pxScale * u_zoom, 1.6, 11.0);
  v_color = vec4(a_color.rgb * shade, a_color.a);
}`;

const SOLDIER_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d);
  if (r2 > 0.25) discard;
  // Crisp centre with soft edge so overlapping soldiers look organic, not square pixels
  float rim = smoothstep(0.25, 0.09, r2);
  outColor = vec4(v_color.rgb, v_color.a * rim);
}`;

const CORPSE_VS = `#version 300 es
uniform vec2 u_world;
uniform vec2 u_pan;
uniform float u_zoom;
uniform float u_pxScale;
in vec2 a_pos;
in vec4 a_color;
out vec4 v_color;
void main() {
  vec2 uv = vec2(a_pos.x / u_world.x, 1.0 - a_pos.y / u_world.y);
  vec2 screen = (uv - 0.5 - u_pan) * u_zoom + 0.5;
  gl_Position = vec4(screen * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = clamp(1.15 * u_pxScale * u_zoom, 1.3, 6.5);
  v_color = a_color;
}`;

const GLOW_VS = `#version 300 es
uniform vec2 u_world;
uniform vec2 u_pan;
uniform float u_zoom;
uniform float u_pxScale;
in vec2 a_pos;
in vec4 a_color;
in float a_size;
out vec4 v_color;
void main() {
  vec2 uv = vec2(a_pos.x / u_world.x, 1.0 - a_pos.y / u_world.y);
  vec2 screen = (uv - 0.5 - u_pan) * u_zoom + 0.5;
  gl_Position = vec4(screen * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = clamp(a_size * u_pxScale * u_zoom, 4.0, 140.0);
  v_color = a_color;
}`;

const GLOW_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d);
  if (r2 > 0.25) discard;
  float falloff = exp(-r2 * 14.0);
  outColor = vec4(v_color.rgb, v_color.a * falloff);
}`;

function compile(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const prog = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vsSrc],
    [gl.FRAGMENT_SHADER, fsSrc],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(`Shader error: ${gl.getShaderInfoLog(s)}`);
    }
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`Link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

interface DustPuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  isClash: boolean;
  overrun: boolean;
}

const MAX_CORPSES = 180000;

export class UrbanWebGLRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private octx: CanvasRenderingContext2D;

  private mapProg: WebGLProgram;
  private soldierProg: WebGLProgram;
  private corpseProg: WebGLProgram;
  private glowProg: WebGLProgram;

  private quadVao: WebGLVertexArrayObject;
  private soldierVao: WebGLVertexArrayObject;
  private soldierBuf: WebGLBuffer;
  private corpseVao: WebGLVertexArrayObject;
  private corpseBuf: WebGLBuffer;
  private glowVao: WebGLVertexArrayObject;
  private glowBuf: WebGLBuffer;

  private mapTex: WebGLTexture;
  private densTex: WebGLTexture;

  private worldW = 920;
  private worldH = 560;
  private liveCount = 0;
  private clusterK = 1;
  private corpseCount = 0;
  private corpseHead = 0;
  private puffs: DustPuff[] = [];

  public zoom = 1.0;
  public panX = 0.0;
  public panY = 0.0;
  public showMass = true;
  public showFronts = false;
  public showFlow = false;

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
    this.canvas = canvas;
    this.overlay = overlay;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.octx = overlay.getContext('2d')!;

    this.mapProg = compile(gl, QUAD_VS, MAP_FS);
    this.soldierProg = compile(gl, SOLDIER_VS, SOLDIER_FS);
    this.corpseProg = compile(gl, CORPSE_VS, SOLDIER_FS);
    this.glowProg = compile(gl, GLOW_VS, GLOW_FS);

    // Full-screen quad VAO
    this.quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.quadVao);
    const qb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const uvLoc = gl.getAttribLocation(this.mapProg, 'a_uv');
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0);

    // Soldier instanced VAO (stride 16 bytes: x, y, u32 color, float size)
    this.soldierVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.soldierVao);
    this.soldierBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.soldierBuf);
    const sPos = gl.getAttribLocation(this.soldierProg, 'a_pos');
    const sCol = gl.getAttribLocation(this.soldierProg, 'a_color');
    const sSiz = gl.getAttribLocation(this.soldierProg, 'a_size');
    gl.enableVertexAttribArray(sPos);
    gl.vertexAttribPointer(sPos, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribDivisor(sPos, 1);
    gl.enableVertexAttribArray(sCol);
    gl.vertexAttribPointer(sCol, 4, gl.UNSIGNED_BYTE, true, 16, 8);
    gl.vertexAttribDivisor(sCol, 1);
    gl.enableVertexAttribArray(sSiz);
    gl.vertexAttribPointer(sSiz, 1, gl.FLOAT, false, 16, 12);
    gl.vertexAttribDivisor(sSiz, 1);

    // Corpse ring buffer VAO (stride 12 bytes: x, y, u32 color)
    this.corpseVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.corpseVao);
    this.corpseBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corpseBuf);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_CORPSES * 12, gl.DYNAMIC_DRAW);
    const cPos = gl.getAttribLocation(this.corpseProg, 'a_pos');
    const cCol = gl.getAttribLocation(this.corpseProg, 'a_color');
    gl.enableVertexAttribArray(cPos);
    gl.vertexAttribPointer(cPos, 2, gl.FLOAT, false, 12, 0);
    gl.enableVertexAttribArray(cCol);
    gl.vertexAttribPointer(cCol, 4, gl.UNSIGNED_BYTE, true, 12, 8);

    // Glow / dust VAO (stride 28 bytes: x, y, r, g, b, a, size)
    this.glowVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.glowVao);
    this.glowBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuf);
    const gPos = gl.getAttribLocation(this.glowProg, 'a_pos');
    const gCol = gl.getAttribLocation(this.glowProg, 'a_color');
    const gSiz = gl.getAttribLocation(this.glowProg, 'a_size');
    gl.enableVertexAttribArray(gPos);
    gl.vertexAttribPointer(gPos, 2, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(gCol);
    gl.vertexAttribPointer(gCol, 4, gl.FLOAT, false, 28, 8);
    gl.enableVertexAttribArray(gSiz);
    gl.vertexAttribPointer(gSiz, 1, gl.FLOAT, false, 28, 24);

    gl.bindVertexArray(null);

    this.mapTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.mapTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.densTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.densTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  public resetCorpsesAndFx(): void {
    this.corpseCount = 0;
    this.corpseHead = 0;
    this.puffs.length = 0;
  }

  /** Bake Riga terrain + 3D-shaded rooftops into the GPU map texture (fast: ~2 ms). */
  public uploadTerrain(grid: UrbanGrid): void {
    this.worldW = grid.widthM;
    this.worldH = grid.depthM;
    const { cols, rows, kind, sdf } = grid;
    const rgba = new Uint8Array(cols * rows * 4);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const k = kind[i];
        // Subtle cobblestone grain
        const grain = ((c * 37 + r * 73) ^ (c * 13)) & 7;
        let R = 27 + grain * 0.6;
        let G = 30 + grain * 0.6;
        let B = 32 + grain * 0.7;

        if (k === CELL_ROAD) {
          R = 45 + grain * 0.9;
          G = 43 + grain * 0.8;
          B = 40 + grain * 0.7;
        } else if (k === CELL_RUBBLE) {
          R = 72 + grain * 3.0;
          G = 58 + grain * 2.2;
          B = 49 + grain * 1.8;
        } else if (k === CELL_WATER) {
          R = 16;
          G = 34 + (grain & 3) * 2;
          B = 54 + (grain & 3) * 3;
        } else if (k === CELL_BUILDING) {
          // 3D rooftop shading using south-east light + crisp eaves highlight
          const edge = sdf[i] > -2.4 ? 1 : 0;
          const northLit = r > 0 && kind[i - cols] !== CELL_BUILDING ? 14 : 0;
          const westLit = c > 0 && kind[i - 1] !== CELL_BUILDING ? 10 : 0;
          R = 64 + edge * 14 + northLit + westLit;
          G = 50 + edge * 10 + northLit * 0.8 + westLit * 0.8;
          B = 54 + edge * 10 + northLit * 0.8 + westLit * 0.8;
        } else {
          // Soft building drop shadow on street cells right south-east of a building
          const shadow =
            r > 2 && c > 2 && kind[(r - 2) * cols + (c - 2)] === CELL_BUILDING ? 0.68 : 1.0;
          R *= shadow;
          G *= shadow;
          B *= shadow;
        }

        const p = i * 4;
        rgba[p] = Math.min(255, R);
        rgba[p + 1] = Math.min(255, G);
        rgba[p + 2] = Math.min(255, B);
        rgba[p + 3] = 255;
      }
    }

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.mapTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  public uploadCrowdFrame(
    liveBuf: Float32Array,
    liveCount: number,
    deadBuf: Float32Array,
    deadCount: number,
    densityTex: Uint8Array,
    densCols: number,
    densRows: number,
    clusterK: number,
  ): void {
    const gl = this.gl;
    this.liveCount = liveCount;
    this.clusterK = clusterK;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.soldierBuf);
    gl.bufferData(gl.ARRAY_BUFFER, liveBuf, gl.STREAM_DRAW);

    if (deadCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.corpseBuf);
      const count = Math.min(deadCount, MAX_CORPSES);
      const tail = Math.min(count, MAX_CORPSES - this.corpseHead);
      gl.bufferSubData(gl.ARRAY_BUFFER, this.corpseHead * 12, deadBuf.subarray(0, tail * 3));
      if (tail < count) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, deadBuf.subarray(tail * 3, count * 3));
      }
      this.corpseHead = (this.corpseHead + count) % MAX_CORPSES;
      this.corpseCount = Math.min(MAX_CORPSES, this.corpseCount + count);
    }

    gl.bindTexture(gl.TEXTURE_2D, this.densTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, densCols, densRows, 0, gl.RED, gl.UNSIGNED_BYTE, densityTex);
  }

  public addCollapseBurst(cx: number, cy: number, radiusM: number): void {
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + (i % 3) * 0.2;
      const spd = 4 + (i % 5) * 3.5;
      this.puffs.push({
        x: cx + Math.cos(a) * radiusM * 0.35,
        y: cy + Math.sin(a) * radiusM * 0.35,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 16 + (i % 4) * 7,
        life: 1.9,
        maxLife: 1.9,
        isClash: false,
        overrun: false,
      });
    }
  }

  public addClashSparks(clashes: { x: number; y: number; intensity: number; overrun: boolean }[]): void {
    for (const c of clashes) {
      if (this.puffs.length > 350) break;
      this.puffs.push({
        x: c.x,
        y: c.y,
        vx: 0,
        vy: 0,
        size: c.overrun ? 26 : 11 + c.intensity * 6,
        life: c.overrun ? 0.55 : 0.25,
        maxLife: c.overrun ? 0.55 : 0.25,
        isClash: true,
        overrun: c.overrun,
      });
    }
  }

  public screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const sx = (clientX - rect.left) / rect.width;
    const sy = 1 - (clientY - rect.top) / rect.height;
    const uvX = (sx - 0.5) / this.zoom + 0.5 + this.panX;
    const uvY = (sy - 0.5) / this.zoom + 0.5 + this.panY;
    return { x: uvX * this.worldW, y: (1 - uvY) * this.worldH };
  }

  private worldToOverlay(wx: number, wy: number, w: number, h: number): [number, number] {
    const uvX = wx / this.worldW;
    const uvY = 1 - wy / this.worldH;
    const sx = (uvX - 0.5 - this.panX) * this.zoom + 0.5;
    const sy = (uvY - 0.5 - this.panY) * this.zoom + 0.5;
    return [sx * w, (1 - sy) * h];
  }

  public render(
    dt: number,
    grid: UrbanGrid,
    squads: Squad[],
    projectiles: Projectile[],
    timeSec: number,
    flowFx?: Float32Array,
    flowFy?: Float32Array,
  ): void {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.05, 0.055, 0.065, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const pxScale = w / this.worldW;

    // 1. Base Riga map + density mass shading
    gl.useProgram(this.mapProg);
    gl.bindVertexArray(this.quadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mapTex);
    gl.uniform1i(gl.getUniformLocation(this.mapProg, 'u_map'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.densTex);
    gl.uniform1i(gl.getUniformLocation(this.mapProg, 'u_dens'), 1);
    gl.uniform2f(gl.getUniformLocation(this.mapProg, 'u_pan'), this.panX, this.panY);
    gl.uniform1f(gl.getUniformLocation(this.mapProg, 'u_zoom'), this.zoom);
    gl.uniform1f(gl.getUniformLocation(this.mapProg, 'u_showMass'), this.showMass ? 1.0 : 0.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Persistent corpses
    if (this.corpseCount > 0) {
      gl.useProgram(this.corpseProg);
      gl.bindVertexArray(this.corpseVao);
      gl.uniform2f(gl.getUniformLocation(this.corpseProg, 'u_world'), this.worldW, this.worldH);
      gl.uniform2f(gl.getUniformLocation(this.corpseProg, 'u_pan'), this.panX, this.panY);
      gl.uniform1f(gl.getUniformLocation(this.corpseProg, 'u_zoom'), this.zoom);
      gl.uniform1f(gl.getUniformLocation(this.corpseProg, 'u_pxScale'), pxScale);
      gl.drawArrays(gl.POINTS, 0, this.corpseCount);
    }

    // 3. Living soldiers (single instanced call expanding clusterK dots per agent!)
    if (this.liveCount > 0) {
      gl.useProgram(this.soldierProg);
      gl.bindVertexArray(this.soldierVao);
      gl.uniform2f(gl.getUniformLocation(this.soldierProg, 'u_world'), this.worldW, this.worldH);
      gl.uniform2f(gl.getUniformLocation(this.soldierProg, 'u_pan'), this.panX, this.panY);
      gl.uniform1f(gl.getUniformLocation(this.soldierProg, 'u_zoom'), this.zoom);
      gl.uniform1f(gl.getUniformLocation(this.soldierProg, 'u_pxScale'), pxScale);
      gl.uniform1i(gl.getUniformLocation(this.soldierProg, 'u_clusterK'), this.clusterK);
      gl.drawArraysInstanced(gl.POINTS, 0, this.clusterK, this.liveCount);
    }

    // 4. Clash heat glows & building collapse dust clouds
    if (this.puffs.length > 0) {
      const data = new Float32Array(this.puffs.length * 7);
      let n = 0;
      for (let i = this.puffs.length - 1; i >= 0; i--) {
        const p = this.puffs[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.puffs.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
        if (!p.isClash) p.size += 12 * dt;
        const t = p.life / p.maxLife;
        const o = n * 7;
        data[o] = p.x;
        data[o + 1] = p.y;
        if (p.overrun) {
          data[o + 2] = 1.0; data[o + 3] = 0.85; data[o + 4] = 0.25; data[o + 5] = t * 0.72;
        } else if (p.isClash) {
          data[o + 2] = 1.0; data[o + 3] = 0.38; data[o + 4] = 0.14; data[o + 5] = t * 0.42;
        } else {
          data[o + 2] = 0.62; data[o + 3] = 0.56; data[o + 4] = 0.50; data[o + 5] = t * 0.55;
        }
        data[o + 6] = p.size;
        n++;
      }
      if (n > 0) {
        gl.useProgram(this.glowProg);
        gl.bindVertexArray(this.glowVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuf);
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * 7), gl.STREAM_DRAW);
        gl.uniform2f(gl.getUniformLocation(this.glowProg, 'u_world'), this.worldW, this.worldH);
        gl.uniform2f(gl.getUniformLocation(this.glowProg, 'u_pan'), this.panX, this.panY);
        gl.uniform1f(gl.getUniformLocation(this.glowProg, 'u_zoom'), this.zoom);
        gl.uniform1f(gl.getUniformLocation(this.glowProg, 'u_pxScale'), pxScale);
        gl.drawArrays(gl.POINTS, 0, n);
      }
    }

    gl.bindVertexArray(null);

    // 5. Crisp 2D Canvas Overlay: building labels, arcing arrows, optional curved fronts & flow vectors
    const ctx = this.octx;
    ctx.clearRect(0, 0, w, h);

    // Building outlines + subtle labels
    ctx.font = `${Math.max(10, Math.round(11 * (w / 1100)))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    for (const b of grid.buildings) {
      if (b.collapsed) continue;
      ctx.beginPath();
      for (let i = 0; i < b.poly.length; i++) {
        const [sx, sy] = this.worldToOverlay(b.poly[i][0], b.poly[i][1], w, h);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(215, 195, 185, 0.25)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      if (b.name) {
        const [cx, cy] = this.worldToOverlay(b.cx, b.cy, w, h);
        ctx.fillStyle = 'rgba(235, 224, 214, 0.55)';
        ctx.fillText(b.name, cx, cy + 3);
      }
    }

    // Optional Flow Field arrows
    if (this.showFlow && flowFx && flowFy) {
      ctx.strokeStyle = 'rgba(130, 220, 175, 0.36)';
      ctx.lineWidth = 1.1;
      const step = 12;
      ctx.beginPath();
      for (let r = 6; r < grid.rows; r += step) {
        for (let c = 6; c < grid.cols; c += step) {
          const i = r * grid.cols + c;
          if (grid.kind[i] === CELL_BUILDING || grid.kind[i] === CELL_WATER) continue;
          const wx = (c + 0.5) * grid.cellM;
          const wy = (r + 0.5) * grid.cellM;
          const [sx, sy] = this.worldToOverlay(wx, wy, w, h);
          const [ex, ey] = this.worldToOverlay(wx + flowFx[i] * 10, wy + flowFy[i] * 10, w, h);
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
        }
      }
      ctx.stroke();
    }

    // Optional Tier 0 curved front lines & per-segment morale indicator
    if (this.showFronts) {
      for (const sq of squads) {
        if (sq.state === SQUAD_DEAD) continue;
        for (let k = 0; k < SEGMENTS - 1; k++) {
          if (sq.segBroken[k] || sq.segBroken[k + 1]) continue;
          const [x0, y0] = this.worldToOverlay(sq.segX[k], sq.segY[k], w, h);
          const [x1, y1] = this.worldToOverlay(sq.segX[k + 1], sq.segY[k + 1], w, h);
          const m = (sq.segMorale[k] + sq.segMorale[k + 1]) * 0.5;
          ctx.strokeStyle =
            sq.state === SQUAD_ROUTING
              ? 'rgba(255,255,255,0.28)'
              : m > 0.65
                ? sq.team === 0 ? 'rgba(255, 110, 110, 0.9)' : 'rgba(110, 195, 255, 0.9)'
                : m > 0.35
                  ? 'rgba(255, 200, 70, 0.95)'
                  : 'rgba(255, 65, 65, 1.0)';
          ctx.lineWidth = sq.overrunFlash > 0 ? 3.5 : 2.1;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
      }
    }

    // Arcing arrows & crossbow bolts
    ctx.lineWidth = 1.4;
    for (const p of projectiles) {
      const u = (timeSec - p.t0) / p.dur;
      if (u < 0 || u > 1) continue;
      const u0 = Math.max(0, u - 0.14);
      const arc0 = Math.sin(u0 * Math.PI) * 26;
      const arc1 = Math.sin(u * Math.PI) * 26;
      const wx0 = p.x0 + (p.x1 - p.x0) * u0;
      const wy0 = p.y0 + (p.y1 - p.y0) * u0 - arc0;
      const wx1 = p.x0 + (p.x1 - p.x0) * u;
      const wy1 = p.y0 + (p.y1 - p.y0) * u - arc1;
      const [sx0, sy0] = this.worldToOverlay(wx0, wy0, w, h);
      const [sx1, sy1] = this.worldToOverlay(wx1, wy1, w, h);
      ctx.strokeStyle = p.team === 0 ? 'rgba(255, 185, 165, 0.72)' : 'rgba(255, 232, 168, 0.78)';
      ctx.beginPath();
      ctx.moveTo(sx0, sy0);
      ctx.lineTo(sx1, sy1);
      ctx.stroke();
    }
  }
}
