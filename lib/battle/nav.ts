import { GroundData, isBlocked, PACE, ROUTE_COST } from './ground';

/**
 * Finding the way across real ground (lib/battle/ground.ts) for regiments that cannot march straight at their foe.
 *
 * Per target regiment a cost field is spread out from the ground it stands on (Dijkstra over the cells: roads are
 * cheap, rubble dear, buildings and water closed, cells hugging a wall a little dearer so routes keep to the middle
 * of a street). A regiment then heads for a point a few cells down its route. Fields are cached and redone when the
 * target has moved or every couple of seconds. Everything is deterministic, so auto-resolve and the watched battle
 * take the same roads.
 */

const NEIGHBOURS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];
const DIR_X = new Int8Array(NEIGHBOURS.map(n => n[0]));
const DIR_Y = new Int8Array(NEIGHBOURS.map(n => n[1]));
const DIR_INV_LEN2 = new Float64Array(NEIGHBOURS.map(n => 1 / (n[2] * n[2])));
const REFRESH_TICKS = 20;
const LOOKAHEAD = 6;

export interface GoalRect { l: number; r: number; t: number; b: number }

interface Field { dist: Float32Array; gx: number; gy: number; tick: number }

/** A field grown from many seed cells: cost per cell and the unit walking direction per cell (0, 0 at a seed or cut off). */
export interface SeededField { dist: Float32Array; dx: Float32Array; dy: Float32Array }

/** A min-heap of cell indices keyed by cost. */
class Heap {
  private keys = new Float64Array(1024);
  private vals = new Int32Array(1024);
  size = 0;
  clear() { this.size = 0; }
  push(k: number, v: number) {
    if (this.size === this.keys.length) {
      const k2 = new Float64Array(this.size * 2); k2.set(this.keys); this.keys = k2;
      const v2 = new Int32Array(this.size * 2); v2.set(this.vals); this.vals = v2;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= k) break;
      this.keys[i] = this.keys[p]; this.vals[i] = this.vals[p]; i = p;
    }
    this.keys[i] = k; this.vals[i] = v;
  }
  /** Pops the smallest; its key is left in `lastKey`. */
  lastKey = 0;
  pop(): number {
    const top = this.vals[0];
    this.lastKey = this.keys[0];
    const k = this.keys[--this.size];
    const v = this.vals[this.size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.keys[c + 1] < this.keys[c]) c++;
      if (this.keys[c] >= k) break;
      this.keys[i] = this.keys[c]; this.vals[i] = this.vals[c]; i = c;
    }
    this.keys[i] = k; this.vals[i] = v;
    return top;
  }
}

export class Nav {
  readonly g: GroundData;
  /** Simulation tick, set by the battle: decides when a cached route is stale. */
  tick = 0;
  /** Bumps whenever ground obstacles/rubble change via refresh(). */
  version = 0;
  /** Cells to the nearest closed cell (capped), for keeping to the middle of streets. */
  private clearance: Float32Array;
  /** For a closed cell: the nearest open cell (where a soldier who wandered in is pushed back to). Open cells: itself. */
  private nearestOpen: Int32Array;
  private bfsQ = new Int32Array(0);
  private fields = new Map<number, Field>();
  private heap = new Heap();

  constructor(g: GroundData) {
    this.g = g;
    this.clearance = new Float32Array(g.cols * g.rows);
    this.nearestOpen = new Int32Array(g.cols * g.rows);
    this.refresh();
  }

  /** Redo the derived maps after the ground changed (a building fell to rubble). */
  refresh() {
    const { cols, rows, kind } = this.g;
    const n = cols * rows;
    // Two-pass chamfer distance to the nearest closed cell.
    const d = this.clearance;
    for (let i = 0; i < n; i++) d[i] = isBlocked(kind[i]) ? 0 : 1e6;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (x > 0) d[i] = Math.min(d[i], d[i - 1] + 1);
      if (y > 0) d[i] = Math.min(d[i], d[i - cols] + 1);
      if (x > 0 && y > 0) d[i] = Math.min(d[i], d[i - cols - 1] + Math.SQRT2);
      if (x < cols - 1 && y > 0) d[i] = Math.min(d[i], d[i - cols + 1] + Math.SQRT2);
    }
    for (let y = rows - 1; y >= 0; y--) for (let x = cols - 1; x >= 0; x--) {
      const i = y * cols + x;
      if (x < cols - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
      if (y < rows - 1) d[i] = Math.min(d[i], d[i + cols] + 1);
      if (x < cols - 1 && y < rows - 1) d[i] = Math.min(d[i], d[i + cols + 1] + Math.SQRT2);
      if (x > 0 && y < rows - 1) d[i] = Math.min(d[i], d[i + cols - 1] + Math.SQRT2);
    }
    // Nearest open cell for every closed one: breadth-first out of the open ground.
    if (this.bfsQ.length !== n) this.bfsQ = new Int32Array(n);
    const q = this.bfsQ;
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) {
      if (isBlocked(kind[i])) this.nearestOpen[i] = -1;
      else {
        this.nearestOpen[i] = i;
        if (d[i] < 1.5) q[tail++] = i;
      }
    }
    while (head < tail) {
      const i = q[head++];
      const x = i % cols, y = (i / cols) | 0;
      for (let e = 0; e < 8; e++) {
        const nx = x + DIR_X[e], ny = y + DIR_Y[e];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const j = ny * cols + nx;
        if (this.nearestOpen[j] !== -1) continue;
        this.nearestOpen[j] = this.nearestOpen[i];
        q[tail++] = j;
      }
    }
    this.fields.clear();
    this.dialCost = null;
    this.version++;
  }

  private cellIndex(x: number, y: number): number {
    const cx = Math.floor(x / this.g.cell), cy = Math.floor(y / this.g.cell);
    if (cx < 0 || cy < 0 || cx >= this.g.cols || cy >= this.g.rows) return -1;
    return cy * this.g.cols + cx;
  }

  /** Closed ground (building or water) at field px (x, y). Off the grid is open. */
  blocked(x: number, y: number): boolean {
    const c = this.cellIndex(x, y);
    return c >= 0 && isBlocked(this.g.kind[c]);
  }

  /** Marching pace here (road faster, rubble slower). */
  pace(x: number, y: number): number {
    const c = this.cellIndex(x, y);
    return c < 0 ? 1 : PACE[this.g.kind[c]] ?? 1;
  }

  /** Centre of the nearest open cell to (x, y), written into `out`; false when (x, y) is already open. */
  pushOut(x: number, y: number, out: { x: number; y: number }): boolean {
    const c = this.cellIndex(x, y);
    if (c < 0 || !isBlocked(this.g.kind[c])) return false;
    const o = this.nearestOpen[c];
    if (o < 0) return false;
    out.x = ((o % this.g.cols) + 0.5) * this.g.cell;
    out.y = (((o / this.g.cols) | 0) + 0.5) * this.g.cell;
    return true;
  }

  /** Is the straight band of half-width `hw` px from (x0, y0) to (x1, y1) free of closed ground? */
  clear(x0: number, y0: number, x1: number, y1: number, hw: number): boolean {
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 1e-6) return !this.blocked(x0, y0);
    const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
    const step = this.g.cell * 0.5;
    const n = Math.ceil(len / step);
    for (const off of [-hw, 0, hw]) {
      const ox = -uy * off, oy = ux * off;
      for (let s = 0; s <= n; s++) {
        const t = Math.min(len, s * step);
        if (this.blocked(x0 + ux * t + ox, y0 + uy * t + oy)) return false;
      }
    }
    return true;
  }

  /** Free ground either side of (x, y) along (ux, uy), in px, looking at most `max` px each way. */
  span(x: number, y: number, ux: number, uy: number, max: number): { neg: number; pos: number } {
    const step = this.g.cell * 0.5;
    const look = (sign: number) => {
      for (let t = 0; t <= max; t += step) if (this.blocked(x + ux * t * sign, y + uy * t * sign)) return t;
      return max;
    };
    return { neg: look(-1), pos: look(1) };
  }

  /**
   * Free walk (trial, `motion=flow`): one cost field grown from many seed cells at once (every enemy soldier's cell, as
   * the pursuit field of a zombie game grows from every civilian), plus a smooth walking direction per cell, so every
   * soldier can read his own way where he stands instead of following one point of his block.
   * `into` is reused when given (same size), so a field rebuilt every second allocates nothing.
   */
  seededField(seeds: ArrayLike<number>, count: number, into?: SeededField, congestion?: Uint8Array | null): SeededField {
    const { cols, rows, kind } = this.g;
    const n = cols * rows;
    const f = into && into.dist.length === n ? into : { dist: new Float32Array(n), dx: new Float32Array(n), dy: new Float32Array(n) };
    const dist = f.dist;
    this.dial(seeds, count, dist, congestion ?? null);
    // Walking direction: down the slope of the field, averaged over the 8 neighbours so it turns smoothly. A step is
    // allowed where `dial` allowed it (open, on the grid, no corner cut), and the pull toward a neighbour is
    // weighted by how much lower it lies.
    const cost = this.dialCost!, step = this.dialStep;
    const ndx = DIR_X, ndy = DIR_Y, inv = DIR_INV_LEN2;
    const fdx = f.dx, fdy = f.dy;
    for (let i = 0; i < n; i++) {
      const di = dist[i];
      if (di === 0 || di === Infinity) { fdx[i] = 0; fdy[i] = 0; continue; }
      let gx = 0, gy = 0;
      const base = i * 8;
      for (let e = 0; e < 8; e++) {
        if (cost[base + e] === 0) continue;
        const dj = dist[i + step[e]];
        if (!(dj < di)) continue;
        const w = (di - dj) * inv[e];
        gx += ndx[e] * w; gy += ndy[e] * w;
      }
      const l = Math.sqrt(gx * gx + gy * gy);
      if (l > 1e-9) { fdx[i] = gx / l; fdy[i] = gy / l; }
      else { fdx[i] = 0; fdy[i] = 0; }
    }
    void kind; void rows;
    return f;
  }

  /**
   * The walking direction of `f` at field px (x, y), blended between the four nearest cell centres (closed cells and
   * cells without a way left out), written into `out`. Returns the field's cost there (Infinity: no way from here).
   */
  flowAt(f: SeededField, x: number, y: number, out: { x: number; y: number }): number {
    const { cols, rows, cell } = this.g;
    const fx = x / cell - 0.5, fy = y / cell - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    let sx = 0, sy = 0, sd = 0, sw = 0;
    for (let k = 0; k < 4; k++) {
      const cx = x0 + (k & 1), cy = y0 + (k >> 1);
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      const i = cy * cols + cx;
      const d = f.dist[i];
      if (!Number.isFinite(d) || isBlocked(this.g.kind[i])) continue;
      const w = ((k & 1) ? tx : 1 - tx) * ((k >> 1) ? ty : 1 - ty) + 1e-6;
      sx += f.dx[i] * w; sy += f.dy[i] * w; sd += d * w; sw += w;
    }
    if (sw === 0) { out.x = 0; out.y = 0; return Infinity; }
    const l = Math.hypot(sx, sy);
    out.x = l > 1e-9 ? sx / l : 0;
    out.y = l > 1e-9 ? sy / l : 0;
    return sd / sw;
  }

  /** Cell index of the nearest open cell to field px (x, y) (itself when open), or -1. */
  openCellNear(x: number, y: number): number {
    const c = this.cellIndex(Math.min(Math.max(x, 0), this.g.cols * this.g.cell - 1), Math.min(Math.max(y, 0), this.g.rows * this.g.cell - 1));
    return c < 0 ? -1 : this.nearestOpen[c];
  }

  /**
   * Cheapest way from the nearest seed to every open cell, as Dijkstra with a bucket queue (Dial's algorithm): step costs
   * are rounded to eighths of a cell, so every cell is handled in constant time instead of through a heap (137 ms -> a few
   * ms for this field, measured on the Esplanade ground). Same costs as `spread`: roads cheap, rubble dear, walls avoided.
   * `dist` gets the cost in cells (Infinity: no way).
   */
  private dial(seeds: ArrayLike<number>, count: number, dist: Float32Array, congestion: Uint8Array | null = null) {
    const { cols, rows, kind } = this.g;
    const n = cols * rows;
    if (!this.dialCost || this.dialCost.length !== n * 8) {
      // Integer step cost (eighths) out of every cell in each of the 8 directions; 0 = no step (closed, off the grid, corner).
      this.dialCost = new Uint8Array(n * 8);
      for (let i = 0; i < n; i++) {
        const x = i % cols, y = (i / cols) | 0;
        for (let d = 0; d < 8; d++) {
          const [dx, dy, len] = NEIGHBOURS[d];
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const j = ny * cols + nx;
          if (isBlocked(kind[j])) continue;
          if (dx !== 0 && dy !== 0 && (isBlocked(kind[y * cols + nx]) || isBlocked(kind[ny * cols + x]))) continue;
          const wall = 0.6 / (1 + this.clearance[j]);
          this.dialCost[i * 8 + d] = Math.max(1, Math.round(len * ((ROUTE_COST[kind[j]] ?? 1) + wall) * 8));
        }
      }
      this.dialStep = Int32Array.from(NEIGHBOURS, ([dx, dy]) => dy * cols + dx);
      if (this.dialDist.length !== n) {
        this.dialDist = new Int32Array(n);
        this.dialPrev = new Int32Array(n);
        this.dialNext = new Int32Array(n);
        this.dialInQ = new Uint8Array(n);
      }
    }
    const cost = this.dialCost, step = this.dialStep, idist = this.dialDist;
    const head = this.dialHead, prev = this.dialPrev, next = this.dialNext, inQ = this.dialInQ;
    idist.fill(0x7fffffff);
    head.fill(-1);
    inQ.fill(0);
    let pending = 0;
    for (let s = 0; s < count; s++) {
      let c = seeds[s];
      if (c < 0 || c >= n) continue;
      if (isBlocked(kind[c])) { c = this.nearestOpen[c]; if (c < 0) continue; }
      if (idist[c] === 0) continue;
      idist[c] = 0;
      inQ[c] = 1;
      const h = head[0];
      prev[c] = -1;
      next[c] = h;
      if (h !== -1) prev[h] = c;
      head[0] = c;
      pending++;
    }
    for (let d = 0; pending > 0; d++) {
      const b = d & 63;
      let i = head[b];
      head[b] = -1;
      while (i !== -1) {
        const nxt = next[i];
        inQ[i] = 0;
        pending--;
        const base = i * 8;
        for (let e = 0; e < 8; e++) {
          const w = cost[base + e];
          if (w === 0) continue;
          const j = i + step[e];
          const extra = congestion ? (congestion[j] > 20 ? 20 : congestion[j]) : 0;
          const nd = d + w + extra;
          if (nd < idist[j]) {
            if (inQ[j]) {
              const ob = idist[j] & 63;
              const p = prev[j];
              const nx = next[j];
              if (p !== -1) next[p] = nx;
              else head[ob] = nx;
              if (nx !== -1) prev[nx] = p;
            } else {
              inQ[j] = 1;
              pending++;
            }
            idist[j] = nd;
            const nb = nd & 63;
            const h = head[nb];
            prev[j] = -1;
            next[j] = h;
            if (h !== -1) prev[h] = j;
            head[nb] = j;
          }
        }
        i = nxt;
      }
    }
    for (let i = 0; i < n; i++) dist[i] = idist[i] === 0x7fffffff ? Infinity : idist[i] / 8;
  }
  private dialCost: Uint8Array | null = null;
  private dialStep = new Int32Array(0);
  private dialDist = new Int32Array(0);
  private dialHead = new Int32Array(64);
  private dialPrev = new Int32Array(0);
  private dialNext = new Int32Array(0);
  private dialInQ = new Uint8Array(0);

  /** The cost field toward a target's ground, cached per target. */
  private fieldFor(key: number, goal: GoalRect): Field | null {
    const { cols, rows, cell, kind } = this.g;
    const gx = (goal.l + goal.r) / 2 / cell, gy = (goal.t + goal.b) / 2 / cell;
    const old = this.fields.get(key);
    if (old && this.tick - old.tick < REFRESH_TICKS && Math.hypot(old.gx - gx, old.gy - gy) < 2) return old;
    const n = cols * rows;
    const dist = old?.dist ?? new Float32Array(n);
    dist.fill(Infinity);
    const heap = this.heap;
    heap.clear();
    const x0 = Math.max(0, Math.floor(goal.l / cell) - 1), x1 = Math.min(cols - 1, Math.floor(goal.r / cell) + 1);
    const y0 = Math.max(0, Math.floor(goal.t / cell) - 1), y1 = Math.min(rows - 1, Math.floor(goal.b / cell) + 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * cols + x;
      if (isBlocked(kind[i])) continue;
      dist[i] = 0;
      heap.push(0, i);
    }
    if (heap.size === 0) {
      // The target stands on closed ground (or off the grid): aim at the nearest open cell to its middle.
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(gx))), cy = Math.min(rows - 1, Math.max(0, Math.floor(gy)));
      const o = this.nearestOpen[cy * cols + cx];
      if (o < 0) return null;
      dist[o] = 0;
      heap.push(0, o);
    }
    while (heap.size > 0) {
      const i = heap.pop();
      const di = heap.lastKey;
      if (di > dist[i]) continue;
      const x = i % cols, y = (i / cols) | 0;
      for (const [dx, dy, len] of NEIGHBOURS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const j = ny * cols + nx;
        const k = kind[j];
        if (isBlocked(k)) continue;
        // No cutting a corner between two closed cells.
        if (dx !== 0 && dy !== 0 && (isBlocked(kind[y * cols + nx]) || isBlocked(kind[ny * cols + x]))) continue;
        const wall = 0.6 / (1 + this.clearance[j]);
        const nd = di + len * ((ROUTE_COST[k] ?? 1) + wall);
        if (nd < dist[j]) { dist[j] = nd; heap.push(nd, j); }
      }
    }
    const f: Field = { dist, gx, gy, tick: this.tick };
    this.fields.set(key, f);
    return f;
  }

  /**
   * Where a regiment at (x, y) should head to reach the target standing on `goal` (both field px): a point a few
   * cells down the cheapest route, or null when there is no way through (it then goes straight, as on open ground).
   */
  waypoint(key: number, x: number, y: number, goal: GoalRect, out: { x: number; y: number }): boolean {
    const f = this.fieldFor(key, goal);
    if (!f) return false;
    const { cols, rows, cell } = this.g;
    let c = this.cellIndex(Math.min(Math.max(x, 0), cols * cell - 1), Math.min(Math.max(y, 0), rows * cell - 1));
    if (c < 0) return false;
    if (!Number.isFinite(f.dist[c])) {
      const o = this.nearestOpen[c];
      if (o < 0 || !Number.isFinite(f.dist[o])) return false;
      c = o;
    }
    for (let s = 0; s < LOOKAHEAD; s++) {
      const cx = c % cols, cy = (c / cols) | 0;
      let best = c, bestD = f.dist[c];
      for (const [dx, dy] of NEIGHBOURS) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const j = ny * cols + nx;
        if (f.dist[j] < bestD) { bestD = f.dist[j]; best = j; }
      }
      if (best === c) break;
      c = best;
    }
    out.x = ((c % cols) + 0.5) * cell;
    out.y = (((c / cols) | 0) + 0.5) * cell;
    return true;
  }
}
