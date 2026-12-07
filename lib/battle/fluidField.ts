import type { Nav } from './nav';

/**
 * Continuum 2D fluid pressure, hydrostatic depth backing, clash-line normal/advantage,
 * and dynamic routing congestion on flat TypedArrays (zero per-tick allocations).
 *
 * Designed for `FlowCrowd` today and flat-array `SwarmCrowd` / 500k-scale later:
 *  - Separable 2-pass wall-respecting 3x3 smoothing (Neumann zero-flux boundary at
 *    building/water cells `kind[c] >= 3`), so rear ranks transmit hydrostatic push to
 *    the front line without leaking pressure or melee contact through walls.
 *  - Normalized density `rho_t` drives `-grad(P)` lateral spreading so streams fill
 *    streets wall-to-wall and park footpaths do not collapse armies into 1D needles.
 *  - Strength-weighted pressure `pres_t` computes local push-pull advantage `adv` in
 *    `[-1, +1]`, breakthrough zones (`adv > 0.52`), and the clash-line unit normal `(nx, ny)`.
 */

export interface ClashSample {
  clash: number;
  adv: number;
  nx: number;
  ny: number;
  enemyNear: number;
}

export class FluidField {
  cols = 1;
  rows = 1;
  cell = 4;
  n = 1;
  private cellCap = 1;
  private meanWeight = 1;

  cnt0 = new Uint16Array(1);
  cnt1 = new Uint16Array(1);
  area0 = new Float32Array(1);
  area1 = new Float32Array(1);
  str0 = new Float32Array(1);
  str1 = new Float32Array(1);

  rho0 = new Float32Array(1);
  rho1 = new Float32Array(1);
  pres0 = new Float32Array(1);
  pres1 = new Float32Array(1);
  gradX0 = new Float32Array(1);
  gradY0 = new Float32Array(1);
  gradX1 = new Float32Array(1);
  gradY1 = new Float32Array(1);

  private tmpA = new Float32Array(1);
  private tmpB = new Float32Array(1);
  private tmpC = new Float32Array(1);
  private tmpD = new Float32Array(1);
  private sumCnt0 = new Int32Array(1);
  private sumCnt1 = new Int32Array(1);
  private sumArea0 = new Int32Array(1);
  private sumArea1 = new Int32Array(1);
  private sumStr0 = new Int32Array(1);
  private sumStr1 = new Int32Array(1);

  clash = new Float32Array(1);
  adv0 = new Float32Array(1);
  nx = new Float32Array(1);
  ny = new Float32Array(1);

  enemyNear0 = new Uint8Array(1);
  enemyNear1 = new Uint8Array(1);
  congestion0 = new Uint8Array(1);
  congestion1 = new Uint8Array(1);

  private lastClashCells = 0;
  private lastMeanAdvAbs = 0;
  private lastBreakthroughCells = 0;
  private kindRef: Uint8Array | null = null;
  private ownKind: Uint8Array | null = null;
  private navStep = 1;
  private minX = 0;
  private maxX = 0;
  private minY = 0;
  private maxY = 0;

  configure(width: number, height: number, nav: Nav | null, refGapPx: number) {
    if (nav) {
      const total = nav.g.cols * nav.g.rows;
      this.navStep = total > 45000 ? 2 : 1;
      if (this.navStep === 1) {
        this.cols = nav.g.cols;
        this.rows = nav.g.rows;
        this.cell = nav.g.cell;
        this.ownKind = null;
      } else {
        this.cols = Math.ceil(nav.g.cols / 2);
        this.rows = Math.ceil(nav.g.rows / 2);
        this.cell = nav.g.cell * 2;
        this.ownKind = new Uint8Array(this.cols * this.rows);
      }
      this.syncKind(nav.g.kind, nav.g.cols, nav.g.rows);
    } else {
      this.navStep = 1;
      this.cell = Math.max(2, width / 120);
      this.cols = Math.max(1, Math.ceil(width / this.cell));
      this.rows = Math.max(1, Math.ceil(height / this.cell));
      this.kindRef = null;
      this.ownKind = null;
    }
    this.n = this.cols * this.rows;
    const gap = Math.max(0.25, refGapPx);
    this.cellCap = Math.max(1, (this.cell / gap) * (this.cell / gap));

    this.cnt0 = new Uint16Array(this.n);
    this.cnt1 = new Uint16Array(this.n);
    this.area0 = new Float32Array(this.n);
    this.area1 = new Float32Array(this.n);
    this.str0 = new Float32Array(this.n);
    this.str1 = new Float32Array(this.n);
    this.rho0 = new Float32Array(this.n);
    this.rho1 = new Float32Array(this.n);
    this.pres0 = new Float32Array(this.n);
    this.pres1 = new Float32Array(this.n);
    this.gradX0 = new Float32Array(this.n);
    this.gradY0 = new Float32Array(this.n);
    this.gradX1 = new Float32Array(this.n);
    this.gradY1 = new Float32Array(this.n);
    this.tmpA = new Float32Array(this.n);
    this.tmpB = new Float32Array(this.n);
    this.tmpC = new Float32Array(this.n);
    this.tmpD = new Float32Array(this.n);
    this.sumCnt0 = new Int32Array(this.n);
    this.sumCnt1 = new Int32Array(this.n);
    this.sumArea0 = new Int32Array(this.n);
    this.sumArea1 = new Int32Array(this.n);
    this.sumStr0 = new Int32Array(this.n);
    this.sumStr1 = new Int32Array(this.n);
    this.clash = new Float32Array(this.n);
    this.adv0 = new Float32Array(this.n);
    this.nx = new Float32Array(this.n);
    this.ny = new Float32Array(this.n);
    this.enemyNear0 = new Uint8Array(this.n);
    this.enemyNear1 = new Uint8Array(this.n);
    this.congestion0 = new Uint8Array(this.n);
    this.congestion1 = new Uint8Array(this.n);
    this.lastClashCells = 0;
    this.lastMeanAdvAbs = 0;
    this.lastBreakthroughCells = 0;
  }

  clear() {
    this.cnt0.fill(0);
    this.cnt1.fill(0);
    this.area0.fill(0);
    this.area1.fill(0);
    this.str0.fill(0);
    this.str1.fill(0);
    this.minX = this.cols;
    this.maxX = -1;
    this.minY = this.rows;
    this.maxY = -1;
  }

  splat(x: number, y: number, team: 0 | 1, weight: number, area = 1) {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    if (cx < this.minX) this.minX = cx;
    if (cx > this.maxX) this.maxX = cx;
    if (cy < this.minY) this.minY = cy;
    if (cy > this.maxY) this.maxY = cy;
    const c = cy * this.cols + cx;
    if (team === 0) {
      if (this.cnt0[c] < 65535) this.cnt0[c]++;
      this.area0[c] += area;
      this.str0[c] += weight;
    } else {
      if (this.cnt1[c] < 65535) this.cnt1[c]++;
      this.area1[c] += area;
      this.str1[c] += weight;
    }
  }

  /**
   * Batch splat all living ground particles from flat TypedArrays in a single pass.
   */
  updateFromArrays(
    rx: Float32Array,
    ry: Float32Array,
    alive: Uint8Array,
    flying: Uint8Array,
    team: Uint8Array,
    blk: Uint16Array,
    blockWeight: Float32Array,
    count: number,
    blockArea?: Float32Array,
  ) {
    this.clear();
    const cols = this.cols;
    const rows = this.rows;
    const invCell = 1 / this.cell;
    const cnt0 = this.cnt0;
    const cnt1 = this.cnt1;
    const area0 = this.area0;
    const area1 = this.area1;
    const str0 = this.str0;
    const str1 = this.str1;
    let minX = cols, maxX = -1, minY = rows, maxY = -1;
    let wSum = 0;
    let wCnt = 0;
    for (let i = 0; i < count; i++) {
      if (!alive[i] || flying[i]) continue;
      let cx = Math.floor(rx[i] * invCell);
      let cy = Math.floor(ry[i] * invCell);
      if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
      if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      const c = cy * cols + cx;
      const b = blk[i];
      const w = blockWeight[b];
      const a = blockArea ? blockArea[b] : 1;
      wSum += w;
      wCnt++;
      if (team[i] === 0) {
        if (cnt0[c] < 65535) cnt0[c]++;
        area0[c] += a;
        str0[c] += w;
      } else {
        if (cnt1[c] < 65535) cnt1[c]++;
        area1[c] += a;
        str1[c] += w;
      }
    }
    this.minX = minX;
    this.maxX = maxX;
    this.minY = minY;
    this.maxY = maxY;
    this.meanWeight = wCnt > 0 ? Math.max(0.1, wSum / wCnt) : 1;
  }

  /**
   * Fused wall-respecting 5-tap separable blur ([0.1, 0.2, 0.4, 0.2, 0.1]) across all 4 fields
   * (rho0, rho1, pres0, pres1) in just 2 grid walks over the active bounding box.
   * Respects Neumann zero-flux walls (kind >= 3) at both 1-cell and 2-cell offsets so density
   * and pressure never jump through thin building walls.
   */
  private fusedBlur5(
    invCap: number,
    kind: Uint8Array | null,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
  ) {
    const cols = this.cols;
    const rows = this.rows;
    const area0 = this.area0, area1 = this.area1, str0 = this.str0, str1 = this.str1;
    const tmpA = this.tmpA, tmpB = this.tmpB, tmpC = this.tmpC, tmpD = this.tmpD;
    const rho0 = this.rho0, rho1 = this.rho1, pres0 = this.pres0, pres1 = this.pres1;

    // Horizontal pass -> tmpA, tmpB, tmpC, tmpD
    for (let y = y0; y <= y1; y++) {
      const row = y * cols;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        if (kind && kind[i] >= 3) { tmpA[i] = 0; tmpB[i] = 0; tmpC[i] = 0; tmpD[i] = 0; continue; }
        const okL1 = x > 0 && (!kind || kind[i - 1] < 3);
        const okL2 = okL1 && x > 1 && (!kind || kind[i - 2] < 3);
        const okR1 = x + 1 < cols && (!kind || kind[i + 1] < 3);
        const okR2 = okR1 && x + 2 < cols && (!kind || kind[i + 2] < 3);
        const iL1 = okL1 ? i - 1 : i;
        const iL2 = okL2 ? i - 2 : iL1;
        const iR1 = okR1 ? i + 1 : i;
        const iR2 = okR2 ? i + 2 : iR1;
        tmpA[i] = (0.1 * area0[iL2] + 0.2 * area0[iL1] + 0.4 * area0[i] + 0.2 * area0[iR1] + 0.1 * area0[iR2]) * invCap;
        tmpB[i] = (0.1 * area1[iL2] + 0.2 * area1[iL1] + 0.4 * area1[i] + 0.2 * area1[iR1] + 0.1 * area1[iR2]) * invCap;
        tmpC[i] = (0.1 * str0[iL2] + 0.2 * str0[iL1] + 0.4 * str0[i] + 0.2 * str0[iR1] + 0.1 * str0[iR2]) * invCap;
        tmpD[i] = (0.1 * str1[iL2] + 0.2 * str1[iL1] + 0.4 * str1[i] + 0.2 * str1[iR1] + 0.1 * str1[iR2]) * invCap;
      }
    }

    // Vertical pass -> rho0, rho1, pres0, pres1
    for (let y = y0; y <= y1; y++) {
      const row = y * cols;
      const okU1Base = y > 0;
      const okU2Base = y > 1;
      const okD1Base = y + 1 < rows;
      const okD2Base = y + 2 < rows;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        if (kind && kind[i] >= 3) { rho0[i] = 0; rho1[i] = 0; pres0[i] = 0; pres1[i] = 0; continue; }
        const okU1 = okU1Base && (!kind || kind[i - cols] < 3);
        const okU2 = okU1 && okU2Base && (!kind || kind[i - 2 * cols] < 3);
        const okD1 = okD1Base && (!kind || kind[i + cols] < 3);
        const okD2 = okD1 && okD2Base && (!kind || kind[i + 2 * cols] < 3);
        const iU1 = okU1 ? i - cols : i;
        const iU2 = okU2 ? i - 2 * cols : iU1;
        const iD1 = okD1 ? i + cols : i;
        const iD2 = okD2 ? i + 2 * cols : iD1;
        rho0[i] = 0.1 * tmpA[iU2] + 0.2 * tmpA[iU1] + 0.4 * tmpA[i] + 0.2 * tmpA[iD1] + 0.1 * tmpA[iD2];
        rho1[i] = 0.1 * tmpB[iU2] + 0.2 * tmpB[iU1] + 0.4 * tmpB[i] + 0.2 * tmpB[iD1] + 0.1 * tmpB[iD2];
        pres0[i] = 0.1 * tmpC[iU2] + 0.2 * tmpC[iU1] + 0.4 * tmpC[i] + 0.2 * tmpC[iD1] + 0.1 * tmpC[iD2];
        pres1[i] = 0.1 * tmpD[iU2] + 0.2 * tmpD[iU1] + 0.4 * tmpD[i] + 0.2 * tmpD[iD1] + 0.1 * tmpD[iD2];
      }
    }
  }

  syncKind(navKind: Uint8Array, navCols: number, navRows: number, outKind?: Uint8Array) {
    if (this.navStep === 1) {
      this.kindRef = navKind;
      if (outKind) outKind.set(navKind);
      return;
    }
    const own = this.ownKind ?? (this.ownKind = new Uint8Array(this.cols * this.rows));
    for (let y = 0; y < this.rows; y++) {
      const ny0 = y * 2;
      for (let x = 0; x < this.cols; x++) {
        const nx0 = x * 2;
        let allBlocked = 1;
        for (let dy = 0; dy < 2; dy++) {
          const ny = ny0 + dy;
          if (ny >= navRows) continue;
          for (let dx = 0; dx < 2; dx++) {
            const nx = nx0 + dx;
            if (nx >= navCols) continue;
            if (navKind[ny * navCols + nx] < 3) { allBlocked = 0; break; }
          }
          if (!allBlocked) break;
        }
        own[y * this.cols + x] = allBlocked ? 3 : 0;
      }
    }
    this.kindRef = own;
    if (outKind) outKind.set(own);
  }

  solveFromPerThreadFixed16(
    W: number,
    fCntW: Uint16Array,
    fAreaW: Int32Array,
    fStrW: Int32Array,
    navKind: Uint8Array | null,
    out: {
      gradX: Float32Array;
      gradY: Float32Array;
      clash: Float32Array;
      adv0: Float32Array;
      nx: Float32Array;
      ny: Float32Array;
      enemyNear: Uint8Array;
      cong: Uint8Array;
    },
  ) {
    this.clear();
    const n = this.n;
    const cols = this.cols;
    const sumCnt0 = this.sumCnt0, sumCnt1 = this.sumCnt1;
    const sumArea0 = this.sumArea0, sumArea1 = this.sumArea1;
    const sumStr0 = this.sumStr0, sumStr1 = this.sumStr1;
    sumCnt0.fill(0);
    sumCnt1.fill(0);
    sumArea0.fill(0);
    sumArea1.fill(0);
    sumStr0.fill(0);
    sumStr1.fill(0);

    for (let w = 0; w < W; w++) {
      const b0 = w * 2 * n;
      const b1 = b0 + n;
      for (let i = 0; i < n; i++) {
        const c0 = fCntW[b0 + i];
        if (c0) {
          sumCnt0[i] += c0;
          sumArea0[i] += fAreaW[b0 + i];
          sumStr0[i] += fStrW[b0 + i];
        }
        const c1 = fCntW[b1 + i];
        if (c1) {
          sumCnt1[i] += c1;
          sumArea1[i] += fAreaW[b1 + i];
          sumStr1[i] += fStrW[b1 + i];
        }
      }
    }

    const cnt0 = this.cnt0, cnt1 = this.cnt1;
    const area0 = this.area0, area1 = this.area1;
    const str0 = this.str0, str1 = this.str1;
    let minX = cols, maxX = -1, minY = this.rows, maxY = -1;
    let wSum = 0;
    let wCnt = 0;
    for (let i = 0; i < n; i++) {
      const c0 = sumCnt0[i];
      const c1 = sumCnt1[i];
      if (c0 === 0 && c1 === 0) continue;
      const x = i % cols;
      const y = (i / cols) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (c0 > 0) {
        cnt0[i] = c0 > 65535 ? 65535 : c0;
        area0[i] = sumArea0[i] * 0.0625;
        const s0 = sumStr0[i] * 0.0625;
        str0[i] = s0;
        wSum += s0;
        wCnt += c0;
      }
      if (c1 > 0) {
        cnt1[i] = c1 > 65535 ? 65535 : c1;
        area1[i] = sumArea1[i] * 0.0625;
        const s1 = sumStr1[i] * 0.0625;
        str1[i] = s1;
        wSum += s1;
        wCnt += c1;
      }
    }
    this.minX = minX;
    this.maxX = maxX;
    this.minY = minY;
    this.maxY = maxY;
    this.meanWeight = wCnt > 0 ? Math.max(0.1, wSum / wCnt) : 1;

    this.solve(navKind);

    out.gradX.set(this.gradX0, 0);
    out.gradX.set(this.gradX1, n);
    out.gradY.set(this.gradY0, 0);
    out.gradY.set(this.gradY1, n);
    out.clash.set(this.clash);
    out.adv0.set(this.adv0);
    out.nx.set(this.nx);
    out.ny.set(this.ny);
    out.enemyNear.set(this.enemyNear0, 0);
    out.enemyNear.set(this.enemyNear1, n);
    out.cong.set(this.congestion0, 0);
    out.cong.set(this.congestion1, n);
  }

  solve(kind: Uint8Array | null) {
    const activeKind = this.navStep === 1 ? kind : this.ownKind;
    this.kindRef = activeKind;
    kind = activeKind;
    const cols = this.cols;
    const rows = this.rows;
    this.rho0.fill(0);
    this.rho1.fill(0);
    this.gradX0.fill(0);
    this.gradY0.fill(0);
    this.gradX1.fill(0);
    this.gradY1.fill(0);
    this.clash.fill(0);
    this.adv0.fill(0);
    this.nx.fill(0);
    this.ny.fill(0);
    this.enemyNear0.fill(0);
    this.enemyNear1.fill(0);
    this.congestion0.fill(0);
    this.congestion1.fill(0);
    if (this.maxX < this.minX) {
      this.lastClashCells = 0;
      this.lastMeanAdvAbs = 0;
      this.lastBreakthroughCells = 0;
      return;
    }

    const bx0 = Math.max(0, this.minX - 4);
    const bx1 = Math.min(cols - 1, this.maxX + 4);
    const by0 = Math.max(0, this.minY - 4);
    const by1 = Math.min(rows - 1, this.maxY + 4);
    const invCap = 1 / this.cellCap;

    this.fusedBlur5(invCap, kind, bx0, bx1, by0, by1);

    const cnt0 = this.cnt0;
    const cnt1 = this.cnt1;
    const rho0 = this.rho0;
    const rho1 = this.rho1;
    const pres0 = this.pres0;
    const pres1 = this.pres1;
    const enemyNear0 = this.enemyNear0;
    const enemyNear1 = this.enemyNear1;
    const clash = this.clash;
    const adv0 = this.adv0;
    const cong0 = this.congestion0;
    const cong1 = this.congestion1;

    enemyNear0.fill(0);
    enemyNear1.fill(0);

    for (let y = by0; y <= by1; y++) {
      const row = y * cols;
      for (let x = bx0; x <= bx1; x++) {
        const i = row + x;
        if (kind && kind[i] >= 3) continue;
        const has0 = cnt0[i] > 0;
        const has1 = cnt1[i] > 0;
        if (!has0 && !has1) continue;
        const y0 = y > 0 ? y - 1 : 0;
        const y1 = y + 1 < rows ? y + 1 : rows - 1;
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x + 1 < cols ? x + 1 : cols - 1;
        for (let yy = y0; yy <= y1; yy++) {
          const r2 = yy * cols;
          for (let xx = x0; xx <= x1; xx++) {
            const j = r2 + xx;
            if (kind && kind[j] >= 3) continue;
            if (has1) enemyNear0[j] = 1;
            if (has0) enemyNear1[j] = 1;
          }
        }
      }
    }

    const presFloor = 0.25 * this.meanWeight;
    const invMean = 1 / Math.max(0.1, this.meanWeight);
    let clashCells = 0;
    let advAbsSum = 0;
    let breakthroughCells = 0;
    const nx = this.nx;
    const ny = this.ny;
    const gradX0 = this.gradX0;
    const gradY0 = this.gradY0;
    const gradX1 = this.gradX1;
    const gradY1 = this.gradY1;

    for (let y = by0; y <= by1; y++) {
      const row = y * cols;
      for (let x = bx0; x <= bx1; x++) {
        const i = row + x;
        const r0 = rho0[i];
        const r1 = rho1[i];
        cong0[i] = r0 > 0.45 ? (r0 >= 2.0 ? 14 : ((r0 - 0.45) * 9 + 0.5) | 0) : 0;
        cong1[i] = r1 > 0.45 ? (r1 >= 2.0 ? 14 : ((r1 - 0.45) * 9 + 0.5) | 0) : 0;

        if (kind && kind[i] >= 3) {
          gradX0[i] = 0; gradY0[i] = 0; gradX1[i] = 0; gradY1[i] = 0;
          clash[i] = 0; adv0[i] = 0; nx[i] = 0; ny[i] = 0;
          continue;
        }

        const p0C = r0 > 0.85 ? r0 - 0.85 : 0;
        const p0L = x > 0 && (!kind || kind[i - 1] < 3) ? (rho0[i - 1] > 0.85 ? rho0[i - 1] - 0.85 : 0) : p0C;
        const p0R = x + 1 < cols && (!kind || kind[i + 1] < 3) ? (rho0[i + 1] > 0.85 ? rho0[i + 1] - 0.85 : 0) : p0C;
        const p0U = y > 0 && (!kind || kind[i - cols] < 3) ? (rho0[i - cols] > 0.85 ? rho0[i - cols] - 0.85 : 0) : p0C;
        const p0D = y + 1 < rows && (!kind || kind[i + cols] < 3) ? (rho0[i + cols] > 0.85 ? rho0[i + cols] - 0.85 : 0) : p0C;
        gradX0[i] = -(p0R - p0L) * 0.5;
        gradY0[i] = -(p0D - p0U) * 0.5;

        const p1C = r1 > 0.85 ? r1 - 0.85 : 0;
        const p1L = x > 0 && (!kind || kind[i - 1] < 3) ? (rho1[i - 1] > 0.85 ? rho1[i - 1] - 0.85 : 0) : p1C;
        const p1R = x + 1 < cols && (!kind || kind[i + 1] < 3) ? (rho1[i + 1] > 0.85 ? rho1[i + 1] - 0.85 : 0) : p1C;
        const p1U = y > 0 && (!kind || kind[i - cols] < 3) ? (rho1[i - cols] > 0.85 ? rho1[i - cols] - 0.85 : 0) : p1C;
        const p1D = y + 1 < rows && (!kind || kind[i + cols] < 3) ? (rho1[i + cols] > 0.85 ? rho1[i + cols] - 0.85 : 0) : p1C;
        gradX1[i] = -(p1R - p1L) * 0.5;
        gradY1[i] = -(p1D - p1U) * 0.5;

        const near = enemyNear0[i] | enemyNear1[i];
        if (!near) {
          clash[i] = 0; adv0[i] = 0; nx[i] = 0; ny[i] = 0;
          continue;
        }

        const p0 = pres0[i];
        const p1 = pres1[i];
        const a = (p0 - p1) / (p0 + p1 + presFloor);
        adv0[i] = a;

        const active = (enemyNear0[i] && enemyNear1[i]) || (cnt0[i] > 0 && enemyNear0[i]) || (cnt1[i] > 0 && enemyNear1[i]);
        if (active && p0 > 0 && p1 > 0) {
          const cl = (p0 < p1 ? p0 : p1) * invMean;
          clash[i] = cl;
          if (cl > 0.02) {
            clashCells++;
            const aa = a < 0 ? -a : a;
            advAbsSum += aa;
            if (aa > 0.52) breakthroughCells++;
          }
        } else {
          clash[i] = 0;
        }

        const dC = p0 - p1;
        const dL = x > 0 && (!kind || kind[i - 1] < 3) ? pres0[i - 1] - pres1[i - 1] : dC;
        const dR = x + 1 < cols && (!kind || kind[i + 1] < 3) ? pres0[i + 1] - pres1[i + 1] : dC;
        const dU = y > 0 && (!kind || kind[i - cols] < 3) ? pres0[i - cols] - pres1[i - cols] : dC;
        const dD = y + 1 < rows && (!kind || kind[i + cols] < 3) ? pres0[i + cols] - pres1[i + cols] : dC;
        const gx = -(dR - dL) * 0.5;
        const gy = -(dD - dU) * 0.5;
        const len2 = gx * gx + gy * gy;
        if (len2 > 1e-8) {
          const invLen = 1 / Math.sqrt(len2);
          nx[i] = gx * invLen;
          ny[i] = gy * invLen;
        } else {
          nx[i] = 0;
          ny[i] = 0;
        }
      }
    }

    this.lastClashCells = clashCells;
    this.lastMeanAdvAbs = clashCells > 0 ? advAbsSum / clashCells : 0;
    this.lastBreakthroughCells = breakthroughCells;
  }

  isEnemyNear(team: 0 | 1, x: number, y: number): number {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    return team === 0 ? this.enemyNear0[cy * this.cols + cx] : this.enemyNear1[cy * this.cols + cx];
  }

  /**
   * Hydrostatic lateral spreading gradient `-grad(max(0, rho - 0.55))` at (x, y).
   * Pushes packed crowds sideways into open street width or along a clash line,
   * treating walls as zero-flux boundaries so pressure never pushes into buildings.
   */
  pressureGrad(team: 0 | 1, x: number, y: number, out: { x: number; y: number }) {
    const rho = team === 0 ? this.rho0 : this.rho1;
    const kind = this.kindRef;
    const cols = this.cols;
    const rows = this.rows;
    const ownCx = Math.min(cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const ownCy = Math.min(rows - 1, Math.max(0, Math.floor(y / this.cell)));
    const ownR = rho[ownCy * cols + ownCx] - 0.9;
    const ownP = ownR > 0 ? ownR : 0;

    const fx = x / this.cell - 0.5;
    const fy = y / this.cell - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = Math.min(1, Math.max(0, fx - x0));
    const ty = Math.min(1, Math.max(0, fy - y0));

    const pAt = (cx: number, cy: number) => {
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) return ownP;
      const idx = cy * cols + cx;
      if (kind && kind[idx] >= 3) return ownP;
      const r = rho[idx] - 0.9;
      return r > 0 ? r : 0;
    };

    const p00 = pAt(x0, y0);
    const p10 = pAt(x0 + 1, y0);
    const p01 = pAt(x0, y0 + 1);
    const p11 = pAt(x0 + 1, y0 + 1);
    out.x = -((p10 - p00) * (1 - ty) + (p11 - p01) * ty);
    out.y = -((p01 - p00) * (1 - tx) + (p11 - p10) * tx);
  }

  /**
   * Sample clash intensity, push-pull advantage in `[-1, +1]`, enemy-facing normal `(nx, ny)`,
   * and whether an enemy cell is adjacent at `(x, y)` for `team`.
   */
  clashSample(team: 0 | 1, x: number, y: number, out: ClashSample) {
    const cols = this.cols;
    const rows = this.rows;
    const cx = Math.min(cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(rows - 1, Math.max(0, Math.floor(y / this.cell)));
    const idx = cy * cols + cx;
    const sign = team === 0 ? 1 : -1;
    out.clash = this.clash[idx];
    out.adv = this.adv0[idx] * sign;
    out.nx = this.nx[idx] * sign;
    out.ny = this.ny[idx] * sign;
    out.enemyNear = team === 0 ? this.enemyNear0[idx] : this.enemyNear1[idx];
  }

  /** Copy congestion costs at nav-grid resolution into `out` (supports navStep 1 or 2). */
  fillNavCongestion(team: 0 | 1, navCols: number, navRows: number, out: Uint8Array) {
    const src = team === 0 ? this.congestion0 : this.congestion1;
    if (this.navStep === 1) {
      out.set(src);
      return;
    }
    const fCols = this.cols;
    for (let y = 0; y < navRows; y++) {
      const fy = y >> 1;
      const fRow = fy * fCols;
      const nRow = y * navCols;
      for (let x = 0; x < navCols; x++) {
        out[nRow + x] = src[fRow + (x >> 1)];
      }
    }
  }

  /** Copy enemy-occupied nav cell seeds (supports navStep 1 or 2). */
  get stepFactor() { return this.navStep; }

  get cellCapacity(): number { return this.cellCap; }

  get kindGrid(): Uint8Array | null { return this.kindRef; }

  stats() {
    return {
      clashCells: this.lastClashCells,
      meanAdvAbs: this.lastMeanAdvAbs,
      breakthroughCells: this.lastBreakthroughCells,
    };
  }
}
