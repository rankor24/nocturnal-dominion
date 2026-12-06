import { UNIT_DEFINITIONS } from '../../types';
import { FluidField, type ClashSample } from './fluidField';
import type { Formation } from './formations';
import { slotPosition } from './formations';
import { MOTION } from './motion';
import type { Nav, SeededField } from './nav';
import type { BattleParticle, Team } from './types';

/**
 * Free walk + Formed-in-the-open + Continuum Fluid Clash (`motion=flow`, lib/battle/motion.ts).
 *
 * Flat TypedArray implementation (no per-tick object allocations or swapIn/swapOut copies):
 *  - FluidField (lib/battle/fluidField.ts) computes 2D wall-respecting density `rho` and
 *    combat-weighted pressure `pres` on the nav grid, giving:
 *     1. Dynamic congestion routing (`Nav.seededField(..., congestion)`) so footpaths & narrow
 *        streets spread armies across open ground and parallel streets instead of 1D ribbons.
 *     2. Hydrostatic `-grad(P)` spreading so loose crowds fill streets wall-to-wall and fan
 *        out along clash lines.
 *     3. Local push-pull advantage `adv`, breakthrough zones, and clash-line normals `(nx, ny)`.
 *  - Formed regiments use K = 12 deformable front segments driven by `FluidField`, multi-point
 *    smoothed headings, center-pivoted rear-safe wheeling, friendly block separation, critically
 *    damped slot tracking (zero bobbing), and column-only in-place compaction on deaths (zero
 *    sideways lane changes).
 *  - Every soldier has a strict per-state speed cap and a hard post-integration displacement clamp.
 */

const hash = (n: number) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};

const SUBSTEP_MS = 100;
const FIELD_MS = 1000;
const HOLD = 0.9;
const CLOSE_IN = 2.5;
const TURN_PER_TICK = 0.15;

// Formed on open ground (MOTION.formed). Distances in nav cells unless stated.
const BREAK_LOOK = 4;
const REFORM_LOOK = 20;
const REFORM_MS = 2500;
const MODE_DWELL_MS = 3000;
const TIGHT = 0.03;
const NARROW = [1, 0.7, 0.5];
const IN_PLACE = 2.5;
const GATHER_MS = 2000;
/** Deformable front segments per formed block. */
const SEGS = 12;
/** O(N) quantile bins for block outline measurement. */
const HIST_BINS = 64;

const TEAMS: Team[] = ['PLAYER', 'ENEMY'];

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export class FlowCrowd {
  readonly fluid = new FluidField();

  private fields: (SeededField | undefined)[] = [undefined, undefined];
  private sinceField = [FIELD_MS, FIELD_MS / 2];
  private seeds = new Int32Array(0);
  private navCong = new Uint8Array(0);
  private snapped = false;

  // Fine grid for O(1) enemy proximity & overlap nudges (sparsely cleared via fineAt)
  private fineCell = 4;
  private fineCols = 1;
  private fineRows = 1;
  private fineN = 1;
  private fineCnt = new Uint16Array(0);
  private fineRep = new Int32Array(0);
  private fineAt = new Int32Array(0);

  // Per-block outline & measurement
  shapeW = new Float64Array(0);
  shapeD = new Float64Array(0);
  measured = new Uint8Array(0);
  driven = false;
  everMeasured = false;

  // Flat particle SoA
  private n = 0;
  private rx = new Float32Array(0);
  private ry = new Float32Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private fromX = new Float32Array(0);
  private fromY = new Float32Array(0);
  private pTeam = new Uint8Array(0);
  private pBlk = new Uint16Array(0);
  private pFly = new Uint8Array(0);
  private pAlive = new Uint8Array(0);
  private pPaceK = new Float32Array(0);
  private pRunK = new Float32Array(0);
  private pChargeMult = new Float32Array(0);

  private hasTrue = false;
  private snapShown = false;
  private batchMs = 0;
  private sinceBatch = 0;
  private frameSeen = true;

  // Per-block membership lists (built once at init) & combat pressure weights / area
  private blkMembers: Int32Array[] = [];
  private blkWeight = new Float32Array(0);
  private blkArea = new Float32Array(0);

  // Per-block contact cache (populated inline by melee scans, fallback to block AABB)
  private B = 0;
  private cmin = new Int32Array(0);
  private csumX = new Float64Array(0);
  private csumY = new Float64Array(0);
  private csumN = new Int32Array(0);
  private cx = new Float64Array(0);
  private cy = new Float64Array(0);
  private bx0 = new Float64Array(0);
  private by0 = new Float64Array(0);
  private bx1 = new Float64Array(0);
  private by1 = new Float64Array(0);
  private blkCnt = new Int32Array(0);
  private histF = new Int32Array(0);
  private histS = new Int32Array(0);
  private hFMin = new Float64Array(0);
  private hFMax = new Float64Array(0);
  private hSMin = new Float64Array(0);
  private hSMax = new Float64Array(0);
  private gapCache = new Map<number, { d: number; x: number; y: number }>();

  // Formed on open ground state
  formed = new Uint8Array(0);
  private formInit = false;
  private ax = new Float64Array(0);
  private ay = new Float64Array(0);
  private hx = new Float64Array(0);
  private hy = new Float64Array(0);
  private thx = new Float64Array(0);
  private thy = new Float64Array(0);
  private avx = new Float64Array(0);
  private avy = new Float64Array(0);
  private files = new Int32Array(0);
  private ranks = new Int32Array(0);
  private lastRank = new Int32Array(0);
  private clearMs = new Float64Array(0);
  private wideMs = new Float64Array(0);
  private modeAgeMs = new Float64Array(0);
  private coh = new Float64Array(0);
  private cohIn = new Int32Array(0);
  private cohAll = new Int32Array(0);
  private errSum = new Float64Array(0);
  private leadD = new Float64Array(0);
  private leadX = new Float64Array(0);
  private leadY = new Float64Array(0);
  private fslot = new Int32Array(0);
  private cutOff = new Uint8Array(0);
  private gather: (SeededField | undefined)[] = [];
  private gatherMs = new Float64Array(0);
  private cutCount = new Int32Array(0);

  // Deformable front profile per formed block (B * SEGS)
  private segOff = new Float32Array(0);
  private segTmp = new Float32Array(SEGS);
  private segContact = new Uint8Array(0);
  private segAdv = new Float32Array(0);

  // Column-preserving death compaction scratch
  private dirtyCols: Set<number>[] = [];
  private colScratch = new Int32Array(0);
  private colRankScratch = new Int32Array(0);
  private slotIdxScratch = new Uint32Array(0);
  private slotAlongScratch = new Float64Array(0);
  private slotLatScratch = new Float64Array(0);

  // Friendly anchor separation velocities (px/ms)
  private sepVx = new Float64Array(0);
  private sepVy = new Float64Array(0);
  private yieldScale = new Float64Array(0);

  private width = 0;
  private height = 0;
  private minGap = 4;

  configure(width: number, height: number, formations: Formation[], particleCount: number) {
    this.width = width;
    this.height = height;
    this.n = particleCount;
    const B = formations.length;
    this.B = B;

    let minGap = Infinity;
    for (const f of formations) if (!f.isFlying && f.gap0 > 0) minGap = Math.min(minGap, f.gap0);
    if (!Number.isFinite(minGap)) minGap = 4;
    this.minGap = minGap;

    this.fineCell = Math.max(0.5, minGap * 0.9);
    this.fineCols = Math.ceil(width / this.fineCell) + 2;
    this.fineRows = Math.ceil(height / this.fineCell) + 2;
    this.fineN = this.fineCols * this.fineRows;
    this.fineCnt = new Uint16Array(2 * this.fineN);
    this.fineRep = new Int32Array(2 * this.fineN).fill(-1);
    this.fineAt = new Int32Array(particleCount).fill(-1);

    this.fields = [undefined, undefined];
    this.sinceField = [FIELD_MS, FIELD_MS / 2];
    this.seeds = new Int32Array(0);
    this.snapped = false;

    this.shapeW = new Float64Array(B);
    this.shapeD = new Float64Array(B);
    this.measured = new Uint8Array(B);

    this.rx = new Float32Array(particleCount);
    this.ry = new Float32Array(particleCount);
    this.vx = new Float32Array(particleCount);
    this.vy = new Float32Array(particleCount);
    this.fromX = new Float32Array(particleCount);
    this.fromY = new Float32Array(particleCount);
    this.pTeam = new Uint8Array(particleCount);
    this.pBlk = new Uint16Array(particleCount);
    this.pFly = new Uint8Array(particleCount);
    this.pAlive = new Uint8Array(particleCount);
    this.pPaceK = new Float32Array(particleCount);
    this.pRunK = new Float32Array(particleCount);
    this.pChargeMult = new Float32Array(particleCount);

    this.batchMs = 0;
    this.sinceBatch = 0;
    this.frameSeen = true;
    this.hasTrue = false;
    this.snapShown = false;
    this.everMeasured = false;

    this.blkMembers = [];
    this.blkWeight = new Float32Array(B).fill(1);
    this.blkArea = new Float32Array(B).fill(1);
    const baseArea = minGap * minGap;
    for (let i = 0; i < B; i++) {
      const f = formations[i];
      const hp = UNIT_DEFINITIONS[f.defId]?.baseStats.hp ?? 10;
      const dmg = UNIT_DEFINITIONS[f.defId]?.baseStats.damage ?? 10;
      this.blkWeight[i] = Math.sqrt(Math.max(1, hp)) * (0.6 + 0.04 * Math.min(40, dmg));
      this.blkArea[i] = clamp((f.gap0 * f.gapY0) / baseArea, 0.5, 16);
    }

    this.cmin = new Int32Array(B * B).fill(0x7fffffff);
    this.csumX = new Float64Array(B * B);
    this.csumY = new Float64Array(B * B);
    this.csumN = new Int32Array(B * B);
    this.cx = new Float64Array(B);
    this.cy = new Float64Array(B);
    this.bx0 = new Float64Array(B);
    this.by0 = new Float64Array(B);
    this.bx1 = new Float64Array(B);
    this.by1 = new Float64Array(B);
    this.blkCnt = new Int32Array(B);
    this.histF = new Int32Array(B * HIST_BINS);
    this.histS = new Int32Array(B * HIST_BINS);
    this.hFMin = new Float64Array(B);
    this.hFMax = new Float64Array(B);
    this.hSMin = new Float64Array(B);
    this.hSMax = new Float64Array(B);
    this.gapCache.clear();

    this.formed = new Uint8Array(B);
    this.formInit = false;
    this.ax = new Float64Array(B);
    this.ay = new Float64Array(B);
    this.hx = new Float64Array(B);
    this.hy = new Float64Array(B);
    this.thx = new Float64Array(B);
    this.thy = new Float64Array(B);
    this.avx = new Float64Array(B);
    this.avy = new Float64Array(B);
    this.files = new Int32Array(B);
    this.ranks = new Int32Array(B);
    this.lastRank = new Int32Array(B);
    this.clearMs = new Float64Array(B);
    this.wideMs = new Float64Array(B);
    this.modeAgeMs = new Float64Array(B).fill(MODE_DWELL_MS);
    this.coh = new Float64Array(B).fill(1);
    this.cohIn = new Int32Array(B);
    this.cohAll = new Int32Array(B);
    this.errSum = new Float64Array(B);
    this.leadD = new Float64Array(B).fill(Infinity);
    this.leadX = new Float64Array(B);
    this.leadY = new Float64Array(B);
    this.fslot = new Int32Array(particleCount);
    this.cutOff = new Uint8Array(particleCount);
    this.gather = new Array(B).fill(undefined);
    this.gatherMs = new Float64Array(B).fill(Infinity);
    this.cutCount = new Int32Array(B);

    this.segOff = new Float32Array(B * SEGS);
    this.segContact = new Uint8Array(B * SEGS);
    this.segAdv = new Float32Array(B * SEGS);

    this.dirtyCols = Array.from({ length: B }, () => new Set<number>());
    this.colScratch = new Int32Array(Math.max(16, particleCount));
    this.colRankScratch = new Int32Array(Math.max(16, particleCount));
    this.slotIdxScratch = new Uint32Array(Math.max(16, particleCount));
    this.slotAlongScratch = new Float64Array(Math.max(16, particleCount));
    this.slotLatScratch = new Float64Array(Math.max(16, particleCount));

    this.sepVx = new Float64Array(B);
    this.sepVy = new Float64Array(B);
    this.yieldScale = new Float64Array(B).fill(1);

    this.fluid.configure(width, height, null, minGap);
  }

  /** Set per-block combat pressure weights (called from LiveBattle each tick). */
  setBlockWeights(weights: Float32Array) {
    const len = Math.min(this.B, weights.length);
    for (let i = 0; i < len; i++) this.blkWeight[i] = weights[i];
  }

  private initParticles(ps: BattleParticle[], forms: Formation[], nav: Nav | null) {
    const n = ps.length;
    const B = forms.length;
    const lists: number[][] = Array.from({ length: B }, () => []);
    for (let i = 0; i < n; i++) {
      const p = ps[i];
      const f = forms[p.stackIndex];
      this.rx[i] = p.x;
      this.ry[i] = p.y;
      this.fromX[i] = p.x;
      this.fromY[i] = p.y;
      this.vx[i] = 0;
      this.vy[i] = 0;
      this.pTeam[i] = p.team === 'PLAYER' ? 0 : 1;
      this.pBlk[i] = p.stackIndex;
      this.pFly[i] = p.isFlying ? 1 : 0;
      this.pAlive[i] = p.dead ? 0 : 1;
      this.pPaceK[i] = 0.90 + 0.10 * hash(p.id);
      this.pRunK[i] = 0.85 + 0.15 * hash(p.id + 7);
      // Charge multiplier per unit archetype: zombies shamble, cavalry gallop, infantry sprint.
      const isCav = f.defId.includes('crusader') || f.defId.includes('blood_knight');
      this.pChargeMult[i] = f.discipline < 0.3 ? 1.25 : isCav ? 1.75 : 1.5;
      lists[p.stackIndex].push(i);
    }
    this.blkMembers = lists.map(l => Int32Array.from(l));
    this.fluid.configure(this.width, this.height, nav, this.minGap);
    if (nav) this.seeds = new Int32Array(nav.g.cols * nav.g.rows);
    this.hasTrue = true;
  }

  /** Sync deaths from `ps` and compact ONLY dirty files of formed blocks (zero sideways lane swaps). */
  private syncDeaths(ps: BattleParticle[]) {
    let anyDirty = false;
    for (let i = 0; i < this.n; i++) {
      if (this.pAlive[i] && ps[i].dead) {
        this.pAlive[i] = 0;
        const b = this.pBlk[i];
        if (this.formed[b] && this.files[b] > 0) {
          this.dirtyCols[b].add(this.fslot[i] % this.files[b]);
          anyDirty = true;
        }
      }
    }
    if (!anyDirty) return;

    for (let b = 0; b < this.B; b++) {
      const dirty = this.dirtyCols[b];
      if (!dirty.size) continue;
      const files = this.files[b];
      if (!this.formed[b] || files <= 0) { dirty.clear(); continue; }
      const mem = this.blkMembers[b];
      for (const col of dirty) {
        let count = 0;
        for (let m = 0; m < mem.length; m++) {
          const i = mem[m];
          if (!this.pAlive[i]) continue;
          if ((this.fslot[i] % files) === col) {
            this.colScratch[count] = i;
            this.colRankScratch[count] = Math.floor(this.fslot[i] / files);
            count++;
          }
        }
        // Insertion sort by rank (columns typically have 5-40 men)
        for (let a = 1; a < count; a++) {
          const ki = this.colScratch[a];
          const kr = this.colRankScratch[a];
          let j = a - 1;
          while (j >= 0 && this.colRankScratch[j] > kr) {
            this.colScratch[j + 1] = this.colScratch[j];
            this.colRankScratch[j + 1] = this.colRankScratch[j];
            j--;
          }
          this.colScratch[j + 1] = ki;
          this.colRankScratch[j + 1] = kr;
        }
        for (let r = 0; r < count; r++) {
          this.fslot[this.colScratch[r]] = r * files + col;
        }
      }
      dirty.clear();
    }
  }

  private formable(f: Formation) { return MOTION.formed && f.real && !f.isFlying; }

  private footprint(nav: Nav, x: number, y: number, hx: number, hy: number, w: number, d: number): number {
    const c = nav.g.cell;
    const na = Math.min(13, Math.max(2, Math.ceil(w / c) + 1));
    const nd = Math.min(7, Math.max(2, Math.ceil(d / c) + 1));
    let b = 0;
    for (let i = 0; i < na; i++) {
      const lat = (i / (na - 1) - 0.5) * w;
      for (let j = 0; j < nd; j++) {
        const back = (j / (nd - 1)) * d;
        if (nav.blocked(x - hy * lat - hx * back, y + hx * lat - hy * back)) b++;
      }
    }
    return b / (na * nd);
  }

  private fitsAlong(nav: Nav, fl: SeededField, x: number, y: number, hx: number, hy: number, w: number, d: number, look: number): boolean {
    const c = nav.g.cell;
    let px = x, py = y, ux = hx, uy = hy;
    const dir = scratchDir;
    for (let s = 0; s <= look; s++) {
      if (this.footprint(nav, px, py, ux, uy, w, d) > TIGHT) return false;
      const fd = nav.flowAt(fl, px, py, dir);
      if (!Number.isFinite(fd) || fd < 2) break;
      if (dir.x || dir.y) { ux = dir.x; uy = dir.y; }
      px += ux * c; py += uy * c;
    }
    return true;
  }

  private shapeOf(f: Formation, files: number, n: number) {
    return { w: Math.max(1, files - 1) * f.gap0, d: Math.max(0, Math.ceil(n / files) - 1) * f.gapY0 };
  }

  /** Hand out slots once (at init or frontage change), centering any partial last rank on fixed files. */
  private assignSlots(bi: number, files: number) {
    const mem = this.blkMembers[bi];
    let n = 0;
    const hx = this.hx[bi], hy = this.hy[bi], ax = this.ax[bi], ay = this.ay[bi];
    for (let m = 0; m < mem.length; m++) {
      const i = mem[m];
      if (!this.pAlive[i]) continue;
      const dx = this.rx[i] - ax, dy = this.ry[i] - ay;
      this.slotIdxScratch[n] = i;
      this.slotAlongScratch[i] = dx * hx + dy * hy;
      this.slotLatScratch[i] = -dx * hy + dy * hx;
      n++;
    }
    if (!n) return;
    const idx = this.slotIdxScratch.subarray(0, n);
    idx.sort((a, b) => this.slotAlongScratch[b] - this.slotAlongScratch[a]);
    files = Math.max(1, Math.min(files, n));
    const ranks = Math.ceil(n / files);
    const last = n - files * (ranks - 1);
    for (let r = 0; r < ranks; r++) {
      const start = r * files;
      const end = Math.min(n, start + files);
      const rank = idx.subarray(start, end);
      rank.sort((a, b) => this.slotLatScratch[a] - this.slotLatScratch[b]);
      const inRank = end - start;
      const colStart = r === ranks - 1 && inRank < files ? Math.floor((files - inRank) / 2) : 0;
      for (let c = 0; c < inRank; c++) {
        this.fslot[rank[c]] = r * files + (colStart + c);
      }
    }
    this.files[bi] = files;
    this.ranks[bi] = ranks;
    this.lastRank[bi] = last;
    this.dirtyCols[bi].clear();
  }

  private segOffAt(bi: number, col: number, files: number): number {
    const base = bi * SEGS;
    if (files <= 1) return this.segOff[base + (SEGS >> 1)];
    const u = (col + 0.5) / files;
    const f = clamp(u * SEGS - 0.5, 0, SEGS - 1);
    const s0 = Math.floor(f);
    const s1 = Math.min(SEGS - 1, s0 + 1);
    const t = f - s0;
    return this.segOff[base + s0] * (1 - t) + this.segOff[base + s1] * t;
  }

  private slotOf(f: Formation, bi: number, slot: number, out: { x: number; y: number }) {
    const files = this.files[bi];
    const r = Math.floor(slot / files);
    const c = slot % files;
    const lat = (c - (files - 1) / 2) * f.gap0;
    const frontShift = this.segOffAt(bi, c, files);
    const back = r * f.gapY0 - frontShift;
    out.x = this.ax[bi] - this.hy[bi] * lat - this.hx[bi] * back;
    out.y = this.ay[bi] + this.hx[bi] * lat - this.hy[bi] * back;
  }

  private buildGather(i: number, f: Formation, nav: Nav) {
    const { cols, rows, cell } = nav.g;
    const files = this.files[i], ranks = this.ranks[i];
    const w = Math.max(1, files - 1) * f.gap0, d = Math.max(0, ranks - 1) * f.gapY0;
    const na = Math.max(2, Math.ceil(w / cell) + 1), nd = Math.max(2, Math.ceil(d / cell) + 1);
    const seeds: number[] = [];
    for (let a = 0; a < na; a++) for (let b = 0; b < nd; b++) {
      const lat = (a / (na - 1) - 0.5) * w, back = (b / (nd - 1)) * d;
      const x = this.ax[i] - this.hy[i] * lat - this.hx[i] * back;
      const y = this.ay[i] + this.hx[i] * lat - this.hy[i] * back;
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows || nav.blocked(x, y)) continue;
      seeds.push(cy * cols + cx);
    }
    this.gather[i] = seeds.length ? nav.seededField(seeds, seeds.length, this.gather[i]) : undefined;
    this.gatherMs[i] = 0;
  }

  private liveFootCount(bi: number): number {
    const mem = this.blkMembers[bi];
    let c = 0;
    for (let m = 0; m < mem.length; m++) if (this.pAlive[mem[m]] && !this.pFly[mem[m]]) c++;
    return c;
  }

  private initFormed(forms: Formation[], nav: Nav) {
    for (let i = 0; i < forms.length; i++) {
      const f = forms[i];
      this.formed[i] = 0;
      if (!this.formable(f)) continue;
      const mem = this.blkMembers[i];
      let sx = 0, sy = 0, c = 0;
      for (let m = 0; m < mem.length; m++) {
        const k = mem[m];
        if (!this.pAlive[k] || this.pFly[k]) continue;
        sx += this.rx[k]; sy += this.ry[k]; c++;
      }
      if (!c) continue;
      const mcx = sx / c, mcy = sy / c;
      let front = -Infinity;
      for (let m = 0; m < mem.length; m++) {
        const k = mem[m];
        if (!this.pAlive[k] || this.pFly[k]) continue;
        const a = (this.rx[k] - mcx) * f.fx + (this.ry[k] - mcy) * f.fy;
        if (a > front) front = a;
      }
      this.hx[i] = f.fx; this.hy[i] = f.fy;
      this.thx[i] = f.fx; this.thy[i] = f.fy;
      this.ax[i] = mcx + f.fx * front;
      this.ay[i] = mcy + f.fy * front;
      this.segOff.fill(0, i * SEGS, (i + 1) * SEGS);
      this.segContact.fill(0, i * SEGS, (i + 1) * SEGS);
      this.segAdv.fill(0, i * SEGS, (i + 1) * SEGS);
      const files = Math.min(f.baseFiles, c);
      const { w, d } = this.shapeOf(f, files, c);
      if (this.footprint(nav, this.ax[i], this.ay[i], f.fx, f.fy, w, d) > TIGHT) continue;
      this.assignSlots(i, files);
      this.formed[i] = 1;
      this.modeAgeMs[i] = MODE_DWELL_MS;
      this.gatherMs[i] = Infinity;
    }
    this.formInit = true;
  }

  private anchorStopped(f: Formation, i: number, hold: number) {
    void i;
    if (f.role !== 'MELEE') return f.state === 'HOLDING';
    return f.state === 'ENGAGED' || f.contact <= hold;
  }

  private updateModes(forms: Formation[], nav: Nav, ms: number) {
    const dir = scratchDir;
    for (let i = 0; i < forms.length; i++) {
      const f = forms[i];
      if (!this.formable(f)) continue;
      this.modeAgeMs[i] += ms;
      const n = this.liveFootCount(i);
      const fl = this.fields[f.team === 'PLAYER' ? 0 : 1];
      if (!n || f.state === 'ROUTING' || f.routing) {
        if (this.formed[i]) { this.formed[i] = 0; this.modeAgeMs[i] = 0; }
        this.clearMs[i] = 0;
        continue;
      }
      if (!fl) continue;
      const hold = Math.max(f.contactPx, f.gap0 * HOLD);
      const base = Math.min(f.baseFiles, n);
      const options = NARROW.map(k => Math.max(Math.min(6, base), Math.round(base * k))).filter((v, k, a) => a.indexOf(v) === k);

      if (this.formed[i]) {
        this.gatherMs[i] += ms;
        if (this.cutCount[i] > 0 && this.gatherMs[i] >= GATHER_MS) this.buildGather(i, f, nav);
        if (this.anchorStopped(f, i, hold)) continue;

        const cur = this.files[i];
        const s0 = this.shapeOf(f, cur, n);
        if (!this.fitsAlong(nav, fl, this.ax[i], this.ay[i], this.hx[i], this.hy[i], s0.w, s0.d, BREAK_LOOK)) {
          const narrower = options.find(o => o < cur && (() => {
            const s = this.shapeOf(f, o, n);
            return this.fitsAlong(nav, fl, this.ax[i], this.ay[i], this.hx[i], this.hy[i], s.w, s.d, BREAK_LOOK);
          })());
          if (narrower !== undefined) {
            this.assignSlots(i, narrower);
            this.segOff.fill(0, i * SEGS, (i + 1) * SEGS);
          } else if (this.modeAgeMs[i] >= MODE_DWELL_MS) {
            this.formed[i] = 0;
            this.modeAgeMs[i] = 0;
            this.clearMs[i] = 0;
          }
          this.wideMs[i] = 0;
          continue;
        }
        const wider = options.find(o => o > cur && (() => {
          const s = this.shapeOf(f, o, n);
          return this.fitsAlong(nav, fl, this.ax[i], this.ay[i], this.hx[i], this.hy[i], s.w, s.d, REFORM_LOOK);
        })());
        if (wider !== undefined) {
          this.wideMs[i] += ms;
          if (this.wideMs[i] >= REFORM_MS) {
            this.assignSlots(i, wider);
            this.segOff.fill(0, i * SEGS, (i + 1) * SEGS);
            this.wideMs[i] = 0;
          }
        } else {
          this.wideMs[i] = 0;
        }
        continue;
      }

      // Loose -> Formed only after dwell time & sustained open corridor ahead
      if (this.modeAgeMs[i] < MODE_DWELL_MS) { this.clearMs[i] = 0; continue; }
      if (!Number.isFinite(this.leadD[i]) || f.contact < hold * CLOSE_IN * 4) { this.clearMs[i] = 0; continue; }
      const lx = this.leadX[i], ly = this.leadY[i];
      const fd = nav.flowAt(fl, lx, ly, dir);
      if (!Number.isFinite(fd) || !(dir.x || dir.y)) { this.clearMs[i] = 0; continue; }
      let ux = dir.x, uy = dir.y;
      let chosen = -1, cx = 0, cy = 0;
      const standing = this.anchorStopped(f, i, hold);
      for (const o of options) {
        const s = this.shapeOf(f, o, n);
        if (this.footprint(nav, f.x, f.y, f.fx, f.fy, s.w, s.d) > TIGHT) continue;
        if (!standing && !this.fitsAlong(nav, fl, f.x, f.y, f.fx, f.fy, s.w, s.d, REFORM_LOOK)) continue;
        chosen = o; cx = f.x; cy = f.y; ux = f.fx; uy = f.fy;
        break;
      }
      if (chosen < 0 && !standing) {
        for (const o of options) {
          const s = this.shapeOf(f, o, n);
          if (this.footprint(nav, lx, ly, ux, uy, s.w, s.d) > TIGHT) continue;
          if (!this.fitsAlong(nav, fl, lx, ly, ux, uy, s.w, s.d, REFORM_LOOK)) continue;
          chosen = o; cx = lx; cy = ly;
          break;
        }
      }
      if (chosen < 0) { this.clearMs[i] = 0; continue; }
      this.clearMs[i] += ms;
      if (this.clearMs[i] < REFORM_MS) continue;
      this.ax[i] = cx; this.ay[i] = cy;
      this.hx[i] = ux; this.hy[i] = uy;
      this.thx[i] = ux; this.thy[i] = uy;
      this.avx[i] = 0; this.avy[i] = 0;
      this.segOff.fill(0, i * SEGS, (i + 1) * SEGS);
      this.segContact.fill(0, i * SEGS, (i + 1) * SEGS);
      this.segAdv.fill(0, i * SEGS, (i + 1) * SEGS);
      this.assignSlots(i, chosen);
      this.formed[i] = 1;
      this.modeAgeMs[i] = 0;
      this.clearMs[i] = 0;
      this.wideMs[i] = 0;
      this.coh[i] = 0;
      this.gatherMs[i] = Infinity;
    }
  }

  formedInfo(i: number) {
    return {
      dressed: this.coh[i],
      slotErr: this.cohAll[i] ? this.errSum[i] / this.cohAll[i] : 0,
      speed: Math.hypot(this.avx[i], this.avy[i]),
      hx: this.hx[i],
      hy: this.hy[i],
      files: this.files[i],
      ranks: this.ranks[i],
    };
  }

  /** Step formed block anchors with multi-point smoothed headings, center-pivoted wheeling, friendly separation & deformable fronts. */
  private stepAnchors(forms: Formation[], ms: number, nav: Nav | null) {
    const B = forms.length;
    const dir = scratchDir;
    const cs = scratchClash;
    this.sepVx.fill(0);
    this.sepVy.fill(0);
    this.yieldScale.fill(1);

    // 1. Friendly formed-block separation (gentle lateral steering & trail yield, never teleports)
    for (let a = 0; a < B; a++) {
      if (!this.formed[a]) continue;
      const fa = forms[a];
      const holdA = Math.max(fa.contactPx, fa.gap0 * HOLD);
      const stopA = this.anchorStopped(fa, a, holdA);
      const halfWA = Math.max(fa.gap0 * 0.5, ((this.files[a] - 1) * fa.gap0) * 0.5);
      const halfDA = Math.max(fa.gapY0 * 0.5, ((this.ranks[a] - 1) * fa.gapY0) * 0.5);
      const cxa = this.ax[a] - this.hx[a] * halfDA;
      const cya = this.ay[a] - this.hy[a] * halfDA;

      for (let b = a + 1; b < B; b++) {
        if (!this.formed[b]) continue;
        const fb = forms[b];
        if (fb.team !== fa.team) continue;
        const holdB = Math.max(fb.contactPx, fb.gap0 * HOLD);
        const stopB = this.anchorStopped(fb, b, holdB);
        const halfWB = Math.max(fb.gap0 * 0.5, ((this.files[b] - 1) * fb.gap0) * 0.5);
        const halfDB = Math.max(fb.gapY0 * 0.5, ((this.ranks[b] - 1) * fb.gapY0) * 0.5);
        const cxb = this.ax[b] - this.hx[b] * halfDB;
        const cyb = this.ay[b] - this.hy[b] * halfDB;

        const dx = cxb - cxa, dy = cyb - cya;
        const along = dx * this.hx[a] + dy * this.hy[a];
        const lat = -dx * this.hy[a] + dy * this.hx[a];
        const dotF = Math.abs(this.hx[a] * this.hx[b] + this.hy[a] * this.hy[b]);
        const dotL = Math.abs(-this.hy[a] * this.hx[b] + this.hx[a] * this.hy[b]);
        const bProjF = halfDB * dotF + halfWB * dotL;
        const bProjL = halfWB * dotF + halfDB * dotL;
        const buf = Math.max(fa.gap0, fb.gap0) * 2.0;
        const ovF = halfDA + bProjF + buf - Math.abs(along);
        const ovL = halfWA + bProjL + buf - Math.abs(lat);
        if (ovF <= 0 || ovL <= 0) continue;

        // Lateral unit vector of block a pointing away from b
        const sgn = lat >= 0 ? -1 : 1;
        const pushLatX = -this.hy[a] * sgn;
        const pushLatY = this.hx[a] * sgn;
        const strength = Math.min(1, Math.min(ovL, ovF) / Math.max(1e-6, buf));

        if (!stopA && stopB) {
          // Moving block steers cleanly around stationary block (e.g. infantry bypassing archers)
          this.sepVx[a] += pushLatX * fa.speed * 0.65 * strength;
          this.sepVy[a] += pushLatY * fa.speed * 0.65 * strength;
          this.yieldScale[a] = Math.min(this.yieldScale[a], 0.55);
        } else if (stopA && !stopB) {
          this.sepVx[b] -= pushLatX * fb.speed * 0.65 * strength;
          this.sepVy[b] -= pushLatY * fb.speed * 0.65 * strength;
          this.yieldScale[b] = Math.min(this.yieldScale[b], 0.55);
        } else if (!stopA && !stopB) {
          const latSpdA = fa.speed * 0.40 * strength;
          const latSpdB = fb.speed * 0.40 * strength;
          this.sepVx[a] += pushLatX * latSpdA;
          this.sepVy[a] += pushLatY * latSpdA;
          this.sepVx[b] -= pushLatX * latSpdB;
          this.sepVy[b] -= pushLatY * latSpdB;
          // Trailing block yields forward speed so they don't telescope
          if (along > 0) this.yieldScale[a] = Math.min(this.yieldScale[a], 0.5);
          else this.yieldScale[b] = Math.min(this.yieldScale[b], 0.5);
        }
      }
    }

    // 2. Advance, smooth-turn around block center, and update deformable front segments
    for (let i = 0; i < B; i++) {
      this.avx[i] = 0;
      this.avy[i] = 0;
      if (!this.formed[i]) continue;
      const f = forms[i];
      const team = f.team === 'PLAYER' ? 0 : 1;
      const fl = this.fields[team];
      const hold = Math.max(f.contactPx, f.gap0 * HOLD);
      const stopped = this.anchorStopped(f, i, hold);
      const w = Math.max(1, this.files[i] - 1) * f.gap0;
      const halfW = Math.max(f.gap0, w * 0.5);
      const depth = Math.max(f.gapY0, (this.ranks[i] - 1) * f.gapY0);

      // Update deformable front segments when melee is near or engaged
      const nearEnemy = this.fluid.isEnemyNear(team, this.ax[i], this.ay[i]);
      const baseSeg = i * SEGS;
      const reachClose = Math.max(hold * CLOSE_IN * 2.5, f.gap0 * 14);
      if (f.role === 'MELEE' && (stopped || nearEnemy || f.contact <= reachClose)) {
        for (let s = 0; s < SEGS; s++) {
          const u = (s + 0.5) / SEGS - 0.5;
          const sx = this.ax[i] - this.hy[i] * (u * w) + this.hx[i] * this.segOff[baseSeg + s];
          const sy = this.ay[i] + this.hx[i] * (u * w) + this.hy[i] * this.segOff[baseSeg + s];
          this.fluid.clashSample(team, sx, sy, cs);
          this.segAdv[baseSeg + s] = cs.adv;
          if (cs.clash > 0.02) {
            this.segContact[baseSeg + s] = 1;
            const pSpd = (cs.adv > 0.52 ? Math.min(0.95, cs.adv * 1.25) : clamp(cs.adv * 1.15, -0.55, 0.85)) * f.speed;
            const nextOff = clamp(this.segOff[baseSeg + s] + pSpd * ms, -depth * 0.65, w * 0.45);
            const nsx = this.ax[i] - this.hy[i] * (u * w) + this.hx[i] * nextOff;
            const nsy = this.ay[i] + this.hx[i] * (u * w) + this.hy[i] * nextOff;
            if (!nav || !nav.blocked(nsx, nsy)) this.segOff[baseSeg + s] = nextOff;
          } else {
            this.segContact[baseSeg + s] = 0;
            if (stopped && !cs.enemyNear) {
              // Wing segment seats forward to join the clash line
              const nextOff = Math.min(w * 0.45, this.segOff[baseSeg + s] + f.speed * 0.75 * ms);
              const nsx = this.ax[i] - this.hy[i] * (u * w) + this.hx[i] * nextOff;
              const nsy = this.ay[i] + this.hx[i] * (u * w) + this.hy[i] * nextOff;
              if (!nav || !nav.blocked(nsx, nsy)) this.segOff[baseSeg + s] = nextOff;
            } else if (!stopped) {
              this.segOff[baseSeg + s] *= Math.exp(-ms / 500);
            }
          }
        }
        // Surface tension across lateral segments for smooth battle curves
        for (let s = 0; s < SEGS; s++) {
          const left = this.segOff[baseSeg + (s > 0 ? s - 1 : s)];
          const mid = this.segOff[baseSeg + s];
          const right = this.segOff[baseSeg + (s + 1 < SEGS ? s + 1 : s)];
          this.segTmp[s] = mid * 0.7 + (left + right) * 0.15;
        }
        let meanOff = 0;
        for (let s = 0; s < SEGS; s++) {
          this.segOff[baseSeg + s] = this.segTmp[s];
          meanOff += this.segTmp[s];
        }
        meanOff /= SEGS;
        // Advance/retreat whole anchor gently with victorious/yielding front
        if (stopped && Math.abs(meanOff) > f.gapY0 * 0.25) {
          const shift = meanOff * 0.25;
          const nax = this.ax[i] + this.hx[i] * shift;
          const nay = this.ay[i] + this.hy[i] * shift;
          if (!nav || !nav.blocked(nax, nay)) {
            this.avx[i] = (nax - this.ax[i]) / ms;
            this.avy[i] = (nay - this.ay[i]) / ms;
            this.ax[i] = nax;
            this.ay[i] = nay;
            for (let s = 0; s < SEGS; s++) this.segOff[baseSeg + s] -= shift;
          }
        }
      } else {
        const decay = Math.exp(-ms / 600);
        for (let s = 0; s < SEGS; s++) {
          this.segOff[baseSeg + s] *= decay;
          this.segContact[baseSeg + s] = 0;
        }
      }

      if (stopped || !fl || !nav) continue;

      // Multi-point front direction sampling (-0.35w, 0, +0.35w) for zero sway
      let sumX = 0, sumY = 0, cntD = 0;
      for (const latFrac of [-0.35, 0, 0.35]) {
        const sx = this.ax[i] - this.hy[i] * (latFrac * w);
        const sy = this.ay[i] + this.hx[i] * (latFrac * w);
        if (nav.blocked(sx, sy)) continue;
        const fd = nav.flowAt(fl, sx, sy, dir);
        if (Number.isFinite(fd) && (dir.x || dir.y)) {
          sumX += dir.x;
          sumY += dir.y;
          cntD++;
        }
      }
      if (!cntD) continue;
      let wantX = sumX / cntD, wantY = sumY / cntD;
      const wl = Math.hypot(wantX, wantY);
      if (wl > 1e-6) { wantX /= wl; wantY /= wl; }

      // Align smoothly with clash normal when closing in on enemy line
      if (f.role === 'MELEE' && nearEnemy) {
        this.fluid.clashSample(team, this.ax[i], this.ay[i], cs);
        if (cs.nx || cs.ny) {
          wantX = wantX * 0.5 + cs.nx * 0.5;
          wantY = wantY * 0.5 + cs.ny * 0.5;
          const cl = Math.hypot(wantX, wantY);
          if (cl > 1e-6) { wantX /= cl; wantY /= cl; }
        }
      }

      // Low-pass filter target heading to eliminate 1 Hz flow rebuild jerks
      const hBlend = 1 - Math.exp(-ms / 350);
      this.thx[i] += (wantX - this.thx[i]) * hBlend;
      this.thy[i] += (wantY - this.thy[i]) * hBlend;
      const thl = Math.hypot(this.thx[i], this.thy[i]) || 1;
      this.thx[i] /= thl; this.thy[i] /= thl;

      // Center-pivoted rear-safe wheeling: limit turn by farthest corner (halfW + depth/2)
      const rMax = Math.max(f.gap0, Math.hypot(halfW, depth * 0.5));
      const ang = Math.atan2(this.hx[i] * this.thy[i] - this.hy[i] * this.thx[i], this.hx[i] * this.thx[i] + this.hy[i] * this.thy[i]);
      const most = (f.speed * 0.75 * ms) / rMax;
      const turn = clamp(ang, -most, most);
      if (Math.abs(turn) > 1e-6) {
        const c = Math.cos(turn), s = Math.sin(turn);
        const nhx = this.hx[i] * c - this.hy[i] * s;
        const nhy = this.hx[i] * s + this.hy[i] * c;
        const nhl = Math.hypot(nhx, nhy) || 1;
        const ux = nhx / nhl, uy = nhy / nhl;
        const cx = this.ax[i] - this.hx[i] * (depth * 0.5);
        const cy = this.ay[i] - this.hy[i] * (depth * 0.5);
        const pax = cx + ux * (depth * 0.5);
        const pay = cy + uy * (depth * 0.5);
        if (!nav.blocked(pax, pay)) {
          this.ax[i] = pax;
          this.ay[i] = pay;
        }
        this.hx[i] = ux;
        this.hy[i] = uy;
      }

      const dress = clamp((this.coh[i] - 0.50) / 0.35, 0, 1);
      const wheel = Math.max(0.35, Math.cos(ang));
      const v = f.speed * 0.92 * Math.min(1, nav.pace(this.ax[i], this.ay[i])) * dress * wheel * this.yieldScale[i];
      let moveVx = this.hx[i] * v + this.sepVx[i];
      let moveVy = this.hy[i] * v + this.sepVy[i];
      const mv = Math.hypot(moveVx, moveVy);
      if (mv > f.speed * 1.05 && mv > 1e-9) {
        const k = (f.speed * 1.05) / mv;
        moveVx *= k; moveVy *= k;
      }
      if (mv <= 1e-9) continue;
      let nx = this.ax[i] + moveVx * ms;
      let ny = this.ay[i] + moveVy * ms;
      if (nav.blocked(nx, ny)) {
        nx = this.ax[i] + wantX * v * ms;
        ny = this.ay[i] + wantY * v * ms;
        if (nav.blocked(nx, ny)) continue;
      }
      this.avx[i] = (nx - this.ax[i]) / ms;
      this.avy[i] = (ny - this.ay[i]) / ms;
      this.ax[i] = nx;
      this.ay[i] = ny;
    }
  }

  /** Clear fine grid & deposit all living ground soldiers into fine grid + FluidField. */
  private rebuildGrids(nav: Nav | null) {
    const N = this.n;
    const fineN = this.fineN;
    const fineCols = this.fineCols;
    const fineRows = this.fineRows;
    const invFine = 1 / this.fineCell;
    const fineCnt = this.fineCnt;
    const fineRep = this.fineRep;
    const fineAt = this.fineAt;
    const pTeam = this.pTeam;
    const pAlive = this.pAlive;
    const pFly = this.pFly;
    const pBlk = this.pBlk;
    const rx = this.rx;
    const ry = this.ry;

    for (let i = 0; i < N; i++) {
      const f = fineAt[i];
      if (f >= 0) {
        const k = pTeam[i] * fineN + f;
        fineCnt[k] = 0;
        fineRep[k] = -1;
        fineAt[i] = -1;
      }
    }

    for (let i = 0; i < N; i++) {
      if (!pAlive[i] || pFly[i]) continue;
      const fx = clamp(Math.floor(rx[i] * invFine), 0, fineCols - 1);
      const fy = clamp(Math.floor(ry[i] * invFine), 0, fineRows - 1);
      const fc = fy * fineCols + fx;
      const key = pTeam[i] * fineN + fc;
      if (fineCnt[key] < 65535) fineCnt[key]++;
      if (fineRep[key] < 0) fineRep[key] = i;
      fineAt[i] = fc;
    }

    this.fluid.updateFromArrays(rx, ry, pAlive, pFly, pTeam, pBlk, this.blkWeight, N, this.blkArea);
    this.fluid.solve(nav ? nav.g.kind : null);
  }

  private buildField(t: number, nav: Nav) {
    const { cols, rows, cell, kind } = nav.g;
    const nCells = cols * rows;
    if (this.seeds.length < nCells) this.seeds = new Int32Array(nCells);
    if (this.navCong.length < nCells) this.navCong = new Uint8Array(nCells);
    let n = 0;
    if (this.fluid.stepFactor === 1) {
      const occ = t === 0 ? this.fluid.cnt1 : this.fluid.cnt0;
      for (let c = 0; c < nCells; c++) {
        if (!occ[c]) continue;
        if (kind[c] < 3) this.seeds[n++] = c;
        else {
          const o = nav.openCellNear(((c % cols) + 0.5) * cell, (((c / cols) | 0) + 0.5) * cell);
          if (o >= 0) this.seeds[n++] = o;
        }
      }
    } else {
      const enemy = 1 - t;
      for (let i = 0; i < this.n; i++) {
        if (!this.pAlive[i] || this.pFly[i] || this.pTeam[i] !== enemy) continue;
        const o = nav.openCellNear(this.rx[i], this.ry[i]);
        if (o >= 0) this.seeds[n++] = o;
      }
    }
    if (n === 0) {
      const enemy = 1 - t;
      for (let i = 0; i < this.n; i++) {
        if (!this.pAlive[i] || this.pTeam[i] !== enemy) continue;
        const o = nav.openCellNear(this.rx[i], this.ry[i]);
        if (o >= 0) this.seeds[n++] = o;
      }
    }
    this.fluid.fillNavCongestion(t as 0 | 1, cols, rows, this.navCong);
    this.fields[t] = n > 0 ? nav.seededField(this.seeds, n, this.fields[t], this.navCong) : undefined;
  }

  private snapOut(ps: BattleParticle[], nav: Nav) {
    const { cols, rows, cell } = nav.g;
    const nCells = cols * rows;
    const near = new Int32Array(nCells);
    const q = new Int32Array(nCells);
    for (let t = 0; t < 2; t++) {
      const fl = this.fields[t];
      if (!fl) continue;
      near.fill(-1);
      let h = 0, tl = 0;
      for (let i = 0; i < nCells; i++) {
        if (Number.isFinite(fl.dist[i]) && nav.g.kind[i] < 3) { near[i] = i; q[tl++] = i; }
      }
      while (h < tl) {
        const i = q[h++], x = i % cols, y = (i / cols) | 0;
        for (let k = 0; k < 4; k++) {
          const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0);
          const ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const j = ny * cols + nx;
          if (near[j] >= 0) continue;
          near[j] = near[i];
          q[tl++] = j;
        }
      }
      for (let i = 0; i < this.n; i++) {
        if (!this.pAlive[i] || this.pFly[i] || this.pTeam[i] !== t) continue;
        const cx = Math.floor(this.rx[i] / cell), cy = Math.floor(this.ry[i] / cell);
        if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
        const c = cy * cols + cx;
        if (near[c] === c || near[c] < 0) continue;
        const o = near[c];
        const nx = ((o % cols) + 0.2 + 0.6 * hash(ps[i].id * 3 + 1)) * cell;
        const ny = (((o / cols) | 0) + 0.2 + 0.6 * hash(ps[i].id * 3 + 2)) * cell;
        this.rx[i] = nx; this.ry[i] = ny;
        this.fromX[i] = nx; this.fromY[i] = ny;
        this.vx[i] = 0; this.vy[i] = 0;
        ps[i].x = nx; ps[i].y = ny;
      }
    }
  }

  /** Fast ring search over enemy `fineRep` grid; only called when `fluid.isEnemyNear` is 1. */
  private nearestEnemyFast(enemyTeam: number, x: number, y: number, radius: number): number {
    const fineCols = this.fineCols, fineRows = this.fineRows, fineCell = this.fineCell;
    const base = enemyTeam * this.fineN;
    const cx = clamp(Math.floor(x / fineCell), 0, fineCols - 1);
    const cy = clamp(Math.floor(y / fineCell), 0, fineRows - 1);
    const r = Math.max(1, Math.ceil(radius / fineCell));
    let best = -1, bd = radius * radius;
    const rx = this.rx, ry = this.ry, rep = this.fineRep, alive = this.pAlive;
    for (let ring = 0; ring <= r; ring++) {
      if (best >= 0 && ring > 0 && bd <= ((ring - 1) * fineCell) ** 2) break;
      const y0 = cy - ring, y1 = cy + ring, x0 = cx - ring, x1 = cx + ring;
      for (let yy = Math.max(0, y0); yy <= Math.min(fineRows - 1, y1); yy++) {
        const row = base + yy * fineCols;
        const full = yy === y0 || yy === y1;
        for (let xx = Math.max(0, x0); xx <= Math.min(fineCols - 1, x1); xx++) {
          if (!full && xx !== x0 && xx !== x1) {
            if (x1 < fineCols) xx = x1 - 1;
            else break;
            continue;
          }
          const j = rep[row + xx];
          if (j < 0 || !alive[j]) continue;
          const dx = rx[j] - x, dy = ry[j] - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bd) { bd = d2; best = j; }
        }
      }
    }
    near_d2 = bd;
    return best;
  }

  step(ps: BattleParticle[], forms: Formation[], ms: number, nav: Nav | null) {
    if (ms <= 0) return;
    if (!this.hasTrue) this.initParticles(ps, forms, nav);
    this.syncDeaths(ps);

    if (this.frameSeen) {
      const rem = Math.max(0, this.batchMs - this.sinceBatch);
      for (let i = 0; i < this.n; i++) {
        this.fromX[i] = ps[i].x;
        this.fromY[i] = ps[i].y;
      }
      this.batchMs = rem;
      this.sinceBatch = 0;
      this.frameSeen = false;
    }
    this.batchMs += ms;

    if (nav && !this.snapped) {
      this.rebuildGrids(nav);
      for (let t = 0; t < 2; t++) {
        this.buildField(t, nav);
        this.sinceField[t] = t === 0 ? 0 : FIELD_MS / 2;
      }
      this.snapOut(ps, nav);
      this.snapped = true;
      this.snapShown = true;
    }

    if (nav && MOTION.formed) {
      if (!this.formInit) this.initFormed(forms, nav);
      else this.updateModes(forms, nav, ms);
    }

    for (let left = ms; left > 1e-6; left -= SUBSTEP_MS) {
      this.substep(ps, forms, Math.min(SUBSTEP_MS, left), nav);
    }

    if (this.snapShown) {
      for (let i = 0; i < this.n; i++) {
        if (!this.pAlive[i]) continue;
        this.fromX[i] = this.rx[i];
        this.fromY[i] = this.ry[i];
        ps[i].x = this.rx[i];
        ps[i].y = this.ry[i];
      }
      this.snapShown = false;
    }
  }

  present(ps: BattleParticle[], forms: Formation[], ms: number) {
    if (!this.hasTrue || ms <= 0) return;
    this.frameSeen = true;
    this.sinceBatch += ms;
    const a = this.batchMs > 0 ? Math.min(1, this.sinceBatch / this.batchMs) : 1;
    const rx = this.rx, ry = this.ry, fx = this.fromX, fy = this.fromY, alive = this.pAlive;
    for (let i = 0; i < this.n; i++) {
      if (!alive[i]) continue;
      const p = ps[i];
      p.x = fx[i] + (rx[i] - fx[i]) * a;
      p.y = fy[i] + (ry[i] - fy[i]) * a;
    }
    void forms;
  }

  private substep(ps: BattleParticle[], forms: Formation[], ms: number, nav: Nav | null) {
    this.rebuildGrids(nav);
    if (nav) {
      for (let t = 0; t < 2; t++) {
        this.sinceField[t] += ms;
        if (this.sinceField[t] >= FIELD_MS || !this.fields[t]) {
          this.buildField(t, nav);
          this.sinceField[t] = 0;
        }
      }
    }

    const formedOn = !!nav && MOTION.formed && this.formInit;
    if (formedOn) {
      this.stepAnchors(forms, ms, nav);
      this.leadD.fill(Infinity);
      this.cohIn.fill(0);
      this.cohAll.fill(0);
      this.errSum.fill(0);
      this.cutCount.fill(0);
    }

    this.cmin.fill(0x7fffffff);
    this.csumX.fill(0);
    this.csumY.fill(0);
    this.csumN.fill(0);

    const N = this.n;
    const B = this.B;
    const rx = this.rx, ry = this.ry, vx = this.vx, vy = this.vy;
    const pTeam = this.pTeam, pBlk = this.pBlk, pFly = this.pFly, pAlive = this.pAlive;
    const pPaceK = this.pPaceK, pRunK = this.pRunK, pChargeMult = this.pChargeMult;
    const fineCell = this.fineCell, fineCols = this.fineCols, fineRows = this.fineRows, fineN = this.fineN;
    const fineCnt = this.fineCnt, fineRep = this.fineRep, fineAt = this.fineAt;
    const fluid = this.fluid;
    const invFine = 1 / fineCell;
    const dir = scratchDir;
    const slot = scratchSlot;
    const pg = scratchPg;
    const cs = scratchClash;
    const alphaCrit = 1 - Math.exp(-ms / 180);

    for (let i = 0; i < N; i++) {
      if (!pAlive[i]) continue;
      const b = pBlk[i];
      const f = forms[b];
      const px = rx[i], py = ry[i];
      const pace = f.speed * pPaceK[i];
      let wx = 0, wy = 0;
      let allowedSpeed = pace * 1.12;
      let isFormedSlot = false;
      let isStanding = false;

      if (pFly[i] || !f.real) {
        slotPosition(f, ps[i].slot, slot);
        const tx = slot.x + ps[i].jx * 0.3 - px;
        const ty = slot.y + ps[i].jy * 0.3 - py;
        const d = Math.hypot(tx, ty);
        allowedSpeed = f.speed * 1.5;
        if (d > 1e-6) {
          const v = Math.min(allowedSpeed, d / 300);
          wx = (tx / d) * v;
          wy = (ty / d) * v;
        }
      } else if (f.state === 'ROUTING') {
        const t = pTeam[i];
        const fl = this.fields[t];
        if (nav && fl && Number.isFinite(nav.flowAt(fl, px, py, dir)) && (dir.x || dir.y)) {
          wx = -dir.x; wy = -dir.y;
        } else {
          wx = -f.fx; wy = -f.fy;
        }
        const run = Math.min(f.speed * 1.55, f.speed * 1.35 * pRunK[i]);
        allowedSpeed = f.speed * 1.55;
        wx *= run; wy *= run;
      } else {
        const t = pTeam[i] as 0 | 1;
        const hold = Math.max(f.contactPx, f.gap0 * HOLD);
        const fl0 = this.fields[t];
        const shooterInRange = f.role !== 'MELEE' && f.state === 'HOLDING';
        const formedBlock = formedOn && this.formed[b];

        // Skip expensive nav.flowAt for formed blocks (only needed for loose blocks & cut-off men)
        let fd = 0;
        if (!formedBlock) {
          fd = nav && fl0 ? nav.flowAt(fl0, px, py, dir) : 0;
          if (formedOn && Number.isFinite(fd) && fd < this.leadD[b]) {
            this.leadD[b] = fd;
            this.leadX[b] = px;
            this.leadY[b] = py;
          }
        }

        const enemyNear = fluid.isEnemyNear(t, px, py);
        let near = -1;
        if (!shooterInRange && (enemyNear || !nav || !fl0)) {
          near = this.nearestEnemyFast(1 - t, px, py, hold * CLOSE_IN);
          if (near >= 0) {
            const kb = pBlk[near];
            const d = Math.sqrt(near_d2);
            const d16 = Math.round(d * 16);
            const ci = b * B + kb;
            if (d16 < this.cmin[ci]) this.cmin[ci] = d16;
            if (d <= hold * 1.5) {
              this.csumX[ci] += (px + rx[near]) * 0.5;
              this.csumY[ci] += (py + ry[near]) * 0.5;
              this.csumN[ci]++;
            }
          }
        }

        const fighting = !shooterInRange && near >= 0 && near_d2 < (hold * CLOSE_IN) ** 2 && !(formedBlock && pFly[near]);
        const rank = formedBlock && this.files[b] > 0 ? Math.floor(this.fslot[i] / this.files[b]) : 99;
        const formedFrontFight = formedBlock && fighting && rank <= 1;

        if (!formedBlock || formedFrontFight) {
          fluid.clashSample(t, px, py, cs);
          fluid.pressureGrad(t, px, py, pg);
        }

        if (formedBlock && !formedFrontFight) {
          isFormedSlot = true;
          this.slotOf(f, b, this.fslot[i], slot);
          const ex = slot.x - px, ey = slot.y - py;
          const d = Math.hypot(ex, ey);
          const g = Math.max(f.gap0, f.gapY0);
          this.cohAll[b]++;
          this.errSum[b] += d / g;
          if (d < g * IN_PLACE) this.cohIn[b]++;

          if (nav && d > g * 4) {
            const c3 = Math.min(1, (nav.g.cell * 2) / Math.max(d, 1e-6));
            this.cutOff[i] = nav.blocked(px + ex * c3, py + ey * c3) || nav.blocked(px + ex * 0.5, py + ey * 0.5) ? 1 : 0;
          } else {
            this.cutOff[i] = 0;
          }
          const gf = this.cutOff[i] ? this.gather[b] : undefined;
          if (this.cutOff[i]) this.cutCount[b]++;
          let gd = Infinity;
          if (gf && nav) gd = nav.flowAt(gf, px, py, gdir);
          if (this.cutOff[i] && nav) {
            if (!Number.isFinite(gd) && fl0) fd = nav.flowAt(fl0, px, py, dir);
            if ((Number.isFinite(gd) && (gdir.x || gdir.y)) || (fl0 && Number.isFinite(fd) && (dir.x || dir.y))) {
              const u = Number.isFinite(gd) && (gdir.x || gdir.y) ? gdir : dir;
              const v = pace * Math.min(1.1, nav.pace(px, py));
              wx = this.avx[b] + u.x * v;
              wy = this.avy[b] + u.y * v;
            } else {
              const vErr = Math.min(pace * 1.12, d / Math.max(ms, 220));
              wx = this.avx[b] + (d > 1e-6 ? (ex / d) * vErr : 0);
              wy = this.avy[b] + (d > 1e-6 ? (ey / d) * vErr : 0);
            }
            allowedSpeed = pace * 1.12;
          } else {
            const anchorSpd = Math.hypot(this.avx[b], this.avy[b]);
            if (d < 0.08 * g && anchorSpd < 1e-5) {
              wx = 0; wy = 0;
              isStanding = true;
            } else {
              const vErr = Math.min(pace * 1.12, d / Math.max(ms, 220));
              wx = this.avx[b] + (d > 1e-6 ? (ex / d) * vErr : 0);
              wy = this.avy[b] + (d > 1e-6 ? (ey / d) * vErr : 0);
            }
            allowedSpeed = pace * 1.12;
          }
        } else if (shooterInRange) {
          isStanding = true;
          allowedSpeed = pace * 0.8;
          const ownRho = t === 0 ? fluid.rho0 : fluid.rho1;
          const fcx = clamp(Math.floor(px / fluid.cell), 0, fluid.cols - 1);
          const fcy = clamp(Math.floor(py / fluid.cell), 0, fluid.rows - 1);
          if (ownRho[fcy * fluid.cols + fcx] > 1.2) {
            wx = pg.x * pace * 0.4;
            wy = pg.y * pace * 0.4;
          }
        } else if (fighting) {
          // Melee duel / fluid clash line
          allowedSpeed = pace * 1.15;
          if (near_d2 > hold * hold) {
            const d = Math.sqrt(near_d2);
            const qx = rx[near], qy = ry[near];
            if (formedFrontFight) {
              // Front rank lunges toward enemy while preserving lateral file line
              wx = ((qx - px) / d) * pace * 1.05;
              wy = ((qy - py) / d) * pace * 1.05;
            } else {
              const charging = f.role === 'MELEE' && near_d2 < f.chargePx * f.chargePx;
              const mult = charging ? pChargeMult[i] : 1.10;
              allowedSpeed = pace * mult;
              wx = ((qx - px) / d) * pace * mult + pg.x * pace * 0.75;
              wy = ((qy - py) / d) * pace * mult + pg.y * pace * 0.75;
            }
          } else {
            // Locked at arm's length: continuum fluid push-pull along clash normal
            const nx = cs.nx || (formedBlock ? this.hx[b] : f.fx);
            const ny = cs.ny || (formedBlock ? this.hy[b] : f.fy);
            const pushK = cs.adv > 0.52 ? Math.min(0.95, cs.adv * 1.25) : clamp(cs.adv * 1.10, -0.55, 0.80);
            wx = nx * pushK * pace;
            wy = ny * pushK * pace;
            if (!formedBlock) {
              wx += pg.x * pace * 0.85;
              wy += pg.y * pace * 0.85;
            }
          }
        } else {
          // Loose advancing in street or open field
          const navPace = nav ? nav.pace(px, py) : 1;
          const charging = f.role === 'MELEE' && f.contact < f.chargePx;
          allowedSpeed = pace * (charging ? pChargeMult[i] : Math.min(1.15, navPace * 1.10));
          if (nav && fl0 && Number.isFinite(fd) && (dir.x || dir.y)) {
            const v = pace * navPace * (charging ? pChargeMult[i] * 0.85 : 1.0);
            wx = dir.x * v;
            wy = dir.y * v;
          } else if (near >= 0) {
            const d = Math.sqrt(near_d2) || 1;
            wx = ((rx[near] - px) / d) * pace;
            wy = ((ry[near] - py) / d) * pace;
          }
          // Hydrostatic spreading fills streets wall-to-wall & fans rear men laterally along clash line
          wx += pg.x * pace * 0.90;
          wy += pg.y * pace * 0.90;
          if (cs.clash > 0.02 && (cs.nx || cs.ny)) {
            const tx = -cs.ny, ty = cs.nx;
            const proj = pg.x * tx + pg.y * ty;
            wx += tx * proj * pace * 0.45;
            wy += ty * proj * pace * 0.45;
          }
        }

        // Fine-cell overlap nudge (per-unit spacing; loose large units like cavalry also check 4 neighbor cells)
        const fc = fineAt[i];
        if (fc >= 0 && !isStanding) {
          const fkey = t * fineN + fc;
          const unitGap = f.gap0;
          if (fineCnt[fkey] >= 2) {
            const rep = fineRep[fkey];
            if (rep >= 0 && rep !== i) {
              const ddx = px - rx[rep], ddy = py - ry[rep];
              const d2 = ddx * ddx + ddy * ddy;
              const repGap = Math.max(unitGap, forms[pBlk[rep]].gap0);
              const minR = isFormedSlot && pBlk[rep] === b ? unitGap * 0.45 : repGap * 0.78;
              if (d2 < minR * minR) {
                if (d2 > 1e-8) {
                  const d = Math.sqrt(d2);
                  const push = ((minR - d) / minR) * pace * 0.85;
                  wx += (ddx / d) * push;
                  wy += (ddy / d) * push;
                } else {
                  const a2 = hash(i * 31 + rep) * Math.PI * 2;
                  wx += Math.cos(a2) * pace * 0.7;
                  wy += Math.sin(a2) * pace * 0.7;
                }
              }
            }
          }
          if (!isFormedSlot && unitGap > fineCell) {
            const fcx = fc % fineCols;
            const fcy = (fc / fineCols) | 0;
            const baseT = t * fineN;
            for (let dirK = 0; dirK < 4; dirK++) {
              const nx = fcx + (dirK === 0 ? 1 : dirK === 1 ? -1 : 0);
              const ny = fcy + (dirK === 2 ? 1 : dirK === 3 ? -1 : 0);
              if (nx < 0 || ny < 0 || nx >= fineCols || ny >= fineRows) continue;
              const rep = fineRep[baseT + ny * fineCols + nx];
              if (rep < 0 || rep === i) continue;
              const ddx = px - rx[rep], ddy = py - ry[rep];
              const d2 = ddx * ddx + ddy * ddy;
              const minR = Math.max(unitGap, forms[pBlk[rep]].gap0) * 0.78;
              if (d2 > 1e-8 && d2 < minR * minR) {
                const d = Math.sqrt(d2);
                const push = ((minR - d) / minR) * pace * 0.85;
                wx += (ddx / d) * push;
                wy += (ddy / d) * push;
              }
            }
          }
        } else {
          void invFine;
        }
      }

      const wl = Math.hypot(wx, wy);
      if (wl > allowedSpeed && wl > 1e-9) {
        wx *= allowedSpeed / wl;
        wy *= allowedSpeed / wl;
      }

      let cvx = vx[i], cvy = vy[i];
      if (isStanding && wl < 1e-6) {
        cvx *= 0.25;
        cvy *= 0.25;
        if (cvx * cvx + cvy * cvy < 1e-8) { cvx = 0; cvy = 0; }
      } else if (isFormedSlot) {
        // Critically damped tracking eliminates slot bobbing
        cvx += (wx - cvx) * alphaCrit;
        cvy += (wy - cvy) * alphaCrit;
      } else {
        let ax = wx - cvx, ay = wy - cvy;
        const al = Math.hypot(ax, ay);
        const amax = (allowedSpeed / 320) * ms;
        if (al > amax && al > 1e-9) { ax *= amax / al; ay *= amax / al; }
        cvx += ax; cvy += ay;
      }

      const vl = Math.hypot(cvx, cvy);
      if (vl > allowedSpeed && vl > 1e-9) {
        cvx *= allowedSpeed / vl;
        cvy *= allowedSpeed / vl;
      }

      let nx = px + cvx * ms;
      let ny = py + cvy * ms;
      if (nav && !pFly[i] && nav.blocked(nx, ny)) {
        if (!nav.blocked(nx, py)) { ny = py; cvy *= 0.3; }
        else if (!nav.blocked(px, ny)) { nx = px; cvx *= 0.3; }
        else { nx = px; ny = py; cvx *= 0.2; cvy *= 0.2; }
      }

      // Hard post-integration displacement clamp: mathematically guarantees 0% over-speed
      const mdx = nx - px, mdy = ny - py;
      const md = Math.hypot(mdx, mdy);
      const hardMax = allowedSpeed * ms;
      if (md > hardMax && md > 1e-9) {
        nx = px + (mdx / md) * hardMax;
        ny = py + (mdy / md) * hardMax;
      }

      rx[i] = nx; ry[i] = ny;
      vx[i] = cvx; vy[i] = cvy;
    }

    if (formedOn) {
      for (let b = 0; b < B; b++) {
        if (this.cohAll[b]) this.coh[b] = this.cohIn[b] / this.cohAll[b];
      }
    }
  }

  /**
   * Measure each real block on foot using O(N) 64-bin quantile histograms (zero allocations / no N log N sorts).
   */
  syncBlocks(ps: BattleParticle[], forms: Formation[], targets: Int32Array) {
    if (!this.hasTrue) return;
    void ps;
    const B = this.B;
    this.gapCache.clear();

    this.cx.fill(0);
    this.cy.fill(0);
    this.blkCnt.fill(0);
    this.bx0.fill(Infinity);
    this.by0.fill(Infinity);
    this.bx1.fill(-Infinity);
    this.by1.fill(-Infinity);

    const N = this.n;
    const rx = this.rx, ry = this.ry, pAlive = this.pAlive, pBlk = this.pBlk;
    for (let i = 0; i < N; i++) {
      if (!pAlive[i]) continue;
      const b = pBlk[i];
      const x = rx[i], y = ry[i];
      this.cx[b] += x;
      this.cy[b] += y;
      this.blkCnt[b]++;
      if (x < this.bx0[b]) this.bx0[b] = x;
      if (y < this.by0[b]) this.by0[b] = y;
      if (x > this.bx1[b]) this.bx1[b] = x;
      if (y > this.by1[b]) this.by1[b] = y;
    }

    for (let i = 0; i < B; i++) {
      const c = this.blkCnt[i];
      if (c > 0) { this.cx[i] /= c; this.cy[i] /= c; }
      const f = forms[i];
      this.measured[i] = f.real && !f.isFlying && c > 0 ? 1 : 0;
    }

    for (let i = 0; i < B; i++) {
      if (!this.measured[i]) continue;
      const f = forms[i];
      if (MOTION.formed && this.formed[i]) {
        // Sync facing with anchor heading so rules outline matches formed rectangle
        f.fx = this.hx[i];
        f.fy = this.hy[i];
        continue;
      }
      const t = targets[i];
      if (t >= 0 && this.blkCnt[t] > 0) {
        const dx = this.cx[t] - this.cx[i], dy = this.cy[t] - this.cy[i];
        const l = Math.hypot(dx, dy);
        if (l > f.gap0) {
          const want = Math.atan2(dy / l, dx / l), have = Math.atan2(f.fy, f.fx);
          let d = want - have;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          const a = have + clamp(d, -TURN_PER_TICK, TURN_PER_TICK);
          f.fx = Math.cos(a); f.fy = Math.sin(a);
        }
      }
    }

    // 64-bin quantile histograms along and across each block's facing
    const hFMin = this.hFMin, hFMax = this.hFMax;
    const hSMin = this.hSMin, hSMax = this.hSMax;
    for (let i = 0; i < B; i++) {
      if (!this.measured[i]) continue;
      const f = forms[i];
      const ux = f.fx, uy = f.fy;
      let f0 = Infinity, f1 = -Infinity, s0 = Infinity, s1 = -Infinity;
      const x0 = this.bx0[i], y0 = this.by0[i], x1 = this.bx1[i], y1 = this.by1[i];
      for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
        const a = x * ux + y * uy, s = -x * uy + y * ux;
        if (a < f0) f0 = a; if (a > f1) f1 = a;
        if (s < s0) s0 = s; if (s > s1) s1 = s;
      }
      hFMin[i] = f0; hFMax[i] = Math.max(f0 + 1e-6, f1);
      hSMin[i] = s0; hSMax[i] = Math.max(s0 + 1e-6, s1);
    }

    this.histF.fill(0);
    this.histS.fill(0);
    for (let i = 0; i < N; i++) {
      if (!pAlive[i]) continue;
      const b = pBlk[i];
      if (!this.measured[b]) continue;
      const f = forms[b];
      const x = rx[i], y = ry[i];
      const along = x * f.fx + y * f.fy;
      const side = -x * f.fy + y * f.fx;
      const bf = clamp(Math.floor(((along - hFMin[b]) / (hFMax[b] - hFMin[b])) * (HIST_BINS - 1)), 0, HIST_BINS - 1);
      const bs = clamp(Math.floor(((side - hSMin[b]) / (hSMax[b] - hSMin[b])) * (HIST_BINS - 1)), 0, HIST_BINS - 1);
      this.histF[b * HIST_BINS + bf]++;
      this.histS[b * HIST_BINS + bs]++;
    }

    const qVal = (hist: Int32Array, base: number, lo: number, hi: number, c: number, frac: number) => {
      const target = Math.floor(c * frac);
      let acc = 0;
      for (let k = 0; k < HIST_BINS; k++) {
        acc += hist[base + k];
        if (acc > target) return lo + ((k + 0.5) / HIST_BINS) * (hi - lo);
      }
      return hi;
    };

    for (let i = 0; i < B; i++) {
      if (!this.measured[i]) continue;
      const f = forms[i];
      const c = this.blkCnt[i];
      const base = i * HIST_BINS;
      const a5 = qVal(this.histF, base, hFMin[i], hFMax[i], c, 0.05);
      const a95 = qVal(this.histF, base, hFMin[i], hFMax[i], c, 0.95);
      const s5 = qVal(this.histS, base, hSMin[i], hSMax[i], c, 0.05);
      const s95 = qVal(this.histS, base, hSMin[i], hSMax[i], c, 0.95);
      const cxProj = this.cx[i] * f.fx + this.cy[i] * f.fy;
      const cyProj = -this.cx[i] * f.fy + this.cy[i] * f.fx;
      const w = Math.max(f.gap0, s95 - s5 + f.gap0);
      const d = Math.max(f.gapY0, a95 - a5 + f.gapY0);
      const dFront = a95 - cxProj;
      const mid = (s5 + s95) * 0.5 - cyProj;
      f.x = this.cx[i] + f.fx * (dFront + f.gapY0 * 0.5) - f.fy * mid;
      f.y = this.cy[i] + f.fy * (dFront + f.gapY0 * 0.5) + f.fx * mid;
      this.shapeW[i] = w;
      this.shapeD[i] = d;
    }

    this.everMeasured = true;
    this.snapShown = false;
  }

  /**
   * O(1) gap between two measured blocks: exact nearest-man distance when melee scans recorded
   * a contact this tick, else strided 32x32 living-member distance (immune to L-shaped AABB overlap).
   */
  menGap(ps: BattleParticle[], i: number, j: number, mid?: { x: number; y: number }): number {
    void ps;
    const key = i < j ? i * 4096 + j : j * 4096 + i;
    let c = this.gapCache.get(key);
    if (!c) {
      const B = this.B;
      const c1 = this.cmin[i * B + j];
      const c2 = this.cmin[j * B + i];
      const best16 = Math.min(c1, c2);
      if (best16 < 0x7fffffff) {
        const ci = c1 <= c2 ? i * B + j : j * B + i;
        const cnt = this.csumN[ci];
        c = {
          d: best16 / 16,
          x: cnt > 0 ? this.csumX[ci] / cnt : (this.cx[i] + this.cx[j]) * 0.5,
          y: cnt > 0 ? this.csumY[ci] / cnt : (this.cy[i] + this.cy[j]) * 0.5,
        };
      } else if (this.blkCnt[i] > 0 && this.blkCnt[j] > 0) {
        const mi = this.blkMembers[i];
        const mj = this.blkMembers[j];
        const si = Math.max(1, Math.floor(mi.length / 32));
        const sj = Math.max(1, Math.floor(mj.length / 32));
        const rx = this.rx, ry = this.ry, alive = this.pAlive;
        let best = Infinity, bi = -1, bj = -1;
        for (let a = 0; a < mi.length; a += si) {
          const pa = mi[a];
          if (!alive[pa]) continue;
          const ax = rx[pa], ay = ry[pa];
          for (let b = 0; b < mj.length; b += sj) {
            const pb = mj[b];
            if (!alive[pb]) continue;
            const dx = ax - rx[pb], dy = ay - ry[pb];
            const d2 = dx * dx + dy * dy;
            if (d2 < best) { best = d2; bi = pa; bj = pb; }
          }
        }
        c = bi < 0
          ? { d: Infinity, x: 0, y: 0 }
          : { d: Math.sqrt(best), x: (rx[bi] + rx[bj]) * 0.5, y: (ry[bi] + ry[bj]) * 0.5 };
      } else {
        c = { d: Infinity, x: 0, y: 0 };
      }
      this.gapCache.set(key, c);
    }
    if (mid) { mid.x = c.x; mid.y = c.y; }
    return c.d;
  }
}

let near_d2 = Infinity;
const scratchDir = { x: 0, y: 0 };
const scratchSlot = { x: 0, y: 0 };
const gdir = { x: 0, y: 0 };
const scratchPg = { x: 0, y: 0 };
const scratchClash: ClashSample = { clash: 0, adv: 0, nx: 0, ny: 0, enemyNear: 0 };
