import type { SwarmCrowd } from './swarm';
import type { Formation } from './formations';

/**
 * Drawing the mass free walk (lib/battle/swarm.ts, trial behind `motion=swarm`) straight from its position arrays, for
 * lib/battle/mapBattleLayer.ts. Measured in the browser on 2026-12-06 at 500k vs 500k: copying every man into his
 * soldier record cost 59 ms a frame and filling the layer's buffer from the records another 92 ms. Here the CPU does no
 * work per man per frame:
 *  - each man's position now and before his last move go to the graphics card once per battle step, straight from the
 *    engine's arrays (no copying man by man); colour and block once;
 *  - the card glides each dot between the two (one step behind, as the zombie game does, over 4 steps for a far man
 *    with `far=4`), lifts it onto the terrain and sizes it by its block.
 * Same look as the layer's own dots: the fallen dimmed on the ground, the living a metre up, flyers higher.
 */

const MAX_BLOCKS = 192;

const VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform float u_k;
uniform float u_tick;
uniform float u_frac;
uniform vec2 u_block[${MAX_BLOCKS}]; // size (m), height above the ground (m)
uniform highp sampler2D u_heights;
uniform vec4 u_hdim;                  // cols, rows, field width px, field height px (cols 0 = flat)
uniform float u_dim;
in float a_cx; in float a_cy; in float a_px; in float a_py;
in float a_moved; in float a_span; in float a_alive; in float a_blk;
in vec4 a_color;
out vec4 v_color;
float heightAt(vec2 p) {
  if (u_hdim.x < 1.0) return 0.0;
  vec2 f = clamp(p / u_hdim.zw * (u_hdim.xy - 1.0), vec2(0.0), u_hdim.xy - 1.001);
  ivec2 i = ivec2(floor(f));
  vec2 t = f - vec2(i);
  float a = texelFetch(u_heights, i, 0).r, b = texelFetch(u_heights, i + ivec2(1, 0), 0).r;
  float c = texelFetch(u_heights, i + ivec2(0, 1), 0).r, d = texelFetch(u_heights, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
void main() {
  bool alive = a_alive > 0.5;
  float g = alive ? clamp((u_tick - a_moved + u_frac) / max(1.0, a_span), 0.0, 1.0) : 1.0;
  vec2 p = mix(vec2(a_px, a_py), vec2(a_cx, a_cy), g);
  vec2 blk = u_block[int(a_blk)];
  float z = (alive ? blk.y : 0.28) + heightAt(p);
  float size = alive ? blk.x : blk.x * 0.9;
  gl_Position = u_matrix * vec4(p, z, 1.0);
  gl_PointSize = clamp(u_k * size / gl_Position.w, 1.5, 28.0);
  v_color = alive ? a_color : vec4(a_color.rgb * u_dim, a_color.a);
}`;

const FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  if (dot(d, d) > 0.25) discard;
  outColor = v_color;
}`;

export interface SwarmDrawHeights { cols: number; rows: number; width: number; height: number; data: Float32Array }

export const createSwarmDraw = (gl: WebGL2RenderingContext) => {
  const prog = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`swarm draw shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`swarm draw program: ${gl.getProgramInfoLog(prog)}`);
  const vao = gl.createVertexArray()!;
  const names = ['a_cx', 'a_cy', 'a_px', 'a_py', 'a_moved', 'a_span', 'a_alive', 'a_blk', 'a_color'] as const;
  const buf: Record<string, WebGLBuffer> = {};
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
  const U = { matrix: u('u_matrix'), k: u('u_k'), tick: u('u_tick'), frac: u('u_frac'), block: u('u_block'), heights: u('u_heights'), hdim: u('u_hdim'), dim: u('u_dim') };
  const tex = gl.createTexture()!;
  let texFor: SwarmDrawHeights | null = null;
  let staticFor: object | null = null;
  let uploadedTick = -1;
  let deadSeen = -1;
  const blockData = new Float32Array(MAX_BLOCKS * 2);

  const upload = (n: string, data: ArrayBufferView) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf[n]);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  };

  return {
    /** Can this battle be drawn here (not too many blocks for the shader)? */
    fits: (forms: Formation[]) => forms.length <= MAX_BLOCKS,

    /**
     * Draw every man of `swarm`. `matrix`: field px (+ metres up) to clip space; `k`: pixels per metre at depth 1;
     * `mpp`: metres per field px. Returns the number of men drawn alive.
     */
    draw(swarm: SwarmCrowd, forms: Formation[], matrix: Float32Array, k: number, mpp: number, heights: SwarmDrawHeights | null, standM: number, flyM: number, deadDim: number) {
      const d = swarm.drawState;
      if (!d) return 0;
      const S = d.S;
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      // Once per battle: colour and block of every man.
      if (staticFor !== S) {
        staticFor = S;
        upload('a_color', new Uint8Array(d.colors.buffer, d.colors.byteOffset, S.n * 4));
        upload('a_blk', S.blk);
        uploadedTick = -1; deadSeen = -1;
      }
      // Once per battle step: where every man stands now and stood before his last move (straight from the engine).
      if (uploadedTick !== d.tick) {
        uploadedTick = d.tick;
        upload('a_cx', S.x[S.cur]); upload('a_cy', S.y[S.cur]);
        upload('a_px', S.px); upload('a_py', S.py);
        upload('a_moved', S.movedAt); upload('a_span', S.span);
      }
      if (deadSeen !== d.dead) { deadSeen = d.dead; upload('a_alive', S.alive); }
      // Per block: dot size (a bit over half the block's spacing, as the layer's own dots) and height above ground.
      for (let b = 0; b < forms.length; b++) {
        const f = forms[b];
        const size = Math.max(0.35, f.gap * mpp * 0.55, d.radius[b] * 1.6 * mpp);
        blockData[b * 2] = f.isFlying ? size * 1.6 : size;
        blockData[b * 2 + 1] = f.isFlying ? flyM : standM;
      }
      gl.uniform2fv(U.block, blockData);
      gl.uniformMatrix4fv(U.matrix, false, matrix);
      gl.uniform1f(U.k, k);
      gl.uniform1f(U.tick, d.tick);
      gl.uniform1f(U.frac, d.frac);
      gl.uniform1f(U.dim, deadDim);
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
      gl.uniform1i(U.heights, 0);
      gl.uniform4f(U.hdim, heights ? heights.cols : 0, heights ? heights.rows : 0, heights ? heights.width : 1, heights ? heights.height : 1);
      gl.drawArrays(gl.POINTS, 0, S.n);
      gl.bindVertexArray(null);
      return S.n - d.dead;
    },

    dispose() {
      for (const b of Object.values(buf)) gl.deleteBuffer(b);
      gl.deleteVertexArray(vao);
      gl.deleteTexture(tex);
      gl.deleteProgram(prog);
    },
  };
};

export type SwarmDraw = ReturnType<typeof createSwarmDraw>;
