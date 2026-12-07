import type { Formation } from './formations';
import { slotPosition } from './formations';
import { Nav } from './nav';
import { emptyGround } from './ground';
import { deathWatch, type StackVisual } from './deaths';
import type { BattleParticle } from './types';
import { reachOf } from './rules';
import { REACH_BASE_M } from './movement';
import { ACC, addAcc, BINS, EMPTY, kClear, kDeposit, kWalk, ST_ADV, ST_ENG, ST_HOLD, ST_ROUT, type SwarmState } from './swarmKernel';
import { SwarmPool } from './swarmPool';
import { FluidField } from './fluidField';
import { GPU_MAX_BLOCKS, SwarmGpu, type GpuBlockInputs, type GpuDrawBuffers } from './swarmGpu';

/**
 * Mass free walk (trial, behind `motion=swarm`; lib/battle/motion.ts). The free walk Boris approved on 2026-12-06
 * (lib/battle/flowCrowd.ts, `motion=flow`), rebuilt for 500,000 a side with every man drawn ("no reduction in amount of
 * drawn units allowed, must be working on 500k versus 500k"; "make it work 1000x faster").
 *
 * Measured on the old engine, 500k vs 500k (975,250 men), one rules tick: 3.5-5.1 s open ground, 4.1-6.1 s Old Town.
 * Where it went: keeping men apart (1.4-2.2 s, one record at a time), the range check between blocks (1.2 s: every pair
 * of blocks read all men), the block outline (0.3 s: every man sorted), copying positions in and out of records.
 *
 * What changed (zombie game techniques, Vault "Zombies Aren't Real - how 500k dots are drawn and moved"):
 *  - every man lives in flat arrays (lib/battle/swarmKernel.ts), the soldier records are only written for drawing;
 *  - keeping apart is a push down the head-count of a grid (no neighbour lists), arm's length is measured to the
 *    nearest foe found through the foe's grid;
 *  - the route maps grow from the cells the foe stands in, not from every man;
 *  - the block outline comes from counts in bins, not from sorting;
 *  - the gap between two blocks: the shortest contact the men themselves found this tick, else a 4 m grid of which block
 *    stands where (distance spread out from one block, read where the other stands);
 *  - who dies is decided in the rules tick (applyDeaths), the same whether the battle is watched or auto-resolved;
 *  - the work is split over every CPU core when the browser allows shared memory (lib/battle/swarmPool.ts), with the
 *    same result as on one.
 * Switch `far=4`: men with no foe within 250 m step every 4th tick (4 ticks of walk at once), as the zombie game does;
 * their dots glide over the 4 ticks. Off by default.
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
const TURN_PER_TICK = 0.15;
/** Coarse grid, m. */
const COARSE_M = 4;
const MAX_PACE = 2.2;

export interface SwarmOptions {
  /** Far men step every 4th tick (switch `far=4`). */
  lod: boolean;
  /** Threads to use (1 = this thread only). */
  threads: number;
}

export class SwarmCrowd {
  readonly isSwarm = true;
  shapeW = new Float64Array(0);
  shapeD = new Float64Array(0);
  measured = new Uint8Array(0);
  driven = false;
  everMeasured = false;
  /** Time spent per part, ms (bench readout). */
  readonly timing = { walk: 0, book: 0, fields: 0, gaps: 0, deaths: 0, present: 0, frames: 0, ticks: 0 };

  private S!: SwarmState;
  private pool: SwarmPool | null = null;
  private opts: SwarmOptions;
  private width = 0;
  private height = 0;
  private mPerPx = 1;
  private inited = false;
  private tick = 0;
  private sinceField = [FIELD_MS, FIELD_MS / 2];
  private fieldNav: Nav | null = null;
  private seeds = new Int32Array(0);
  private slottedList = new Int32Array(0);
  /** Living men of each block (for deaths): members[b] and where each man sits in his list. */
  private members: Int32Array[] = [];
  private memberCount = new Int32Array(0);
  private memberPos = new Int32Array(0);
  private cx = new Float64Array(0);
  private cy = new Float64Array(0);
  private bx0 = new Float64Array(0);
  private by0 = new Float64Array(0);
  private bx1 = new Float64Array(0);
  private by1 = new Float64Array(0);
  private cnt = new Float64Array(0);
  private gapCache = new Map<number, { d: number; x: number; y: number }>();
  private dtCache = new Map<number, { x0: number; y0: number; w: number; h: number; d: Float32Array }>();
  private maxReachPx = 0;
  private sinceTick = 0;
  private gapGen = 0;
  private fluid = new FluidField();
  private pendingWeights: Float32Array | null = null;
  private navCong = new Uint8Array(0);
  private fluidReady = false;
  private lastNavVersion = -1;
  private tier4 = new Int32Array(0);
  private tier3 = new Int32Array(0);
  private tier2 = new Int32Array(0);
  private tier1 = new Int32Array(0);
  private shootersReady = new Int32Array(0);
  private ringBuf = new Int32Array(0);
  private ringCnt = new Int32Array(64);
  private ringOff = new Int32Array(64);
  private ringCur = new Int32Array(64);
  private gl: WebGL2RenderingContext | null = null;
  private gpu: SwarmGpu | null = null;
  private gpuFailed = false;
  private deferReadback = false;
  private navWorker: Worker | null = null;
  private navWorkerBusy: [boolean, boolean] = [false, false];
  private navJobId: [number, number] = [0, 0];
  private gpuBlocks: GpuBlockInputs | null = null;
  private gpuSlot = new Int32Array(0);
  private gpuJx = new Float32Array(0);
  private gpuJy = new Float32Array(0);
  private lastForms: Formation[] = [];

  constructor(opts: SwarmOptions) {
    this.opts = opts;
  }

  /** Supply live block combat strength+morale weights for fluid push-pull. */
  setBlockWeights(weights: Float32Array) {
    this.pendingWeights = weights;
    if (!this.inited) return;
    const bw = this.S.bWeight16;
    const len = Math.min(bw.length, weights.length);
    for (let k = 0; k < len; k++) bw[k] = Math.max(1, Math.round(weights[k] * 16));
  }

  fluidStats() { return this.fluid.stats(); }

  /** Field metres per px and the battle's ground (set by lib/battle/live.ts before the first tick). */
  setScale(mPerPx: number, nav: Nav | null) {
    this.mPerPx = mPerPx;
    this.fieldNav = nav;
    if (this.S) this.S.mPerPx = mPerPx;
  }

  configure(width: number, height: number, formations: Formation[], particleCount: number) {
    this.width = width; this.height = height;
    this.pool?.dispose();
    this.pool = null;
    this.gpu?.dispose();
    this.gpu = null;
    this.gpuFailed = false;
    this.navWorker?.terminate();
    this.navWorker = null;
    this.navWorkerBusy = [false, false];
    this.navJobId = [0, 0];
    this.gpuBlocks = null;
    const B = formations.length;
    this.shapeW = new Float64Array(B);
    this.shapeD = new Float64Array(B);
    this.measured = new Uint8Array(B);
    this.inited = false;
    this.everMeasured = false;
    this.driven = false;
    this.fluidReady = false;
    this.lastNavVersion = -1;
    this.tick = 0;
    this.sinceField = [FIELD_MS, FIELD_MS / 2];
    this.gapCache.clear();
    void particleCount;
  }

  /** Threads to use from the first step on (the headless bench; the game asks lib/battle/crowd.ts). */
  setThreads(n: number) { if (!this.inited) this.opts.threads = n; }

  /** Threads actually in use. */
  get threads() { return this.pool ? this.pool.size : 1; }

  /** Worker threads started and waiting (bench readout). */
  get workersReady() { return this.pool ? this.pool.ready : 0; }

  /** True when multi-thread worker pool is ready (or single-threaded). */
  get poolReady() { return !this.pool || this.pool.ready >= this.pool.size - 1; }

  /** True when WebGL2 GPU simulation is active. */
  get gpuActive(): boolean { return this.gpu !== null; }

  /** Current GPU draw buffers when GPU simulation is active. */
  get gpuDrawBuffers(): GpuDrawBuffers | null { return this.gpu ? this.gpu.drawBuffers : null; }

  /** Attach WebGL2 context from MapLibre custom layer to upgrade simulation onto GPU. */
  attachGl(gl: WebGL2RenderingContext) {
    if (this.gl === gl && (this.gpu || this.gpuFailed)) return;
    this.gl = gl;
    if (this.inited && !this.gpu && !this.gpuFailed) this.tryInitGpu(this.lastForms);
  }

  setDeferReadback(defer: boolean) {
    this.deferReadback = defer;
  }

  private tryInitGpu(forms: Formation[]) {
    if (!this.gl || !this.inited || this.gpu || this.gpuFailed) return;
    const S = this.S;
    if (S.B > GPU_MAX_BLOCKS || S.n <= 0) { this.gpuFailed = true; return; }
    const fluidKind = this.fluid.kindGrid ?? new Uint8Array(S.fluidN);
    const gpu = SwarmGpu.create(this.gl, {
      n: S.n,
      B: S.B,
      width: this.width,
      height: this.height,
      mPerPx: this.mPerPx,
      x: S.x[S.cur],
      y: S.y[S.cur],
      vx: S.vx[S.cur],
      vy: S.vy[S.cur],
      team: S.team,
      alive: S.alive,
      slotted: S.slotted,
      flying: S.flying,
      blk: S.blk,
      paceK: S.paceK,
      runK: S.runK,
      slot: this.gpuSlot,
      jx: this.gpuJx,
      jy: this.gpuJy,
      colors: this.colors,
      fineCell: S.fineCell,
      fineCols: S.fineCols,
      fineRows: S.fineRows,
      navCell: S.navCell,
      navCols: S.navCols,
      navRows: S.navRows,
      navKind: S.kind,
      fluidCell: S.fluidCell,
      fluidCols: S.fluidCols,
      fluidRows: S.fluidRows,
      fluidShift: S.fluidShift,
      fluidKind,
      fluidCellCap: this.fluid.cellCapacity,
      fDist: S.fDist,
      fDx: S.fDx,
      fDy: S.fDy,
    });
    if (!gpu) { this.gpuFailed = true; return; }
    this.gpu = gpu;
    this.pool?.dispose();
    this.pool = null;
    this.gpuSlot = new Int32Array(0);
    this.gpuJx = new Float32Array(0);
    this.gpuJy = new Float32Array(0);
    const B = S.B;
    this.gpuBlocks = {
      speed: new Float64Array(B),
      hold: new Float64Array(B),
      reach: new Float64Array(B),
      state: new Uint8Array(B),
      fx: new Float64Array(B),
      fy: new Float64Array(B),
      shooter: new Uint8Array(B),
      gap: new Float64Array(B),
      area: new Float32Array(B),
      weight: new Float32Array(B),
      anchorX: new Float64Array(B),
      anchorY: new Float64Array(B),
      files: new Int32Array(B),
      gapY: new Float64Array(B),
      prevCx: new Float64Array(B),
      prevCy: new Float64Array(B),
      killP4: new Float32Array(B),
      killP3: new Float32Array(B),
      killP2: new Float32Array(B),
      killP1: new Float32Array(B),
      killP0: new Float32Array(B),
      meanWeight: 1,
    };
    if (typeof Worker !== 'undefined') {
      try {
        const nw = new Worker(new URL('./navWorker.ts', import.meta.url), { type: 'module' });
        const g = this.fieldNav!.g;
        nw.onmessage = (ev: MessageEvent) => {
          const m = ev.data;
          if (!m || m.type !== 'field' || !this.gpu) return;
          const t = m.team as 0 | 1;
          if (m.jobId === this.navJobId[t]) {
            this.gpu.uploadRoute(t, m.rgba as Float32Array);
            this.S.fieldOk[t] = 1;
          }
          this.navWorkerBusy[t] = false;
        };
        nw.postMessage({ type: 'init', cols: g.cols, rows: g.rows, cell: g.cell, kind: g.kind.slice() });
        this.navWorker = nw;
      } catch {
        this.navWorker = null;
      }
    }
    void forms;
    console.info('[SwarmGpu] active:', S.n, 'soldiers,', gpu.fineCols + 'x' + gpu.fineRows, 'fine grid');
  }

  /** Pre-initialize flat arrays and spin up workers before the first step. */
  prepare(ps: BattleParticle[], forms: Formation[], nav: Nav | null) {
    if (!this.inited) this.init(ps, forms, nav);
  }

  private init(ps: BattleParticle[], forms: Formation[], nav: Nav | null) {
    this.initInternal(ps, forms, nav, false);
  }

  private initInternal(ps: BattleParticle[], forms: Formation[], nav: Nav | null, forceCpu: boolean) {
    const n = ps.length, B = forms.length;
    const gpuCandidate = !forceCpu && this.gl !== null && B <= GPU_MAX_BLOCKS && n > 0;
    const W = gpuCandidate ? 1 : Math.max(1, this.opts.threads);
    let gap = Infinity;
    for (const f of forms) if (!f.isFlying && f.live > 0) gap = Math.min(gap, f.gap0);
    if (!Number.isFinite(gap)) gap = 4;
    // One cell about a man's spacing (0.9 x), so one man per cell is a flat crowd (no push).
    const fineCell = Math.max(0.05, gap * 0.9);
    const fineCols = Math.ceil(this.width / fineCell) + 2, fineRows = Math.ceil(this.height / fineCell) + 2;
    const coarseCell = Math.max(fineCell * 2, COARSE_M / this.mPerPx);
    const coarseCols = Math.ceil(this.width / coarseCell) + 2, coarseRows = Math.ceil(this.height / coarseCell) + 2;
    // No ground: an empty map the size of the field, so the route maps still lead the men to the foe.
    const navObj = nav ?? new Nav(emptyGround(Math.ceil(this.width / (3 / this.mPerPx)) + 1, Math.ceil(this.height / (3 / this.mPerPx)) + 1, 3 / this.mPerPx));
    this.fieldNav = navObj;
    this.lastNavVersion = navObj.version;
    const g = navObj.g;
    this.fluid.configure(this.width, this.height, navObj, gap);
    const fluidCols = this.fluid.cols, fluidRows = this.fluid.rows, fluidCell = this.fluid.cell, fluidN = this.fluid.n;
    const fluidShift = this.fluid.stepFactor === 2 ? 1 : 0;
    const navN = g.cols * g.rows, fineN = fineCols * fineRows, coarseN = coarseCols * coarseRows;
    const shared = !gpuCandidate && this.opts.threads > 1 && typeof SharedArrayBuffer !== 'undefined';
    // Exactly `len` long (lib/battle/nav.ts seededField only reuses an array of the grid's exact length).
    const mk = <T extends Float32Array | Float64Array | Int32Array | Uint8Array | Uint16Array>(C: { new(b: ArrayBufferLike, o: number, l: number): T; BYTES_PER_ELEMENT: number }, len: number): T => {
      const bytes = Math.max(8, Math.ceil((len * C.BYTES_PER_ELEMENT) / 8) * 8);
      return new C(shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes), 0, len);
    };
    const S: SwarmState = {
      n, B, W, cur: 0,
      x: [mk(Float32Array, n), mk(Float32Array, n)], y: [mk(Float32Array, n), mk(Float32Array, n)],
      vx: [mk(Float32Array, n), mk(Float32Array, n)], vy: [mk(Float32Array, n), mk(Float32Array, n)],
      px: mk(Float32Array, n), py: mk(Float32Array, n), movedAt: mk(Int32Array, n), span: mk(Uint8Array, n),
      team: mk(Uint8Array, n), blk: mk(Uint16Array, n), alive: mk(Uint8Array, n), slotted: mk(Uint8Array, n), flying: mk(Uint8Array, n),
      paceK: mk(Float32Array, n), runK: mk(Float32Array, n), far: mk(Uint8Array, n), front: mk(Uint8Array, n),
      fineAt: mk(Int32Array, n), coarseAt: mk(Int32Array, n),
      fineCell, fineCols, fineRows, fineN,
      cnt: gpuCandidate ? new Uint16Array(1) : mk(Uint16Array, 2 * fineN),
      rep: gpuCandidate ? new Int32Array(1) : mk(Int32Array, 2 * fineN),
      coarseCell, coarseCols, coarseRows, coarseN,
      occ: gpuCandidate ? new Uint8Array(1) : mk(Uint8Array, B * coarseN),
      navCell: g.cell, navCols: g.cols, navRows: g.rows, navN, kind: g.kind, navOcc: mk(Uint8Array, 2 * navN),
      fieldOk: mk(Uint8Array, 2),
      fDist: [mk(Float32Array, navN), mk(Float32Array, navN)], fDx: [mk(Float32Array, navN), mk(Float32Array, navN)], fDy: [mk(Float32Array, navN), mk(Float32Array, navN)],
      bSpeed: mk(Float64Array, B), bGap: mk(Float64Array, B), bHold: mk(Float64Array, B), bFx: mk(Float64Array, B), bFy: mk(Float64Array, B),
      bState: mk(Uint8Array, B), bShooter: mk(Uint8Array, B), bMeasured: mk(Uint8Array, B),
      bReach: mk(Float64Array, B), inRange: mk(Int32Array, W * B),
      hMin: mk(Float64Array, B * 2), hMax: mk(Float64Array, B * 2),
      acc: mk(Float64Array, W * B * ACC), csum: mk(Float64Array, W * B * B * 3), cmin: mk(Int32Array, B * B),
      hist: mk(Int32Array, W * B * 2 * BINS),
      lod: this.opts.lod ? 1 : 0, mPerPx: this.mPerPx,
      fluidCols, fluidRows, fluidCell, fluidN, fluidShift,
      fCntW: gpuCandidate ? new Uint16Array(1) : mk(Uint16Array, W * 2 * fluidN),
      fAreaW: gpuCandidate ? new Int32Array(1) : mk(Int32Array, W * 2 * fluidN),
      fStrW: gpuCandidate ? new Int32Array(1) : mk(Int32Array, W * 2 * fluidN),
      fGradX: mk(Float32Array, 2 * fluidN),
      fGradY: mk(Float32Array, 2 * fluidN),
      fClash: mk(Float32Array, fluidN),
      fAdv0: mk(Float32Array, fluidN),
      fNx: mk(Float32Array, fluidN),
      fNy: mk(Float32Array, fluidN),
      fEnemyNear: mk(Uint8Array, 2 * fluidN),
      fCong: mk(Uint8Array, 2 * fluidN),
      bArea16: mk(Int32Array, B),
      bWeight16: mk(Int32Array, B),
    };
    // The ground kinds are shared with the workers too (a fallen building turns to rubble in place: copy each tick).
    if (shared) { const k = mk(Uint8Array, navN); k.set(g.kind); S.kind = k; }
    S.rep.fill(EMPTY);
    S.cmin.fill(EMPTY);
    S.fineAt.fill(-1);
    S.coarseAt.fill(-1);
    const gapSq = Math.max(1e-6, gap * gap);
    for (let k = 0; k < B; k++) {
      const f = forms[k];
      const area = Math.max(1, Math.min(16, (f.gap0 * f.gapY0) / gapSq));
      S.bArea16[k] = Math.max(1, Math.round(area * 16));
      const w0 = this.pendingWeights && k < this.pendingWeights.length ? this.pendingWeights[k] : 1;
      S.bWeight16[k] = Math.max(1, Math.round(w0 * 16));
    }
    this.navCong = new Uint8Array(navN);
    const slotted: number[] = [];
    this.lastForms = forms;
    this.memberCount = new Int32Array(B);
    this.colors = new Uint32Array(n);
    this.gpuSlot = new Int32Array(n);
    this.gpuJx = new Float32Array(n);
    this.gpuJy = new Float32Array(n);
    this.deadCount = 0;
    for (let i = 0; i < n; i++) {
      const p = ps[i], f = forms[p.stackIndex];
      S.x[0][i] = p.x; S.y[0][i] = p.y; S.x[1][i] = p.x; S.y[1][i] = p.y;
      S.px[i] = p.x; S.py[i] = p.y; S.span[i] = 1; S.movedAt[i] = -1;
      S.team[i] = p.team === 'PLAYER' ? 0 : 1;
      S.blk[i] = p.stackIndex;
      S.alive[i] = p.dead ? 0 : 1;
      S.flying[i] = p.isFlying ? 1 : 0;
      S.slotted[i] = p.isFlying || !f.real ? 1 : 0;
      S.paceK[i] = 0.93 + 0.14 * hash(p.id);
      S.runK[i] = 0.8 + 0.4 * hash(p.id + 7);
      this.colors[i] = p.color32 >>> 0;
      this.gpuSlot[i] = p.slot;
      this.gpuJx[i] = p.jx;
      this.gpuJy[i] = p.jy;
      if (S.slotted[i]) slotted.push(i);
      if (p.dead) this.deadCount++;
      else this.memberCount[p.stackIndex]++;
    }
    this.slottedList = Int32Array.from(slotted);
    this.radius = new Float64Array(B);
    for (let i = n - 1; i >= 0; i--) this.radius[ps[i].stackIndex] = ps[i].radius;
    this.members = Array.from({ length: B }, (_, k) => new Int32Array(this.memberCount[k]));
    this.memberPos = new Int32Array(n).fill(-1);
    const cursor = new Int32Array(B);
    for (let i = 0; i < n; i++) {
      if (ps[i].dead) continue;
      const k = ps[i].stackIndex;
      const pos = cursor[k]++;
      this.members[k][pos] = i;
      this.memberPos[i] = pos;
    }
    this.tier4 = gpuCandidate ? new Int32Array(1) : new Int32Array(n);
    this.tier3 = gpuCandidate ? new Int32Array(1) : new Int32Array(n);
    this.tier2 = gpuCandidate ? new Int32Array(1) : new Int32Array(n);
    this.tier1 = gpuCandidate ? new Int32Array(1) : new Int32Array(n);
    this.shootersReady = new Int32Array(B);
    this.ringBuf = gpuCandidate ? new Int32Array(1) : new Int32Array(n);
    this.cx = new Float64Array(B); this.cy = new Float64Array(B);
    this.bx0 = new Float64Array(B); this.by0 = new Float64Array(B); this.bx1 = new Float64Array(B); this.by1 = new Float64Array(B);
    this.cnt = new Float64Array(B);
    this.seeds = new Int32Array(navN);
    let reach = 0;
    for (const f of forms) reach = Math.max(reach, reachOf(f.defId) * REACH_BASE_M);
    this.maxReachPx = (reach + 10) / this.mPerPx;
    this.S = S;
    this.pool?.dispose();
    this.pool = shared ? SwarmPool.create(S, this.opts.threads) : null;
    deathWatch.on = (id: number) => { this.killedOutside.push(id); };
    this.setBlocks(forms);
    // First bookkeeping: the men where they stand, both route maps, then out of buildings.
    this.resetAcc();
    for (let i = 0; i < n; i++) if (S.alive[i]) addAcc(S.acc, S.blk[i] * ACC, S.x[0][i], S.y[0][i]);
    this.reduceAcc(forms);
    S.navOcc.fill(0);
    const { navCols, navRows, navCell } = S;
    for (let i = 0; i < n; i++) {
      if (!S.alive[i] || S.flying[i]) continue;
      const nx = Math.min(navCols - 1, Math.max(0, Math.floor(S.x[0][i] / navCell)));
      const ny = Math.min(navRows - 1, Math.max(0, Math.floor(S.y[0][i] / navCell)));
      S.navOcc[S.team[i] * navN + ny * navCols + nx] = 1;
    }
    for (let t = 0; t < 2; t++) this.buildField(t);
    this.snapOut(ps);
    if (gpuCandidate) {
      for (let k = 0; k < B; k++) {
        const f = forms[k];
        if (this.cnt[k] > 0 && Number.isFinite(this.bx0[k])) {
          const ux = f.fx, uy = f.fy;
          const x0 = this.bx0[k], y0 = this.by0[k], x1 = this.bx1[k], y1 = this.by1[k];
          const a00 = x0 * ux + y0 * uy, s00 = -x0 * uy + y0 * ux;
          const a10 = x1 * ux + y0 * uy, s10 = -x1 * uy + y0 * ux;
          const a01 = x0 * ux + y1 * uy, s01 = -x0 * uy + y1 * ux;
          const a11 = x1 * ux + y1 * uy, s11 = -x1 * uy + y1 * ux;
          const f0 = Math.min(a00, a10, a01, a11), f1 = Math.max(a00, a10, a01, a11);
          const s0 = Math.min(s00, s10, s01, s11), s1 = Math.max(s00, s10, s01, s11);
          this.shapeW[k] = Math.max(f.gap0, s1 - s0 + f.gap0);
          this.shapeD[k] = Math.max(f.gapY0, f1 - f0 + f.gapY0);
        } else {
          this.shapeW[k] = f.gap0;
          this.shapeD[k] = f.gapY0;
        }
      }
      this.inited = true;
      this.tryInitGpu(forms);
      if (this.gpu) {
        this.fluidReady = true;
        this.everMeasured = true;
        this.sinceField = [FIELD_MS * 0.7, FIELD_MS * 0.2];
        return;
      }
      this.inited = false;
      this.initInternal(ps, forms, nav, true);
      return;
    }
    this.book(forms);
    this.outlines(forms);
    this.solveFluid();
    this.fluidReady = true;
    this.everMeasured = true;
    this.sinceField = [FIELD_MS * 0.7, FIELD_MS * 0.2];
    this.inited = true;
    if (this.gl && !forceCpu) this.tryInitGpu(forms);
  }

  private setBlocks(forms: Formation[]) {
    const S = this.S;
    for (let k = 0; k < S.B; k++) {
      const f = forms[k];
      S.bSpeed[k] = f.speed;
      S.bGap[k] = f.gap0;
      S.bHold[k] = f.real ? Math.max(f.gap0 * 0.80, 0.75 / this.mPerPx) : Math.max(f.contactPx, f.gap0 * 0.9);
      S.bFx[k] = f.fx; S.bFy[k] = f.fy;
      S.bState[k] = f.state === 'ROUTING' ? ST_ROUT : f.state === 'ENGAGED' ? ST_ENG : f.state === 'HOLDING' ? ST_HOLD : ST_ADV;
      S.bShooter[k] = f.role !== 'MELEE' ? 1 : 0;
      S.bReach[k] = f.role !== 'MELEE' ? (reachOf(f.defId) * REACH_BASE_M) / this.mPerPx : 0;
    }
  }

  private resetAcc() {
    const { acc, W, B } = this.S;
    for (let o = 0; o < W * B; o++) {
      const b = o * ACC;
      acc[b] = 0; acc[b + 1] = 0; acc[b + 2] = 0;
      acc[b + 3] = Infinity; acc[b + 4] = Infinity; acc[b + 5] = -Infinity; acc[b + 6] = -Infinity;
    }
  }

  private reduceAcc(forms: Formation[]) {
    const { acc, inRange, W, B } = this.S;
    for (let k = 0; k < B; k++) {
      let sx = 0, sy = 0, c = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      let ir = 0;
      for (let w = 0; w < W; w++) {
        const o = (w * B + k) * ACC;
        sx += acc[o]; sy += acc[o + 1]; c += acc[o + 2];
        x0 = Math.min(x0, acc[o + 3]); y0 = Math.min(y0, acc[o + 4]); x1 = Math.max(x1, acc[o + 5]); y1 = Math.max(y1, acc[o + 6]);
        ir += inRange[w * B + k];
      }
      this.cnt[k] = c;
      this.shootersReady[k] = ir;
      if (c > 0) { this.cx[k] = sx / 16 / c; this.cy[k] = sy / 16 / c; }
      this.bx0[k] = x0; this.by0[k] = y0; this.bx1[k] = x1; this.by1[k] = y1;
      const f = forms[k];
      this.measured[k] = f.real && !f.isFlying && c > 0 ? 1 : 0;
      this.S.bMeasured[k] = this.measured[k];
    }
  }

  /** Empty the grids and enter every man where he stands now, counting him into his block's outline bins. */
  private book(forms: Formation[]) {
    const S = this.S;
    const t0 = performance.now();
    // Outline bins: the block's box seen along and across its facing.
    for (let k = 0; k < S.B; k++) {
      const ux = forms[k].fx, uy = forms[k].fy;
      S.bFx[k] = ux; S.bFy[k] = uy;
      let f0 = Infinity, f1 = -Infinity, s0 = Infinity, s1 = -Infinity;
      for (const [x, y] of [[this.bx0[k], this.by0[k]], [this.bx1[k], this.by0[k]], [this.bx0[k], this.by1[k]], [this.bx1[k], this.by1[k]]]) {
        const a = x * ux + y * uy, s = -x * uy + y * ux;
        f0 = Math.min(f0, a); f1 = Math.max(f1, a); s0 = Math.min(s0, s); s1 = Math.max(s1, s);
      }
      S.hMin[k * 2] = f0; S.hMax[k * 2] = f1; S.hMin[k * 2 + 1] = s0; S.hMax[k * 2 + 1] = s1;
    }
    S.hist.fill(0);
    S.navOcc.fill(0);
    if (this.pool) { this.pool.run('clear', 0, 0); this.pool.run('deposit', 0, 0); }
    else { kClear(S, 0, S.n, 0); kDeposit(S, 0, S.n, 0); }
    this.dtCache.clear();
    this.timing.book += performance.now() - t0;
  }

  /** Route map of side t, grown from every route-map cell the other side stands in (flyers if no one is on foot). */
  private buildField(t: number) {
    const S = this.S, nav = this.fieldNav!;
    const t0 = performance.now();
    const e = (1 - t) * S.navN;
    let n = 0;
    const occ = S.navOcc;
    const g = nav.g;
    for (let c = 0; c < S.navN; c++) {
      if (!occ[e + c]) continue;
      const o = nav.openCellNear(((c % g.cols) + 0.5) * g.cell, (((c / g.cols) | 0) + 0.5) * g.cell);
      if (o >= 0) this.seeds[n++] = o;
    }
    if (n === 0) {
      const X = S.x[S.cur], Y = S.y[S.cur];
      for (const i of this.slottedList) {
        if (!S.alive[i] || S.team[i] === t) continue;
        const o = nav.openCellNear(X[i], Y[i]);
        if (o >= 0) this.seeds[n++] = o;
      }
    }
    // Written into the same arrays every time, so every thread always reads the current map.
    let cong: Uint8Array | null = null;
    if (this.fluidReady) {
      this.fluid.fillNavCongestion(t as 0 | 1, g.cols, g.rows, this.navCong);
      cong = this.navCong;
    }
    if (n > 0) nav.seededField(this.seeds, n, { dist: S.fDist[t], dx: S.fDx[t], dy: S.fDy[t] }, cong);
    S.fieldOk[t] = n > 0 ? 1 : 0;
    this.timing.fields += performance.now() - t0;
  }

  /** Before the first step: men deployed inside a building or a closed yard go to the nearest cell with a way out. */
  private snapOut(ps: BattleParticle[]) {
    const S = this.S, nav = this.fieldNav!;
    const { cols, rows, cell } = nav.g;
    const n = cols * rows;
    for (let t = 0; t < 2; t++) {
      const dist = S.fDist[t];
      if (!S.fieldOk[t]) continue;
      const near = new Int32Array(n).fill(-1);
      const q = new Int32Array(n);
      let h = 0, tl = 0;
      for (let i = 0; i < n; i++) if (dist[i] < Infinity && S.kind[i] < 3) { near[i] = i; q[tl++] = i; }
      while (h < tl) {
        const i = q[h++], x = i % cols, y = (i / cols) | 0;
        for (let k = 0; k < 4; k++) {
          const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const j = ny * cols + nx;
          if (near[j] >= 0) continue;
          near[j] = near[i];
          q[tl++] = j;
        }
      }
      for (let i = 0; i < S.n; i++) {
        if (!S.alive[i] || S.flying[i] || S.team[i] !== t) continue;
        const x = S.x[0][i], y = S.y[0][i];
        const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
        if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
        const c = cy * cols + cx;
        if (near[c] === c || near[c] < 0) continue;
        const o = near[c];
        const nx = ((o % cols) + 0.2 + 0.6 * hash(ps[i].id * 3 + 1)) * cell;
        const ny = (((o / cols) | 0) + 0.2 + 0.6 * hash(ps[i].id * 3 + 2)) * cell;
        S.x[0][i] = nx; S.y[0][i] = ny; S.x[1][i] = nx; S.y[1][i] = ny; S.px[i] = nx; S.py[i] = ny;
        ps[i].x = nx; ps[i].y = ny;
      }
    }
  }

  /** The rules' tick (or, before and after the battle, one display frame): every man walks `ms`. */
  step(ps: BattleParticle[], forms: Formation[], ms: number, nav: Nav | null) {
    if (ms <= 0) return;
    if (!this.inited) this.init(ps, forms, nav);
    this.syncDead(ps);
    for (let left = ms; left > 1e-6; left -= SUBSTEP_MS) this.substep(ps, forms, Math.min(SUBSTEP_MS, left));
    this.sinceTick = 0;
  }

  /** Men killed outside the rules (the battle's last frames, lib/battle/deaths.ts killDot) are dead here too. */
  private killedOutside: number[] = [];
  private syncDead(ps: BattleParticle[]) {
    void ps;
    if (!this.killedOutside.length) return;
    for (const i of this.killedOutside) if (this.S.alive[i]) this.removeMember(i);
    this.killedOutside.length = 0;
  }

  private substep(ps: BattleParticle[], forms: Formation[], ms: number) {
    const S = this.S;
    if (this.gpu && this.gpuBlocks) {
      this.lastForms = forms;
      this.tick++;
      if (this.fieldNav && this.fieldNav.version !== this.lastNavVersion) {
        this.lastNavVersion = this.fieldNav.version;
        const g = this.fieldNav.g;
        if (S.kind !== g.kind) S.kind.set(g.kind);
        this.fluid.syncKind(g.kind, g.cols, g.rows);
        this.gpu.uploadNavKind(g.kind, this.fluid.kindGrid ?? new Uint8Array(S.fluidN));
        this.navWorker?.postMessage({ type: 'syncKind', kind: g.kind.slice() });
      }
      const navRb = this.gpu.pollFluidNavReadback();
      if (navRb && this.navWorker && this.fieldNav) {
        const nav = this.fieldNav;
        const flCols = S.fluidCols, flRows = S.fluidRows, flCell = S.fluidCell;
        let seedCount = 0;
        for (let fy = 0; fy < flRows; fy++) {
          for (let fx = 0; fx < flCols; fx++) {
            if (!navRb.occ[fy * flCols + fx]) continue;
            const o = nav.openCellNear((fx + 0.5) * flCell, (fy + 0.5) * flCell);
            if (o >= 0) this.seeds[seedCount++] = o;
          }
        }
        if (seedCount === 0) {
          const enemyTeam = navRb.team === 0 ? 'ENEMY' : 'PLAYER';
          for (const f of forms) {
            if (f.live <= 0 || f.team !== enemyTeam) continue;
            const o = nav.openCellNear(f.x, f.y);
            if (o >= 0) this.seeds[seedCount++] = o;
          }
        }
        const { navCols, navRows, fluidShift } = S;
        if (fluidShift === 0) {
          this.navCong.set(navRb.cong);
        } else {
          for (let y = 0; y < navRows; y++) {
            const fRow = Math.min(flRows - 1, y >> fluidShift) * flCols;
            const nRow = y * navCols;
            for (let x = 0; x < navCols; x++) {
              this.navCong[nRow + x] = navRb.cong[fRow + Math.min(flCols - 1, x >> fluidShift)];
            }
          }
        }
        if (seedCount > 0) {
          const t = navRb.team;
          this.navWorkerBusy[t] = true;
          const jobId = ++this.navJobId[t];
          const seedsCopy = this.seeds.slice(0, seedCount);
          const congCopy = this.navCong.slice();
          this.navWorker.postMessage(
            { type: 'build', team: t, jobId, seeds: seedsCopy, seedCount, cong: congCopy },
            [seedsCopy.buffer, congCopy.buffer],
          );
        }
      }
      for (let t = 0; t < 2; t++) {
        this.sinceField[t] += ms;
        if (this.sinceField[t] >= FIELD_MS && !this.navWorkerBusy[t]) {
          this.gpu.enqueueFluidNavReadback(t as 0 | 1);
          this.sinceField[t] = 0;
        }
      }
      const B = S.B;
      const gb = this.gpuBlocks;
      let wSum = 0, wCnt = 0;
      for (let k = 0; k < B; k++) {
        const f = forms[k];
        gb.speed[k] = f.speed;
        gb.hold[k] = f.real ? Math.max(f.gap0 * 0.80, 0.75 / this.mPerPx) : Math.max(f.contactPx, f.gap0 * 0.9);
        gb.reach[k] = f.role !== 'MELEE' ? (reachOf(f.defId) * REACH_BASE_M) / this.mPerPx : 0;
        gb.state[k] = f.state === 'ROUTING' ? ST_ROUT : f.state === 'ENGAGED' ? ST_ENG : f.state === 'HOLDING' ? ST_HOLD : ST_ADV;
        gb.fx[k] = f.fx;
        gb.fy[k] = f.fy;
        S.bFx[k] = f.fx;
        S.bFy[k] = f.fy;
        gb.shooter[k] = f.role !== 'MELEE' ? 1 : 0;
        gb.gap[k] = f.gap0;
        gb.area[k] = S.bArea16[k] / 16;
        const w = S.bWeight16[k] / 16;
        gb.weight[k] = w;
        gb.anchorX[k] = f.x;
        gb.anchorY[k] = f.y;
        gb.files[k] = f.files;
        gb.gapY[k] = f.gapY;
        gb.prevCx[k] = this.cx[k];
        gb.prevCy[k] = this.cy[k];
        if (!f.isFlying && this.cnt[k] > 0) {
          wSum += this.cnt[k] * w;
          wCnt += this.cnt[k];
        }
      }
      gb.meanWeight = wCnt > 0 ? Math.max(0.1, wSum / wCnt) : 1;
      const t0 = performance.now();
      this.gpu.stepTick(this.tick, ms, gb, S.fieldOk[0] === 1, S.fieldOk[1] === 1, !this.deferReadback);
      this.timing.walk += performance.now() - t0;
      this.timing.ticks++;
      gb.killP4.fill(0);
      gb.killP3.fill(0);
      gb.killP2.fill(0);
      gb.killP1.fill(0);
      gb.killP0.fill(0);
      const rb = this.gpu.lastReadback;
      if (rb.valid) {
        for (let k = 0; k < B; k++) {
          this.cnt[k] = rb.alive[k];
          this.shootersReady[k] = rb.inRange[k];
          if (rb.alive[k] > 0) {
            this.cx[k] = rb.cx[k];
            this.cy[k] = rb.cy[k];
            this.bx0[k] = rb.bx0[k];
            this.by0[k] = rb.by0[k];
            this.bx1[k] = rb.bx1[k];
            this.by1[k] = rb.by1[k];
          } else if (forms[k].live > 0 && forms[k].isFlying) {
            this.cnt[k] = forms[k].live;
            this.cx[k] = forms[k].x;
            this.cy[k] = forms[k].y;
          }
          this.measured[k] = forms[k].real && !forms[k].isFlying && rb.alive[k] > 0 ? 1 : 0;
          S.bMeasured[k] = this.measured[k];
        }
      }
      this.gapCache.clear();
      this.gapGen++;
      return;
    }
    this.tick++;
    if (this.fieldNav && this.fieldNav.version !== this.lastNavVersion) {
      this.lastNavVersion = this.fieldNav.version;
      if (S.kind !== this.fieldNav.g.kind) S.kind.set(this.fieldNav.g.kind);
      this.fluid.syncKind(this.fieldNav.g.kind, this.fieldNav.g.cols, this.fieldNav.g.rows);
    }
    for (let t = 0; t < 2; t++) {
      this.sinceField[t] += ms;
      if (this.sinceField[t] >= FIELD_MS) { this.buildField(t); this.sinceField[t] = 0; }
    }
    this.setBlocks(forms);
    this.resetAcc();
    S.inRange.fill(0);
    S.cmin.fill(EMPTY);
    S.csum.fill(0);
    const t0 = performance.now();
    if (this.pool) this.pool.run('walk', this.tick, ms);
    else kWalk(S, 0, S.n, 0, this.tick, ms);
    this.walkSlotted(ps, forms, ms);
    S.cur = 1 - S.cur;
    this.timing.walk += performance.now() - t0;
    this.timing.ticks++;
    this.reduceAcc(forms);
    this.gapCache.clear();
    this.gapGen++;
  }

  /** Flyers and old fixed-size blocks follow their place in the block, capped (lib/battle/flowCrowd.ts). */
  private walkSlotted(ps: BattleParticle[], forms: Formation[], ms: number) {
    const S = this.S, c = S.cur, o = 1 - c;
    const slot = { x: 0, y: 0 };
    for (const i of this.slottedList) {
      const px = S.x[c][i], py = S.y[c][i];
      if (!S.alive[i]) { S.x[o][i] = px; S.y[o][i] = py; continue; }
      const p = ps[i], f = forms[S.blk[i]];
      const most = f.speed * MAX_PACE;
      slotPosition(f, p.slot, slot);
      const tx = slot.x + p.jx * 0.3 - px, ty = slot.y + p.jy * 0.3 - py;
      const d = Math.hypot(tx, ty);
      let vx = 0, vy = 0;
      if (d > 1e-6) { const v = Math.min(most, d / 300); vx = (tx / d) * v; vy = (ty / d) * v; }
      const nx = Math.fround(px + vx * ms), ny = Math.fround(py + vy * ms);
      S.x[o][i] = nx; S.y[o][i] = ny; S.vx[o][i] = vx; S.vy[o][i] = vy;
      S.px[i] = px; S.py[i] = py; S.movedAt[i] = this.tick; S.span[i] = 1;
      addAcc(S.acc, S.blk[i] * ACC, nx, ny);
    }
  }

  /**
   * Every display frame. The dots are drawn straight from the arrays (lib/battle/swarmDraw.ts, the glide is worked out
   * by the graphics card), so only the flyers' soldier records are moved here (the dragons' breath starts from them);
   * everyone else's record keeps the spot he was spawned at.
   */
  present(ps: BattleParticle[], forms: Formation[], ms: number) {
    if (!this.inited) return;
    if (this.gpu) {
      this.sinceTick += ms;
      this.timing.frames++;
      return;
    }
    const t0 = performance.now();
    this.sinceTick += ms;
    const S = this.S, X = S.x[S.cur], Y = S.y[S.cur];
    const frac = Math.min(1, this.sinceTick / SUBSTEP_MS);
    for (const i of this.slottedList) {
      if (!S.alive[i]) continue;
      const a = Math.min(1, Math.max(0, (this.tick - S.movedAt[i] + frac) / S.span[i]));
      ps[i].x = S.px[i] + (X[i] - S.px[i]) * a;
      ps[i].y = S.py[i] + (Y[i] - S.py[i]) * a;
    }
    void forms;
    this.timing.present += performance.now() - t0;
    this.timing.frames++;
  }

  /** Where man i stands now (field px), for the arrows (lib/battle/simulation.ts emitVolleys). */
  readonly posOf = (i: number, out: { x: number; y: number }) => {
    const S = this.S;
    if (this.gpu) {
      const k = S.blk[i];
      const w = this.shapeW[k] || 10;
      const d = this.shapeD[k] || 10;
      const fx = S.bFx[k], fy = S.bFy[k];
      const along = (hash(i * 13 + 1) - 0.5) * d * 0.8;
      const side = (hash(i * 13 + 2) - 0.5) * w * 0.8;
      out.x = this.cx[k] + fx * along - fy * side;
      out.y = this.cy[k] + fy * along + fx * side;
      return;
    }
    out.x = S.x[S.cur][i]; out.y = S.y[S.cur][i];
  };

  /** What lib/battle/swarmDraw.ts draws: the arrays, the step and how far into the next one, colours, the dead. */
  get drawState() {
    if (!this.inited) return null;
    return { S: this.S, tick: this.tick, frac: Math.min(1, this.sinceTick / SUBSTEP_MS), colors: this.colors, radius: this.radius, dead: this.deadCount };
  }
  private colors = new Uint32Array(0);
  private radius = new Float64Array(0);
  private deadCount = 0;

  /** After each tick's walk: turn each block toward its target, measure its outline from its men, rebuild the grids. */
  syncBlocks(ps: BattleParticle[], forms: Formation[], targets: Int32Array) {
    if (!this.inited) {
      this.init(ps, forms, this.fieldNav);
      return;
    }
    if (this.gpu) {
      const B = this.S.B;
      for (let i = 0; i < B; i++) {
        if (!this.measured[i]) continue;
        const f = forms[i], t = targets[i];
        if (t < 0 || this.cnt[t] <= 0) continue;
        const dx = this.cx[t] - this.cx[i], dy = this.cy[t] - this.cy[i];
        const l = Math.hypot(dx, dy);
        if (l <= f.gap0) continue;
        const want = Math.atan2(dy / l, dx / l), have = Math.atan2(f.fy, f.fx);
        let d = want - have;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        const a = have + Math.max(-TURN_PER_TICK, Math.min(TURN_PER_TICK, d));
        f.fx = Math.cos(a); f.fy = Math.sin(a);
      }
      const rb = this.gpu.lastReadback;
      if (rb.valid) {
        for (let k = 0; k < B; k++) {
          this.S.bFx[k] = forms[k].fx;
          this.S.bFy[k] = forms[k].fy;
          if (!this.measured[k]) continue;
          const f = forms[k];
          const along0 = this.cx[k] * f.fx + this.cy[k] * f.fy;
          const side0 = -this.cx[k] * f.fy + this.cy[k] * f.fx;
          const halfA = 1.56 * rb.stdAlong[k];
          const halfS = 1.56 * rb.stdSide[k];
          const w = Math.max(f.gap0, 2 * halfS + f.gap0);
          const d = Math.max(f.gapY0, 2 * halfA + f.gapY0);
          const mid = rb.meanSide[k] - side0;
          const a95 = (rb.meanAlong[k] - along0) + halfA;
          f.x = this.cx[k] + f.fx * (a95 + f.gapY0 / 2) - f.fy * mid;
          f.y = this.cy[k] + f.fy * (a95 + f.gapY0 / 2) + f.fx * mid;
          this.shapeW[k] = w;
          this.shapeD[k] = d;
        }
      }
      this.everMeasured = true;
      return;
    }
    const B = this.S.B;
    for (let i = 0; i < B; i++) {
      if (!this.measured[i]) continue;
      const f = forms[i], t = targets[i];
      if (t < 0 || this.cnt[t] <= 0) continue;
      const dx = this.cx[t] - this.cx[i], dy = this.cy[t] - this.cy[i];
      const l = Math.hypot(dx, dy);
      if (l <= f.gap0) continue;
      const want = Math.atan2(dy / l, dx / l), have = Math.atan2(f.fy, f.fx);
      let d = want - have;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      const a = have + Math.max(-TURN_PER_TICK, Math.min(TURN_PER_TICK, d));
      f.fx = Math.cos(a); f.fy = Math.sin(a);
    }
    this.book(forms);
    this.outlines(forms);
    this.solveFluid();
    this.everMeasured = true;
  }

  private solveFluid() {
    const t0 = performance.now();
    const S = this.S;
    this.fluid.solveFromPerThreadFixed16(S.W, S.fCntW, S.fAreaW, S.fStrW, this.fieldNav?.g.kind ?? null, {
      gradX: S.fGradX,
      gradY: S.fGradY,
      clash: S.fClash,
      adv0: S.fAdv0,
      nx: S.fNx,
      ny: S.fNy,
      enemyNear: S.fEnemyNear,
      cong: S.fCong,
    });
    this.timing.book += performance.now() - t0;
  }

  private outlines(forms: Formation[]) {
    const S = this.S, { W, B, hist } = S;
    const sum = new Int32Array(2 * BINS);
    const q = (axis: number, total: number, k: number, lo: number, hi: number) => {
      const want = Math.floor(total * k);
      let c = 0;
      for (let b = 0; b < BINS; b++) { c += sum[axis * BINS + b]; if (c > want) return lo + ((b + 0.5) / BINS) * (hi - lo); }
      return hi;
    };
    for (let k = 0; k < B; k++) {
      if (!this.measured[k]) continue;
      sum.fill(0);
      for (let w = 0; w < W; w++) {
        const o = (w * B + k) * 2 * BINS;
        for (let b = 0; b < 2 * BINS; b++) sum[b] += hist[o + b];
      }
      const total = this.cnt[k];
      const f = forms[k];
      const F0 = S.hMin[k * 2], F1 = S.hMax[k * 2], S0 = S.hMin[k * 2 + 1], S1 = S.hMax[k * 2 + 1];
      const along0 = this.cx[k] * f.fx + this.cy[k] * f.fy, side0 = -this.cx[k] * f.fy + this.cy[k] * f.fx;
      const a5 = q(0, total, 0.05, F0, F1) - along0, a95 = q(0, total, 0.95, F0, F1) - along0;
      const s5 = q(1, total, 0.05, S0, S1) - side0, s95 = q(1, total, 0.95, S0, S1) - side0;
      const w = Math.max(f.gap0, s95 - s5 + f.gap0);
      const d = Math.max(f.gapY0, a95 - a5 + f.gapY0);
      const mid = (s5 + s95) / 2;
      f.x = this.cx[k] + f.fx * (a95 + f.gapY0 / 2) - f.fy * mid;
      f.y = this.cy[k] + f.fy * (a95 + f.gapY0 / 2) + f.fx * mid;
      this.shapeW[k] = w;
      this.shapeD[k] = d;
    }
  }

  /**
   * Gap between blocks i and j, px: the shortest contact their men found this tick; else measured on the 4 m grid of
   * which block stands where (between the middles of the nearest cells, so within about 3 m), out to the longest
   * reach; beyond that the gap between their boxes (always nearer than the truth, and already out of every reach).
   */
  contactMen(i: number, j: number): number {
    if (this.gpu && this.gpu.lastReadback.valid) {
      return Math.round(this.gpu.lastReadback.contactN[i * this.S.B + j]);
    }
    const S = this.S, B = S.B;
    let n = 0;
    for (let w = 0; w < S.W; w++) n += S.csum[((w * B + i) * B + j) * 3 + 2];
    return n;
  }

  shootersInRange(k: number): number {
    return k >= 0 && k < this.shootersReady.length ? this.shootersReady[k] : 0;
  }

  menGap(ps: BattleParticle[], i: number, j: number, mid?: { x: number; y: number }): number {
    void ps;
    const S = this.S;
    const key = i < j ? i * 4096 + j : j * 4096 + i;
    let c = this.gapCache.get(key);
    if (!c) {
      const t0 = performance.now();
      c = this.measureGap(i, j);
      this.gapCache.set(key, c);
      this.timing.gaps += performance.now() - t0;
    }
    if (mid) { mid.x = c.x; mid.y = c.y; }
    void S;
    return c.d;
  }

  private measureGap(i: number, j: number): { d: number; x: number; y: number } {
    if (this.gpu && this.gpu.lastReadback.valid) {
      const B = this.S.B;
      const rb = this.gpu.lastReadback;
      const m = Math.min(rb.cmin[i * B + j], rb.cmin[j * B + i]);
      if (m < Infinity) {
        const n1 = rb.contactN[i * B + j];
        const n2 = rb.contactN[j * B + i];
        const sn = n1 + n2;
        if (sn > 0) {
          return {
            d: m,
            x: (rb.contactX[i * B + j] + rb.contactX[j * B + i]) / sn,
            y: (rb.contactY[i * B + j] + rb.contactY[j * B + i]) / sn,
          };
        }
        return { d: m, x: (this.cx[i] + this.cx[j]) / 2, y: (this.cy[i] + this.cy[j]) / 2 };
      }
      if (this.cnt[i] <= 0 || this.cnt[j] <= 0) return { d: Infinity, x: 0, y: 0 };
      const boxGap = Math.hypot(
        Math.max(0, this.bx0[j] - this.bx1[i], this.bx0[i] - this.bx1[j]),
        Math.max(0, this.by0[j] - this.by1[i], this.by0[i] - this.by1[j]),
      );
      return { d: boxGap, x: (this.cx[i] + this.cx[j]) / 2, y: (this.cy[i] + this.cy[j]) / 2 };
    }
    const S = this.S, B = S.B;
    const m = Math.min(S.cmin[i * B + j], S.cmin[j * B + i]);
    if (m !== EMPTY) {
      let sx = 0, sy = 0, sn = 0;
      for (let w = 0; w < S.W; w++) for (const [a, b] of [[i, j], [j, i]]) {
        const o = ((w * B + a) * B + b) * 3;
        sx += S.csum[o]; sy += S.csum[o + 1]; sn += S.csum[o + 2];
      }
      return sn > 0 ? { d: m / 16, x: sx / 16 / sn, y: sy / 16 / sn } : { d: m / 16, x: (this.cx[i] + this.cx[j]) / 2, y: (this.cy[i] + this.cy[j]) / 2 };
    }
    if (this.cnt[i] <= 0 || this.cnt[j] <= 0) return { d: Infinity, x: 0, y: 0 };
    const boxGap = Math.hypot(Math.max(0, this.bx0[j] - this.bx1[i], this.bx0[i] - this.bx1[j]), Math.max(0, this.by0[j] - this.by1[i], this.by0[i] - this.by1[j]));
    const midXY = { x: (this.cx[i] + this.cx[j]) / 2, y: (this.cy[i] + this.cy[j]) / 2 };
    if (boxGap > this.maxReachPx) return { d: boxGap, ...midXY };
    // Distance out from block j on the coarse grid, read in the cells block i stands in.
    const dt = this.distFrom(j);
    const { coarseCols, coarseN, coarseCell, occ } = S;
    const cell = coarseCell;
    const ix0 = Math.max(dt.x0, Math.floor(this.bx0[i] / cell)), ix1 = Math.min(dt.x0 + dt.w - 1, Math.floor(this.bx1[i] / cell));
    const iy0 = Math.max(dt.y0, Math.floor(this.by0[i] / cell)), iy1 = Math.min(dt.y0 + dt.h - 1, Math.floor(this.by1[i] / cell));
    let best = Infinity, bx = 0, by = 0;
    const base = i * coarseN;
    for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) {
      if (!occ[base + y * coarseCols + x]) continue;
      const v = dt.d[(y - dt.y0) * dt.w + (x - dt.x0)];
      if (v < best) { best = v; bx = x; by = y; }
    }
    if (!(best < Infinity)) return { d: Math.max(boxGap, this.maxReachPx), ...midXY };
    let d = Math.max(0, best - 1) * cell;
    if (this.measured[i] && this.measured[j]) {
      const minSep = Math.max(S.bHold[i], S.bHold[j]) * 2.5;
      if (d < minSep) d = Math.max(minSep, (best - 0.5) * cell);
    }
    return { d, x: (bx + 0.5) * cell, y: (by + 0.5) * cell };
  }

  /** Coarse-grid cells (chamfer distance in cells) from block j's cells, over its box widened by the longest reach. */
  private distFrom(j: number) {
    const hit = this.dtCache.get(j);
    if (hit) return hit;
    const S = this.S, cell = S.coarseCell;
    const r = Math.ceil(this.maxReachPx / cell) + 2;
    const x0 = Math.max(0, Math.floor(this.bx0[j] / cell) - r), y0 = Math.max(0, Math.floor(this.by0[j] / cell) - r);
    const x1 = Math.min(S.coarseCols - 1, Math.floor(this.bx1[j] / cell) + r), y1 = Math.min(S.coarseRows - 1, Math.floor(this.by1[j] / cell) + r);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const d = new Float32Array(w * h);
    const base = j * S.coarseN;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = S.occ[base + (y + y0) * S.coarseCols + x + x0] ? 0 : 1e9;
    const R2 = Math.SQRT2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      let v = d[k];
      if (x > 0) v = Math.min(v, d[k - 1] + 1);
      if (y > 0) { v = Math.min(v, d[k - w] + 1); if (x > 0) v = Math.min(v, d[k - w - 1] + R2); if (x < w - 1) v = Math.min(v, d[k - w + 1] + R2); }
      d[k] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const k = y * w + x;
      let v = d[k];
      if (x < w - 1) v = Math.min(v, d[k + 1] + 1);
      if (y < h - 1) { v = Math.min(v, d[k + w] + 1); if (x < w - 1) v = Math.min(v, d[k + w + 1] + R2); if (x > 0) v = Math.min(v, d[k + w - 1] + R2); }
      d[k] = v;
    }
    const out = { x0, y0, w, h, d };
    this.dtCache.set(j, out);
    return out;
  }

  private removeMember(i: number) {
    const S = this.S, k = S.blk[i];
    if (S.alive[i]) this.deadCount++;
    S.alive[i] = 0;
    const pos = this.memberPos[i];
    if (pos < 0) return;
    const list = this.members[k];
    const last = --this.memberCount[k];
    const moved = list[last];
    list[pos] = moved;
    this.memberPos[moved] = pos;
    this.memberPos[i] = -1;
  }

  /**
   * Deaths, in the rules tick (so a watched battle and its auto-resolve lose the same men): each block loses men until
   * its drawn head-count matches the rules' count (the formula of lib/battle/deaths.ts queueStackLosses). Men in the
   * fight (within arm's length and a half of a foe this tick) fall first; then anyone in the block.
   */
  applyDeaths(ps: BattleParticle[], visuals: StackVisual[], counts: ArrayLike<number>, forms: Formation[], tick: number) {
    if (!this.inited) return;
    if (this.gpu && this.gpuBlocks) {
      const t0 = performance.now();
      const rb = this.gpu.lastReadback;
      const gb = this.gpuBlocks;
      for (let k = 0; k < visuals.length; k++) {
        const v = visuals[k];
        if (!v || v.initialCount <= 0) {
          if (k < this.S.B) {
            gb.killP4[k] = 0; gb.killP3[k] = 0; gb.killP2[k] = 0; gb.killP1[k] = 0; gb.killP0[k] = 0;
          }
          continue;
        }
        const count = Math.max(0, counts[k]);
        let targetDead = Math.round(v.total * (1 - Math.min(1, count / v.initialCount)));
        if (count > 0) targetDead = Math.min(targetDead, v.total - 1);
        const owed = targetDead - (v.total - v.alive);
        if (owed <= 0 || v.alive <= 0) {
          gb.killP4[k] = 0; gb.killP3[k] = 0; gb.killP2[k] = 0; gb.killP1[k] = 0; gb.killP0[k] = 0;
          continue;
        }
        const t4 = rb.valid ? rb.tier4[k] : 0;
        const t3 = rb.valid ? rb.tier3[k] : 0;
        const t2 = rb.valid ? rb.tier2[k] : 0;
        const t1 = rb.valid ? rb.tier1[k] : 0;
        const tAlive = rb.valid ? Math.max(1, rb.alive[k]) : v.alive;
        const t0c = Math.max(0, tAlive - t4 - t3 - t2 - t1);

        let rem = owed;
        const take4 = Math.min(rem, t4); rem -= take4;
        const take3 = Math.min(rem, t3); rem -= take3;
        const take2 = Math.min(rem, t2); rem -= take2;
        const take1 = Math.min(rem, t1); rem -= take1;
        const take0 = Math.min(rem, t0c);

        gb.killP4[k] = t4 > 0 ? Math.min(1, take4 / t4) : 0;
        gb.killP3[k] = t3 > 0 ? Math.min(1, take3 / t3) : 0;
        gb.killP2[k] = t2 > 0 ? Math.min(1, take2 / t2) : 0;
        gb.killP1[k] = t1 > 0 ? Math.min(1, take1 / t1) : 0;
        gb.killP0[k] = t0c > 0 ? Math.min(1, take0 / t0c) : 0;

        const killed = Math.min(v.alive, owed);
        v.alive -= killed;
        this.deadCount += killed;
        forms[k].live = v.alive;
      }
      this.timing.deaths += performance.now() - t0;
      return;
    }
    const t0 = performance.now();
    const S = this.S, X = S.x[S.cur], Y = S.y[S.cur];
    const t4 = this.tier4, t3 = this.tier3, t2 = this.tier2, t1 = this.tier1;
    const front = S.front, navCols = S.navCols, navRows = S.navRows, navCell = S.navCell;
    for (let k = 0; k < visuals.length; k++) {
      const v = visuals[k];
      if (!v || v.initialCount <= 0) continue;
      const count = Math.max(0, counts[k]);
      let targetDead = Math.round(v.total * (1 - Math.min(1, count / v.initialCount)));
      if (count > 0) targetDead = Math.min(targetDead, v.total - 1);
      let owed = targetDead - (v.total - v.alive);
      const m = this.memberCount[k];
      if (owed <= 0 || m <= 0) continue;
      const list = this.members[k];
      let n4 = 0, n3 = 0, n2 = 0, n1 = 0;
      for (let idx = 0; idx < m; idx++) {
        const r = list[idx];
        const fr = front[r];
        if (fr === 4) t4[n4++] = r;
        else if (fr === 3) t3[n3++] = r;
        else if (fr === 2) t2[n2++] = r;
        else if (fr === 1) t1[n1++] = r;
      }
      let draw = 0;
      const kill = (pick: number) => {
        this.removeMember(pick);
        const p = ps[pick];
        p.dead = true;
        p.x = X[pick] + (hash(pick * 5 + 1) - 0.5) * forms[k].gap * 0.7;
        p.y = Y[pick] + (hash(pick * 5 + 2) - 0.5) * forms[k].gap * 0.7;
        if (v.slotOwner[p.slot] === pick) v.slotOwner[p.slot] = -1;
        v.alive--;
        owed--;
      };
      while (owed > 0 && (n4 + n3 + n2 + n1) > 0 && this.memberCount[k] > 0) {
        const hval = hash(tick * 7919 + k * 104729 + draw++);
        let pick: number;
        if (n4 > 0) { const j = Math.floor(hval * n4); pick = t4[j]; t4[j] = t4[--n4]; }
        else if (n3 > 0) { const j = Math.floor(hval * n3); pick = t3[j]; t3[j] = t3[--n3]; }
        else if (n2 > 0) { const j = Math.floor(hval * n2); pick = t2[j]; t2[j] = t2[--n2]; }
        else { const j = Math.floor(hval * n1); pick = t1[j]; t1[j] = t1[--n1]; }
        kill(pick);
      }
      if (owed > 0 && this.memberCount[k] > 0) {
        const tm = forms[k].team === 'PLAYER' ? 0 : 1;
        const rem = this.memberCount[k];
        if (S.fieldOk[tm]) {
          const dist = S.fDist[tm];
          let minD = Infinity;
          for (let idx = 0; idx < rem; idx++) {
            const r = list[idx];
            const cx = Math.min(navCols - 1, Math.max(0, Math.floor(X[r] / navCell)));
            const cy = Math.min(navRows - 1, Math.max(0, Math.floor(Y[r] / navCell)));
            const d = dist[cy * navCols + cx];
            if (d < minD) minD = d;
          }
          if (minD < Infinity) {
            this.ringCnt.fill(0);
            for (let idx = 0; idx < rem; idx++) {
              const r = list[idx];
              const cx = Math.min(navCols - 1, Math.max(0, Math.floor(X[r] / navCell)));
              const cy = Math.min(navRows - 1, Math.max(0, Math.floor(Y[r] / navCell)));
              const d = dist[cy * navCols + cx];
              const bin = d < Infinity ? Math.min(63, Math.floor(Math.max(0, d - minD) * 0.5)) : 63;
              this.ringCnt[bin]++;
            }
            let maxBin = 63;
            let acc = 0;
            for (let b = 0; b < 64; b++) {
              acc += this.ringCnt[b];
              if (acc >= owed) { maxBin = b; break; }
            }
            this.ringOff[0] = 0;
            this.ringCur[0] = 0;
            for (let b = 1; b <= maxBin; b++) {
              this.ringOff[b] = this.ringOff[b - 1] + this.ringCnt[b - 1];
              this.ringCur[b] = this.ringOff[b];
            }
            for (let idx = 0; idx < rem; idx++) {
              const r = list[idx];
              const cx = Math.min(navCols - 1, Math.max(0, Math.floor(X[r] / navCell)));
              const cy = Math.min(navRows - 1, Math.max(0, Math.floor(Y[r] / navCell)));
              const d = dist[cy * navCols + cx];
              const bin = d < Infinity ? Math.min(63, Math.floor(Math.max(0, d - minD) * 0.5)) : 63;
              if (bin <= maxBin) this.ringBuf[this.ringCur[bin]++] = r;
            }
            for (let bin = 0; bin <= maxBin && owed > 0; bin++) {
              const start = this.ringOff[bin];
              let len = this.ringCnt[bin];
              while (owed > 0 && len > 0 && this.memberCount[k] > 0) {
                const hval = hash(tick * 7919 + k * 104729 + draw++);
                const j = start + Math.floor(hval * len);
                const pick = this.ringBuf[j];
                this.ringBuf[j] = this.ringBuf[start + --len];
                kill(pick);
              }
            }
          }
        }
        while (owed > 0 && this.memberCount[k] > 0) {
          const hval = hash(tick * 7919 + k * 104729 + draw++);
          kill(list[Math.floor(hval * this.memberCount[k])]);
        }
      }
      forms[k].live = v.alive;
    }
    this.timing.deaths += performance.now() - t0;
  }

  /** Where each man stands now (flat arrays, for drawing straight from them). */
  get state(): SwarmState | null { return this.inited ? this.S : null; }

  /** A fingerprint of every man's position (determinism checks). */
  fingerprint(): number {
    const S = this.S;
    let h = 0x811c9dc5;
    const X = new Int32Array(S.x[S.cur].buffer, S.x[S.cur].byteOffset, S.n), Y = new Int32Array(S.y[S.cur].buffer, S.y[S.cur].byteOffset, S.n);
    for (let i = 0; i < S.n; i++) { h = Math.imul(h ^ X[i], 16777619); h = Math.imul(h ^ Y[i], 16777619); h = Math.imul(h ^ S.alive[i], 16777619); }
    return h >>> 0;
  }

  dispose() {
    this.pool?.dispose();
    this.pool = null;
    this.gpu?.dispose();
    this.gpu = null;
    this.navWorker?.terminate();
    this.navWorker = null;
    deathWatch.on = null;
  }
}
