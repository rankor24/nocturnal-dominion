import * as maplibregl from 'maplibre-gl';

/**
 * The historic centre with real roofs (Riga City Council LOD2, CC BY 4.0), drawn as one 3D mesh in a single call.
 * Built by tools/riga-3d/pack_lod2.py. Below `minZoom` nothing is drawn: the plainer extruded footprints show instead.
 */

const TWO_PI_R = 2 * Math.PI * 6378137;

/** [firstIndex, indexCount, minX, minY, minZ, maxX, maxY, maxZ]: a square of the city, so off-screen ones can be skipped. */
type Lod2Chunk = [number, number, number, number, number, number, number, number];
interface Lod2Header { cx: number; cy: number; q: number; stretch: number; nVerts: number; nIdx: number; chunks: Lod2Chunk[] }
interface Lod2Mesh { header: Lod2Header; positions: Int16Array; heights: Uint8Array; indices: Uint32Array }

const pad4 = (n: number) => (4 - (n % 4)) % 4;

const gunzip = async (buf: ArrayBuffer): Promise<ArrayBuffer> =>
  new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

export const parseLod2 = (buf: ArrayBuffer): Lod2Mesh => {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x32444f4c) throw new Error('not a LOD2 mesh file');
  const jsonLength = dv.getUint32(4, true);
  const header: Lod2Header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jsonLength)));
  let off = 8 + jsonLength + pad4(jsonLength);
  const positions = new Int16Array(buf, off, header.nVerts * 3);
  off += header.nVerts * 6;
  off += pad4(header.nVerts * 6);
  const heights = new Uint8Array(buf, off, header.nVerts);
  off += header.nVerts;
  off += pad4(header.nVerts);
  const indices = new Uint32Array(buf, off, header.nIdx);
  return { header, positions, heights, indices };
};

export const loadLod2 = async (url: string): Promise<Lod2Mesh> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  let buf = await res.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  // A server that already decoded the gzip leaves plain bytes; otherwise decompress here.
  if (b[0] === 0x1f && b[1] === 0x8b) buf = await gunzip(buf);
  return parseLod2(buf);
};

const VERTEX = `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in float a_h;
out vec3 v_enu;
out float v_h;
void main() {
  v_enu = a_pos;
  v_h = a_h * 0.5;
  gl_Position = u_matrix * vec4(a_pos, 1.0);
}`;

// Height ramp: the same stops as the extruded LOD1 buildings, so the two levels of detail read as one city.
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_enu;
in float v_h;
uniform vec3 u_light;
out vec4 outColor;

vec3 ramp(float h) {
  vec3 c0 = vec3(0.114, 0.102, 0.133);   // #1d1a22
  vec3 c1 = vec3(0.165, 0.133, 0.188);   // #2a2230
  vec3 c2 = vec3(0.263, 0.165, 0.227);   // #432a3a
  vec3 c3 = vec3(0.420, 0.165, 0.212);   // #6b2a36
  vec3 c4 = vec3(0.541, 0.165, 0.188);   // #8a2a30
  if (h < 10.0) return mix(c0, c1, h / 10.0);
  if (h < 25.0) return mix(c1, c2, (h - 10.0) / 15.0);
  if (h < 50.0) return mix(c2, c3, (h - 25.0) / 25.0);
  return mix(c3, c4, clamp((h - 50.0) / 50.0, 0.0, 1.0));
}

void main() {
  // Flat normal from the screen-space slope of the position: faces always point toward the viewer, which is outward for visible faces.
  vec3 n = normalize(cross(dFdx(v_enu), dFdy(v_enu)));
  float diffuse = max(dot(n, u_light), 0.0);
  vec3 col = ramp(v_h) * (0.40 + 0.95 * diffuse);
  col *= mix(0.72, 1.0, clamp(v_h / 14.0, 0.0, 1.0));   // walls darken toward the street
  col = mix(col, col * 1.15, smoothstep(0.55, 0.95, n.z));  // roofs a touch lighter
  outColor = vec4(col, 1.0);
}`;

const compile = (gl: WebGL2RenderingContext, type: number, src: string) => {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`LOD2 shader: ${gl.getShaderInfoLog(s)}`);
  return s;
};

/** a * b for column-major 4x4 matrices, in double precision. */
const mul = (a: ArrayLike<number>, b: ArrayLike<number>): Float64Array => {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = sum;
    }
  }
  return out;
};

/** Is any part of the chunk's box inside the view? (all 8 corners outside one clip plane = no) */
const inView = (m: Float64Array, c: Lod2Chunk): boolean => {
  let outLeft = 0, outRight = 0, outBottom = 0, outTop = 0, outNear = 0, outFar = 0;
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? c[5] : c[2];
    const y = i & 2 ? c[6] : c[3];
    const z = i & 4 ? c[7] : c[4];
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cx < -w) outLeft++;
    if (cx > w) outRight++;
    if (cy < -w) outBottom++;
    if (cy > w) outTop++;
    if (cz < -w) outNear++;
    if (cz > w) outFar++;
  }
  return !(outLeft === 8 || outRight === 8 || outBottom === 8 || outTop === 8 || outNear === 8 || outFar === 8);
};

// Direction toward the light in east / north / up: the sun low in the south-west, as the LOD1 layer's light.
const LIGHT = [-0.26, -0.558, 0.788];

export const createLod2Layer = (id: string, url: string, minZoom: number): maplibregl.CustomLayerInterface => {
  let map: maplibregl.Map | null = null;
  let program: WebGLProgram | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  const buffers: WebGLBuffer[] = [];
  let model: Float64Array | null = null; // translate(origin) * scale: turns mesh units into mercator coordinates
  let chunks: Lod2Chunk[] = [];
  let uMatrix: WebGLUniformLocation | null = null;
  let uLight: WebGLUniformLocation | null = null;

  return {
    id,
    type: 'custom',
    renderingMode: '3d',

    onAdd(m, gl) {
      map = m;
      const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
      program = gl.createProgram()!;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`LOD2 program: ${gl.getProgramInfoLog(program)}`);
      uMatrix = gl.getUniformLocation(program, 'u_matrix');
      uLight = gl.getUniformLocation(program, 'u_light');

      loadLod2(url).then(mesh => {
        const { header } = mesh;
        vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const bind = (data: ArrayBufferView, name: string, size: number, type: number) => {
          const buf = gl.createBuffer()!;
          buffers.push(buf);
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
          const loc = gl.getAttribLocation(program!, name);
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, size, type, false, 0, 0);
        };
        bind(mesh.positions, 'a_pos', 3, gl.SHORT);
        bind(mesh.heights, 'a_h', 1, gl.UNSIGNED_BYTE);
        const ibo = gl.createBuffer()!;
        buffers.push(ibo);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        chunks = header.chunks;

        // mesh units -> mercator [0..1]: origin + (x, -y, z) * quantum / world size (z is already stretched to mercator metres)
        const s = header.q / TWO_PI_R;
        const u0 = (header.cx + TWO_PI_R / 2) / TWO_PI_R;
        const v0 = (TWO_PI_R / 2 - header.cy) / TWO_PI_R;
        const translate = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, u0, v0, 0, 1];
        const scale = [s, 0, 0, 0, 0, -s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
        model = mul(translate, scale);
        map?.triggerRepaint();
      }).catch(err => console.warn('LOD2 centre mesh not loaded:', err));
    },

    render(gl, args) {
      if (!program || !vao || !model || !map || map.getZoom() < minZoom) return;
      gl.useProgram(program);
      const matrix = mul(args.defaultProjectionData.mainMatrix, model);
      gl.uniformMatrix4fv(uMatrix, false, Float32Array.from(matrix));
      gl.uniform3f(uLight, LIGHT[0], LIGHT[1], LIGHT[2]);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(vao);
      // Only the squares of the city that are on screen: at street zoom that is a few percent of the mesh.
      for (const c of chunks) {
        if (inView(matrix, c)) gl.drawElements(gl.TRIANGLES, c[1], gl.UNSIGNED_INT, c[0] * 4);
      }
      gl.bindVertexArray(null);
    },

    onRemove(_m, gl) {
      buffers.forEach(b => gl.deleteBuffer(b));
      buffers.length = 0;
      if (vao) gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program);
      vao = null;
      program = null;
    },
  };
};
