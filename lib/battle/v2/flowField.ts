/**
 * Goal-Group Flow Fields (Emerson Flow-Field style with congestion feedback & smooth vectors).
 *
 * Instead of running Dijkstra per target regiment (O(R * cells)), we compute a tiny handful of
 * shared goal fields (e.g. "toward enemy", "rout away from enemy") with congestion weighting so
 * squads naturally spill into parallel Riga streets when the main street jams up.
 */

import { cellRouteCost, isSolid, UrbanGrid } from './grid';

class MinHeap {
  private keys = new Float32Array(4096);
  private vals = new Int32Array(4096);
  size = 0;

  clear(): void {
    this.size = 0;
  }

  push(key: number, val: number): void {
    if (this.size === this.keys.length) {
      const k2 = new Float32Array(this.size * 2);
      const v2 = new Int32Array(this.size * 2);
      k2.set(this.keys);
      v2.set(this.vals);
      this.keys = k2;
      this.vals = v2;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= key) break;
      this.keys[i] = this.keys[p];
      this.vals[i] = this.vals[p];
      i = p;
    }
    this.keys[i] = key;
    this.vals[i] = val;
  }

  lastKey = 0;
  pop(): number {
    const top = this.vals[0];
    this.lastKey = this.keys[0];
    const k = this.keys[--this.size];
    const v = this.vals[this.size];
    let i = 0;
    for (;;) {
      let c = (i << 1) + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.keys[c + 1] < this.keys[c]) c++;
      if (this.keys[c] >= k) break;
      this.keys[i] = this.keys[c];
      this.vals[i] = this.vals[c];
      i = c;
    }
    this.keys[i] = k;
    this.vals[i] = v;
    return top;
  }
}

export interface FlowField {
  cols: number;
  rows: number;
  cellM: number;
  dist: Float32Array;
  fx: Float32Array;
  fy: Float32Array;
  gridVersion: number;
  builtTick: number;
}

const DIRS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

const sharedHeap = new MinHeap();

export function createFlowField(g: UrbanGrid): FlowField {
  const n = g.cols * g.rows;
  return {
    cols: g.cols,
    rows: g.rows,
    cellM: g.cellM,
    dist: new Float32Array(n),
    fx: new Float32Array(n),
    fy: new Float32Array(n),
    gridVersion: -1,
    builtTick: -9999,
  };
}

/**
 * Rebuild a goal-group flow field from a list of goal points (in world metres).
 * Optional `congestion` array (same cell size) adds gentle cost to jammed streets so
 * trailing squads organically flank down side alleys (Pentheny congestion maps).
 */
export function buildFlowField(
  ff: FlowField,
  g: UrbanGrid,
  goals: { x: number; y: number; weight?: number }[],
  tick: number,
  congestion?: Float32Array | null,
): void {
  const { cols, rows, cellM, kind, sdf } = g;
  const dist = ff.dist;
  dist.fill(1e9);
  sharedHeap.clear();

  for (const pt of goals) {
    const gc = Math.max(0, Math.min(cols - 1, Math.floor(pt.x / cellM)));
    const gr = Math.max(0, Math.min(rows - 1, Math.floor(pt.y / cellM)));
    const seedCost = pt.weight ?? 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const c = gc + dc;
        const r = gr + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const idx = r * cols + c;
        if (isSolid(kind[idx])) continue;
        if (seedCost < dist[idx]) {
          dist[idx] = seedCost;
          sharedHeap.push(seedCost, idx);
        }
      }
    }
  }

  // Dijkstra integration pass with wall cushion + congestion feedback.
  while (sharedHeap.size > 0) {
    const idx = sharedHeap.pop();
    const d0 = sharedHeap.lastKey;
    if (d0 > dist[idx]) continue;
    const c = idx % cols;
    const r = (idx / cols) | 0;

    for (let k = 0; k < 8; k++) {
      const [dc, dr, stepLen] = DIRS[k];
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      const nk = kind[nIdx];
      if (isSolid(nk)) continue;
      // Prevent cutting corners diagonally through a building edge.
      if (dc !== 0 && dr !== 0 && (isSolid(kind[r * cols + nc]) || isSolid(kind[nr * cols + c]))) continue;

      const clearanceCells = Math.max(0, sdf[nIdx] / cellM);
      const wallCushion = 0.55 / (1 + clearanceCells);
      const jam = congestion ? Math.min(2.2, congestion[nIdx] * 0.45) : 0;
      const nd = d0 + stepLen * (cellRouteCost(nk) + wallCushion + jam);
      if (nd < dist[nIdx]) {
        dist[nIdx] = nd;
        sharedHeap.push(nd, nIdx);
      }
    }
  }

  // Compute smooth steepest-descent unit flow vectors per cell.
  const fx = ff.fx;
  const fy = ff.fy;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (isSolid(kind[i]) || dist[i] >= 1e8) {
        // Inside walls: push out along SDF gradient so nobody gets stuck.
        fx[i] = g.gradX[i];
        fy[i] = g.gradY[i];
        continue;
      }
      const dC = dist[i];
      const dL = c > 0 && dist[i - 1] < 1e8 ? dist[i - 1] : dC;
      const dR = c < cols - 1 && dist[i + 1] < 1e8 ? dist[i + 1] : dC;
      const dU = r > 0 && dist[i - cols] < 1e8 ? dist[i - cols] : dC;
      const dD = r < rows - 1 && dist[i + cols] < 1e8 ? dist[i + cols] : dC;
      let vx = dL - dR;
      let vy = dU - dD;
      const len = Math.hypot(vx, vy);
      if (len > 1e-5) {
        vx /= len;
        vy /= len;
      } else {
        // Fallback: pick best of 8 neighbours.
        let best = dC;
        for (let k = 0; k < 8; k++) {
          const [dc, dr] = DIRS[k];
          const nc = c + dc;
          const nr = r + dr;
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
          const nd = dist[nr * cols + nc];
          if (nd < best) { best = nd; vx = dc; vy = dr; }
        }
        const bl = Math.hypot(vx, vy) || 1;
        vx /= bl;
        vy /= bl;
      }
      fx[i] = vx;
      fy[i] = vy;
    }
  }

  ff.gridVersion = g.version;
  ff.builtTick = tick;
}

/** Smooth bilinear flow lookup at world metres (x, y). */
export function sampleFlow(ff: FlowField, x: number, y: number, out: { x: number; y: number }): void {
  const ux = x / ff.cellM - 0.5;
  const uy = y / ff.cellM - 0.5;
  const c0 = Math.max(0, Math.min(ff.cols - 1, Math.floor(ux)));
  const r0 = Math.max(0, Math.min(ff.rows - 1, Math.floor(uy)));
  const c1 = Math.min(ff.cols - 1, c0 + 1);
  const r1 = Math.min(ff.rows - 1, r0 + 1);
  const tx = Math.max(0, Math.min(1, ux - c0));
  const ty = Math.max(0, Math.min(1, uy - r0));
  const i00 = r0 * ff.cols + c0;
  const i10 = r0 * ff.cols + c1;
  const i01 = r1 * ff.cols + c0;
  const i11 = r1 * ff.cols + c1;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const vx = ff.fx[i00] * w00 + ff.fx[i10] * w10 + ff.fx[i01] * w01 + ff.fx[i11] * w11;
  const vy = ff.fy[i00] * w00 + ff.fy[i10] * w10 + ff.fy[i01] * w01 + ff.fy[i11] * w11;
  const len = Math.hypot(vx, vy);
  if (len > 1e-5) {
    out.x = vx / len;
    out.y = vy / len;
  } else {
    out.x = 0;
    out.y = 0;
  }
}
