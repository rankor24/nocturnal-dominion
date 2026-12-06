/**
 * The per-man work of the mass free walk (lib/battle/swarm.ts, trial behind `motion=swarm`), on flat arrays only, so
 * any slice of the men can run on any thread (lib/battle/swarmWorker.ts) and give the same answer.
 *
 * Same answer on 1 thread or 16, watched or auto-resolved (Boris, 2026-12-06: "always identical"):
 *  - each man's next step reads only the positions of the previous step (two copies of every array, `cur` flips);
 *  - everything men add up together is a whole number: head-counts per grid cell (Atomics.add), the lowest man index
 *    per cell (Atomics.min), the shortest contact distance in 1/16 px (Atomics.min), block sums in 1/16 px held exactly
 *    in doubles, one partial sum per thread added in a fixed order.
 *
 * Grids, after the zombie game read on 2026-12-06 (Vault: "Zombies Aren't Real - how 500k dots are drawn and moved"):
 *  - fine grid, one cell about a man's spacing: men per cell per side (spacing is a push down that count), and the
 *    lowest-numbered man of each cell (who stands nearest, for arm's length);
 *  - coarse grid, 4 m: which block stands in which cell (gaps between blocks, lib/battle/swarm.ts menGap);
 *  - route-map cells: which side stands in which cell (the seeds of the route maps, lib/battle/nav.ts seededField).
 */

export const EMPTY = 0x7fffffff;
/** Block states as numbers. */
export const ST_ADV = 0, ST_HOLD = 1, ST_ENG = 2, ST_ROUT = 3;
/** Per-thread block sums: x, y (1/16 px), men, min x, min y, max x, max y. */
export const ACC = 7;
/** Bins per block outline axis. */
export const BINS = 256;

/** Longest single movement step, battle ms (lib/battle/flowCrowd.ts). */
const ACCEL_MS = 400;
const MAX_PACE = 2.2;
const CLOSE_IN = 2.5;
/** A man this many hold distances from his nearest foe counts as in the fight (dies first, sets the contact point). */
const FRONT = 1.5;
/** Far men (switch `far=4`): no foe within this many metres by the route map, they step every 4th tick. */
export const FAR_M = 250;

export interface SwarmState {
  n: number;
  /** Blocks. */
  B: number;
  /** Threads the per-thread sums are sized for. */
  W: number;
  cur: number;
  x: [Float32Array, Float32Array];
  y: [Float32Array, Float32Array];
  vx: [Float32Array, Float32Array];
  vy: [Float32Array, Float32Array];
  /** Where each man stood before his last move, the tick of that move and how many ticks it covers (drawing). */
  px: Float32Array;
  py: Float32Array;
  movedAt: Int32Array;
  span: Uint8Array;
  team: Uint8Array;
  blk: Uint16Array;
  alive: Uint8Array;
  /** 1 = follows his place in the block (flyers, old fixed-size blocks), done on the main thread. */
  slotted: Uint8Array;
  flying: Uint8Array;
  paceK: Float32Array;
  runK: Float32Array;
  far: Uint8Array;
  front: Uint8Array;
  fineAt: Int32Array;
  coarseAt: Int32Array;
  // Fine grid: side t's cells at t * fineN.
  fineCell: number;
  fineCols: number;
  fineRows: number;
  fineN: number;
  /** Men per cell (two bytes: men moved out of a building can pile 400 deep on one cell at the start). */
  cnt: Uint16Array;
  rep: Int32Array;
  // Coarse grid: block b's cells at b * coarseN.
  coarseCell: number;
  coarseCols: number;
  coarseRows: number;
  coarseN: number;
  occ: Uint8Array;
  // Route-map grid (lib/battle/nav.ts): side t's cells at t * navN.
  navCell: number;
  navCols: number;
  navRows: number;
  navN: number;
  kind: Uint8Array;
  navOcc: Uint8Array;
  /** 1 = side t has a route map (fDist/fDx/fDy hold it). */
  fieldOk: Uint8Array;
  /** Route map per side (toward the other side): distance in cells and direction, per route-map cell. */
  fDist: [Float32Array, Float32Array];
  fDx: [Float32Array, Float32Array];
  fDy: [Float32Array, Float32Array];
  // Per block (B), set by the main thread each tick.
  bSpeed: Float64Array;
  bGap: Float64Array;
  bHold: Float64Array;
  bFx: Float64Array;
  bFy: Float64Array;
  bState: Uint8Array;
  bShooter: Uint8Array;
  bMeasured: Uint8Array;
  /** Outline bins: from, to along (F) and across (S) the facing, px. */
  hMin: Float64Array;
  hMax: Float64Array;
  /** Per thread w: block sums at (w * B + b) * ACC; contact sums (x, y, n; 1/16 px) at ((w * B + a) * B + b) * 3. */
  acc: Float64Array;
  csum: Float64Array;
  /** Shortest contact a -> b in 1/16 px at a * B + b (EMPTY = none). */
  cmin: Int32Array;
  /** Outline counts per thread: ((w * B + b) * 2 + axis) * BINS + bin. */
  hist: Int32Array;
  /** 1 = far men step every 4th tick. */
  lod: number;
  mPerPx: number;
}

const hash = (n: number) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};

/** Pace by ground kind (lib/battle/ground.ts PACE): open, road, rubble. */
const PACE_OF = [1, 1.25, 0.6, 1, 1];

/** Phase 1 of the bookkeeping: empty every grid cell the men were entered in last time. */
export function kClear(S: SwarmState, a: number, b: number) {
  const { cnt, rep, occ, fineAt, coarseAt, team, blk, fineN, coarseN } = S;
  for (let i = a; i < b; i++) {
    const f = fineAt[i];
    if (f >= 0) { const k = team[i] * fineN + f; cnt[k] = 0; rep[k] = EMPTY; fineAt[i] = -1; }
    const c = coarseAt[i];
    if (c >= 0) { occ[blk[i] * coarseN + c] = 0; coarseAt[i] = -1; }
  }
}

/**
 * Phase 2: enter every living man where he stands now (grids), and count him into his block's outline bins
 * (thread `w`'s bins).
 */
export function kDeposit(S: SwarmState, a: number, b: number, w: number) {
  const X = S.x[S.cur], Y = S.y[S.cur];
  const { alive, team, blk, flying, cnt, rep, occ, navOcc, fineAt, coarseAt, fineCell, fineCols, fineRows, fineN, coarseCell, coarseCols, coarseRows, coarseN, navCell, navCols, navRows, navN, bMeasured, bFx, bFy, hMin, hMax, hist, B } = S;
  const hb = w * B * 2 * BINS;
  for (let i = a; i < b; i++) {
    if (!alive[i]) continue;
    const x = X[i], y = Y[i], t = team[i], k = blk[i];
    const ccx = Math.min(coarseCols - 1, Math.max(0, Math.floor(x / coarseCell)));
    const ccy = Math.min(coarseRows - 1, Math.max(0, Math.floor(y / coarseCell)));
    const cc = ccy * coarseCols + ccx;
    occ[k * coarseN + cc] = 1;
    coarseAt[i] = cc;
    if (flying[i]) continue;
    const fx = Math.min(fineCols - 1, Math.max(0, Math.floor(x / fineCell)));
    const fy = Math.min(fineRows - 1, Math.max(0, Math.floor(y / fineCell)));
    const fc = fy * fineCols + fx;
    const key = t * fineN + fc;
    Atomics.add(cnt, key, 1);
    amin(rep, key, i);
    fineAt[i] = fc;
    const nx = Math.min(navCols - 1, Math.max(0, Math.floor(x / navCell)));
    const ny = Math.min(navRows - 1, Math.max(0, Math.floor(y / navCell)));
    navOcc[t * navN + ny * navCols + nx] = 1;
    if (!bMeasured[k]) continue;
    const ux = bFx[k], uy = bFy[k];
    const along = x * ux + y * uy, side = -x * uy + y * ux;
    const f0 = hMin[k * 2], f1 = hMax[k * 2], s0 = hMin[k * 2 + 1], s1 = hMax[k * 2 + 1];
    const bf = Math.min(BINS - 1, Math.max(0, Math.floor(((along - f0) / Math.max(1e-6, f1 - f0)) * BINS)));
    const bs = Math.min(BINS - 1, Math.max(0, Math.floor(((side - s0) / Math.max(1e-6, s1 - s0)) * BINS)));
    hist[hb + (k * 2) * BINS + bf]++;
    hist[hb + (k * 2 + 1) * BINS + bs]++;
  }
}

/** Is route-map cell `c` closed (building or water)? */
const closed = (kind: Uint8Array, c: number) => kind[c] >= 3;

/**
 * Phase 3: every man on foot walks `ms` battle ms (lib/battle/flowCrowd.ts substep, the same rules on flat arrays):
 * reads the previous step only, writes the next copy, adds his block's sums into thread `w`'s share.
 */
export function kWalk(S: SwarmState, a: number, b: number, w: number, tick: number, ms: number) {
  const c = S.cur, o = 1 - c;
  const X = S.x[c], Y = S.y[c], VX = S.vx[c], VY = S.vy[c];
  const X2 = S.x[o], Y2 = S.y[o], VX2 = S.vx[o], VY2 = S.vy[o];
  const { alive, slotted, team, blk, paceK, runK, far, front, cnt, rep, cmin, csum, acc, B, fineCell, fineCols, fineRows, fineN,
    navCell, navCols, navRows, kind, bSpeed, bGap, bHold, bFx, bFy, bState, bShooter, lod, mPerPx } = S;
  const PX = S.px, PY = S.py, movedAt = S.movedAt, span = S.span;
  const farCells = FAR_M / mPerPx / navCell; // route-map cost of FAR_M metres of open ground
  for (let i = a; i < b; i++) {
    if (slotted[i]) continue;
    const px = X[i], py = Y[i];
    if (!alive[i]) { X2[i] = px; Y2[i] = py; VX2[i] = 0; VY2[i] = 0; continue; }
    const k = blk[i], t = team[i];
    let vx = VX[i], vy = VY[i];
    const isFar = lod && far[i];
    if (isFar && ((tick + i) & 3) !== 0) {
      X2[i] = px; Y2[i] = py; VX2[i] = vx; VY2[i] = vy; front[i] = 0;
      addAcc(acc, (w * B + k) * ACC, px, py);
      continue;
    }
    const dt = isFar ? ms * 4 : ms;
    const speed = bSpeed[k];
    const pace = speed * paceK[i];
    const most = speed * MAX_PACE;
    let wx = 0, wy = 0;

    // The route map at his feet (lib/battle/nav.ts flowAt, inline).
    const dist = S.fDist[t], fdx = S.fDx[t], fdy = S.fDy[t];
    let fd = Infinity, dirx = 0, diry = 0;
    const hasField = S.fieldOk[t] === 1;
    if (hasField) {
      const gx = px / navCell - 0.5, gy = py / navCell - 0.5;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const tx = gx - x0, ty = gy - y0;
      let sx = 0, sy = 0, sd = 0, sw = 0;
      for (let q = 0; q < 4; q++) {
        const cx = x0 + (q & 1), cy = y0 + (q >> 1);
        if (cx < 0 || cy < 0 || cx >= navCols || cy >= navRows) continue;
        const ci = cy * navCols + cx;
        const d = dist[ci];
        if (!(d < Infinity) || closed(kind, ci)) continue;
        const wgt = ((q & 1) ? tx : 1 - tx) * ((q >> 1) ? ty : 1 - ty) + 1e-6;
        sx += fdx[ci] * wgt; sy += fdy[ci] * wgt; sd += d * wgt; sw += wgt;
      }
      if (sw > 0) {
        fd = sd / sw;
        const l = Math.sqrt(sx * sx + sy * sy);
        if (l > 1e-9) { dirx = sx / l; diry = sy / l; }
      }
    }
    far[i] = lod && fd > farCells && fd < Infinity ? 1 : 0;

    const st = bState[k];
    const hold = bHold[k];
    const reach = hold * CLOSE_IN;
    // Nearest foe: only men the route map puts within reach look for him among the foe's soldiers.
    let near = -1, nd2 = Infinity;
    front[i] = 0;
    if (st !== ST_ROUT && (fd * navCell * 0.55 <= reach + fineCell || !hasField)) {
      const e = (1 - t) * fineN;
      const r = Math.max(1, Math.ceil(reach / fineCell));
      const cx = Math.min(fineCols - 1, Math.max(0, Math.floor(px / fineCell)));
      const cy = Math.min(fineRows - 1, Math.max(0, Math.floor(py / fineCell)));
      // Outward ring by ring; a man in ring k is at least (k - 1) cells away, so stop once the nearest found is nearer.
      for (let ring = 0; ring <= r; ring++) {
        if (near >= 0 && ring > 0 && nd2 <= ((ring - 1) * fineCell) ** 2) break;
        const y0 = cy - ring, y1 = cy + ring, x0 = cx - ring, x1 = cx + ring;
        for (let yy = Math.max(0, y0); yy <= Math.min(fineRows - 1, y1); yy++) {
          const row = e + yy * fineCols;
          const full = yy === y0 || yy === y1;
          for (let xx = Math.max(0, x0); xx <= Math.min(fineCols - 1, x1); xx++) {
            // Inside rows of a ring: only its two ends.
            if (!full && xx !== x0 && xx !== x1) { if (x1 < fineCols) xx = x1 - 1; else break; continue; }
            const j = rep[row + xx];
            if (j === EMPTY || !alive[j]) continue;
            const ddx = X[j] - px, ddy = Y[j] - py;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 < nd2) { nd2 = d2; near = j; }
          }
        }
      }
      if (near >= 0 && nd2 < reach * reach) {
        const kb = blk[near];
        const d16 = Math.round(Math.sqrt(nd2) * 16);
        amin(cmin, k * B + kb, d16);
        if (nd2 < hold * hold * FRONT * FRONT) {
          front[i] = 1;
          const co = ((w * B + k) * B + kb) * 3;
          csum[co] += Math.round(((px + X[near]) / 2) * 16);
          csum[co + 1] += Math.round(((py + Y[near]) / 2) * 16);
          csum[co + 2] += 1;
        }
      }
    }

    if (st === ST_ROUT) {
      if (fd < Infinity && (dirx || diry)) { wx = -dirx; wy = -diry; } else { wx = -bFx[k]; wy = -bFy[k]; }
      const run = speed * 1.3 * runK[i];
      wx *= run; wy *= run;
    } else if (bShooter[k] && st === ST_HOLD) {
      // stand: in range
    } else if (near >= 0 && nd2 < reach * reach) {
      if (nd2 > hold * hold) {
        const d = Math.sqrt(nd2);
        wx = ((X[near] - px) / d) * pace; wy = ((Y[near] - py) / d) * pace;
      }
    } else if (fd < Infinity && (dirx || diry)) {
      const nc = Math.min(navCols - 1, Math.max(0, Math.floor(px / navCell))) + Math.min(navRows - 1, Math.max(0, Math.floor(py / navCell))) * navCols;
      const v = pace * PACE_OF[kind[nc]];
      wx = dirx * v; wy = diry * v;
    }

    // Keep a man's distance from his own side: a push down the slope of his side's head-count per cell (a crowd with
    // one man per cell is flat: no push), and a man sharing his cell steps away from the cell's first man.
    {
      const base = t * fineN;
      const gx = px / fineCell - 0.5, gy = py / fineCell - 0.5;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const tx = gx - x0, ty = gy - y0;
      const x1 = x0 + 1, y1 = y0 + 1;
      const okx0 = x0 >= 0 && x0 < fineCols, okx1 = x1 >= 0 && x1 < fineCols, oky0 = y0 >= 0 && y0 < fineRows, oky1 = y1 >= 0 && y1 < fineRows;
      const c00 = okx0 && oky0 ? cnt[base + y0 * fineCols + x0] : 0;
      const c10 = okx1 && oky0 ? cnt[base + y0 * fineCols + x1] : 0;
      const c01 = okx0 && oky1 ? cnt[base + y1 * fineCols + x0] : 0;
      const c11 = okx1 && oky1 ? cnt[base + y1 * fineCols + x1] : 0;
      let sx = -((c10 - c00) * (1 - ty) + (c11 - c01) * ty);
      let sy = -((c01 - c00) * (1 - tx) + (c11 - c10) * tx);
      const own = base + Math.min(fineCols - 1, Math.max(0, Math.floor(px / fineCell))) + Math.min(fineRows - 1, Math.max(0, Math.floor(py / fineCell))) * fineCols;
      if (cnt[own] >= 2) {
        const j = rep[own];
        if (j !== i && j !== EMPTY) {
          const ddx = px - X[j], ddy = py - Y[j];
          const d = Math.sqrt(ddx * ddx + ddy * ddy);
          if (d > 1e-6) { sx += (ddx / d) * 1.6; sy += (ddy / d) * 1.6; }
          else { const a2 = hash(i * 31 + j) * Math.PI * 2; sx += Math.cos(a2) * 1.6; sy += Math.sin(a2) * 1.6; }
        }
      }
      wx += sx * pace * 1.2;
      wy += sy * pace * 1.2;
    }
    const wl = Math.sqrt(wx * wx + wy * wy);
    if (wl > most) { wx *= most / wl; wy *= most / wl; }

    // Turn and speed up like a man.
    let ax = wx - vx, ay = wy - vy;
    const al = Math.sqrt(ax * ax + ay * ay), amax = (most / ACCEL_MS) * dt;
    if (al > amax) { ax *= amax / al; ay *= amax / al; }
    vx += ax; vy += ay;
    const vl = Math.sqrt(vx * vx + vy * vy);
    if (vl > most) { vx *= most / vl; vy *= most / vl; }

    // Walk, sliding along walls; a far man's 4 ticks are walked as 4 steps against the walls.
    let qx = px, qy = py;
    const parts = isFar ? 4 : 1, pms = dt / parts;
    for (let s = 0; s < parts; s++) {
      const nx = qx + vx * pms, ny = qy + vy * pms;
      if (!blockedAt(kind, navCell, navCols, navRows, nx, ny)) { qx = nx; qy = ny; }
      else if (!blockedAt(kind, navCell, navCols, navRows, nx, qy)) { qx = nx; vy *= 0.3; }
      else if (!blockedAt(kind, navCell, navCols, navRows, qx, ny)) { qy = ny; vx *= 0.3; }
      else { vx *= 0.3; vy *= 0.3; break; }
    }
    X2[i] = qx; Y2[i] = qy; VX2[i] = vx; VY2[i] = vy;
    PX[i] = px; PY[i] = py; movedAt[i] = tick; span[i] = parts;
    addAcc(acc, (w * B + k) * ACC, Math.fround(qx), Math.fround(qy));
    void bGap;
  }
}

/** Lowest of the value there and `v`, whichever thread gets there first (JS has no Atomics.min). */
const amin = (a: Int32Array, k: number, v: number) => {
  for (;;) {
    const cur = Atomics.load(a, k);
    if (v >= cur || Atomics.compareExchange(a, k, cur, v) === cur) return;
  }
};

const blockedAt = (kind: Uint8Array, cell: number, cols: number, rows: number, x: number, y: number) => {
  const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
  if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) return false;
  return kind[cy * cols + cx] >= 3;
};

export const addAcc = (acc: Float64Array, o: number, x: number, y: number) => {
  acc[o] += Math.round(x * 16);
  acc[o + 1] += Math.round(y * 16);
  acc[o + 2] += 1;
  if (x < acc[o + 3]) acc[o + 3] = x;
  if (y < acc[o + 4]) acc[o + 4] = y;
  if (x > acc[o + 5]) acc[o + 5] = x;
  if (y > acc[o + 6]) acc[o + 6] = y;
};
