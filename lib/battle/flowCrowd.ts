import type { Formation } from './formations';
import { slotPosition } from './formations';
import type { Nav, SeededField } from './nav';
import type { BattleParticle, Team } from './types';

/**
 * Free walk (trial, behind `motion=flow`; lib/battle/motion.ts). Step 1 of "make them move first" (Boris, 2026-12-06).
 *
 * Every soldier on foot walks by himself, as the zombies of a horde game do (its pursuit field, read from the decompiled
 * game: one distance field grown from every target, each zombie stepping down it where it stands):
 *  - one route field per side, grown from every living enemy soldier's cell and rebuilt every second (lib/battle/nav.ts
 *    seededField); each soldier reads the walking direction at his own position (nav.flowAt), so a block is never
 *    steered by one point and never has to squeeze its width into a street (docs/perf/2026-12-06-why-motion-is-sporadic-v2.md
 *    D1, D2);
 *  - he keeps a man's distance from his own side's soldiers (a push away from anyone closer than 0.75 of the spacing);
 *  - he moves like a man: speed capped at a run, acceleration capped, everything per millisecond, so a long frame or 2
 *    ticks in one frame change nothing (D8, D9);
 *  - he never enters a building or water: a step into one slides along the wall (no push-out every frame, D6); a soldier
 *    deployed inside one is moved out once, before the first step (D5);
 *  - melee men stop at arm's length (one spacing) from the nearest enemy soldier and stand there; shooters stand once
 *    their block is in range (the rules' state);
 *  - a routed block's men run down the field the other way, each at his own fixed pace.
 * The block the rules fight with is measured from its men (syncBlocks), so the rules and the picture never disagree.
 * Flyers keep the old block movement and follow their slots, capped.
 */

/** 0..1 from an integer, fixed per man. */
const hash = (n: number) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};

/** Longest single movement step, battle ms. */
const SUBSTEP_MS = 100;
/** ms from standing to full pace. */
const ACCEL_MS = 400;
/** Fastest a man may move, share of his block's pace (the charge runs at 2x; RULES.chargeSpeedMult). */
const MAX_PACE = 2.2;
/** A route field is rebuilt this often, battle ms (each side in turn). */
const FIELD_MS = 1000;
/** Closest two men of one side stand, share of their block's spacing. */
const PERSONAL = 0.75;
/** Melee men stop this far from the nearest enemy soldier, share of their spacing. */
const HOLD = 0.9;
/** Within this many hold distances a melee man leaves the route and goes straight for the nearest enemy. */
const CLOSE_IN = 2.5;

/** Most a measured block's facing turns per rules tick (0.15 rad = 8.6 degrees per 100 ms). */
const TURN_PER_TICK = 0.15;

const TEAMS: Team[] = ['PLAYER', 'ENEMY'];

export class FlowCrowd {
  private fields: (SeededField | undefined)[] = [undefined, undefined];
  private sinceField = [FIELD_MS, FIELD_MS / 2];
  private seeds = new Int32Array(0);
  private snapped = false;
  private fill = new Int32Array(0);
  // Spatial grid per side: counting sort of soldier indices by cell (as the horde game's sort does).
  private cell = 8;
  private cols = 1;
  private rows = 1;
  private start: [Int32Array, Int32Array] = [new Int32Array(2), new Int32Array(2)];
  private order: [Int32Array, Int32Array] = [new Int32Array(0), new Int32Array(0)];
  /** The ground outline of each block as measured from its men (px), read by lib/battle/live.ts rect(). */
  shapeW = new Float64Array(0);
  shapeD = new Float64Array(0);
  /** 1 = this block's shape comes from its men (real pieces on foot in flow mode). */
  measured = new Uint8Array(0);
  /**
   * True while a live battle (lib/battle/live.ts) walks the men in its own 100 ms ticks: walking is what the rules fight
   * with now, so it runs on the rules' clock (same in auto-resolve and on screen, whatever the frame rate). The picture
   * then only draws them. False before and after the battle, when the frame loop walks them.
   */
  driven = false;
  /** At least one syncBlocks done. */
  everMeasured = false;
  /**
   * Where each man really stands (px): what the rules, the route fields and the spacing use. The drawn dot (p.x, p.y)
   * follows it smoothly every frame (present), so a 100 ms rules step is not drawn as a jump (v2 doc D9).
   */
  private rx = new Float64Array(0);
  private ry = new Float64Array(0);
  private shownX = new Float64Array(0);
  private shownY = new Float64Array(0);
  private hasTrue = false;
  private snapShown = false;
  /**
   * Drawing between rules steps: each drawn dot glides from where it was shown when the last batch of ticks began
   * (fromX/Y) to its man's true position after them, over the battle time those ticks covered (one batch behind), so a
   * steady walk is drawn at a steady speed (two ticks landing in one frame at 2x no longer give surge-and-coast).
   */
  private fromX = new Float64Array(0);
  private fromY = new Float64Array(0);
  private batchMs = 0;
  private sinceBatch = 0;
  private frameSeen = true;

  configure(width: number, height: number, formations: Formation[], particleCount: number) {
    let gap = 0;
    for (const f of formations) if (!f.isFlying) gap = Math.max(gap, f.gap0);
    this.cell = Math.max(2, gap * 1.1);
    this.cols = Math.ceil(width / this.cell) + 2;
    this.rows = Math.ceil(height / this.cell) + 2;
    for (let t = 0; t < 2; t++) {
      this.start[t] = new Int32Array(this.cols * this.rows + 1);
      this.order[t] = new Int32Array(particleCount);
    }
    this.seeds = new Int32Array(particleCount);
    this.fill = new Int32Array(this.cols * this.rows);
    this.fields = [undefined, undefined];
    this.sinceField = [FIELD_MS, FIELD_MS / 2];
    this.snapped = false;
    this.shapeW = new Float64Array(formations.length);
    this.shapeD = new Float64Array(formations.length);
    this.measured = new Uint8Array(formations.length);
    this.rx = new Float64Array(particleCount);
    this.ry = new Float64Array(particleCount);
    this.shownX = new Float64Array(particleCount);
    this.shownY = new Float64Array(particleCount);
    this.fromX = new Float64Array(particleCount);
    this.fromY = new Float64Array(particleCount);
    this.batchMs = 0; this.sinceBatch = 0; this.frameSeen = true;
    this.hasTrue = false;
    this.snapShown = false;
    this.everMeasured = false;
  }

  /** Put the true positions into the particles (keeping the drawn ones aside) for the code below, which reads p.x / p.y. */
  private swapIn(ps: BattleParticle[]) {
    if (!this.hasTrue) { for (let i = 0; i < ps.length; i++) { this.rx[i] = ps[i].x; this.ry[i] = ps[i].y; } this.hasTrue = true; }
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      this.shownX[i] = p.x; this.shownY[i] = p.y;
      if (!p.dead) { p.x = this.rx[i]; p.y = this.ry[i]; }
    }
  }

  /** Keep the true positions and give the particles their drawn ones back. */
  private swapOut(ps: BattleParticle[]) {
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      this.rx[i] = p.x; this.ry[i] = p.y;
      if (!this.snapShown) { p.x = this.shownX[i]; p.y = this.shownY[i]; }
      else { this.fromX[i] = p.x; this.fromY[i] = p.y; }
    }
    this.snapShown = false;
  }

  /** Every display frame (`ms` battle ms): move each drawn dot along its glide from the batch's start to its man. */
  present(ps: BattleParticle[], forms: Formation[], ms: number) {
    if (!this.hasTrue || ms <= 0) return;
    this.frameSeen = true;
    this.sinceBatch += ms;
    const a = this.batchMs > 0 ? Math.min(1, this.sinceBatch / this.batchMs) : 1;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      p.x = this.fromX[i] + (this.rx[i] - this.fromX[i]) * a;
      p.y = this.fromY[i] + (this.ry[i] - this.fromY[i]) * a;
    }
    void forms;
  }

  private cellOf(x: number, y: number) {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    return cy * this.cols + cx;
  }

  /** Counting sort of each side's living soldiers into the grid. */
  private sort(ps: BattleParticle[]) {
    for (let t = 0; t < 2; t++) {
      const start = this.start[t], order = this.order[t];
      start.fill(0);
      const team = TEAMS[t];
      for (const p of ps) if (!p.dead && p.team === team) start[this.cellOf(p.x, p.y) + 1]++;
      for (let c = 1; c < start.length; c++) start[c] += start[c - 1];
      const fill = this.fill;
      fill.set(start.subarray(0, start.length - 1));
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.dead || p.team !== team) continue;
        order[fill[this.cellOf(p.x, p.y)]++] = i;
      }
    }
  }

  /** Rebuild a side's route field from the cells of every living enemy soldier on foot (flyers if no one is on foot). */
  private buildField(t: number, ps: BattleParticle[], nav: Nav) {
    const enemy = TEAMS[1 - t];
    let n = 0;
    for (const pass of [false, true]) {
      for (const p of ps) {
        if (p.dead || p.team !== enemy || p.isFlying !== pass) continue;
        const c = nav.openCellNear(p.x, p.y);
        if (c >= 0) this.seeds[n++] = c;
      }
      if (n > 0) break;
    }
    this.fields[t] = n > 0 ? nav.seededField(this.seeds, n, this.fields[t]) : undefined;
  }

  /**
   * Deployment ignores the ground (lib/battle/host.ts autoHostDeploy): before the first step, move every man standing in
   * a building, or in a closed courtyard with no way out, to the nearest cell that has a way to the enemy (his side's
   * route field is finite there). One breadth-first pass per side over the whole grid finds that cell for every cell.
   */
  private snapOut(ps: BattleParticle[], nav: Nav) {
    const { cols, rows, cell } = nav.g;
    const n = cols * rows;
    for (let t = 0; t < 2; t++) {
      const fl = this.fields[t];
      if (!fl) continue;
      const near = new Int32Array(n).fill(-1);
      const q = new Int32Array(n);
      let h = 0, tl = 0;
      for (let i = 0; i < n; i++) if (Number.isFinite(fl.dist[i]) && nav.g.kind[i] < 3) { near[i] = i; q[tl++] = i; }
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
      const team = TEAMS[t];
      for (const p of ps) {
        if (p.dead || p.isFlying || p.team !== team) continue;
        const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
        if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
        const c = cy * cols + cx;
        if (near[c] === c || near[c] < 0) continue;
        const o = near[c];
        p.x = ((o % cols) + 0.2 + 0.6 * hash(p.id * 3 + 1)) * cell;
        p.y = (((o / cols) | 0) + 0.2 + 0.6 * hash(p.id * 3 + 2)) * cell;
        p.vx = 0; p.vy = 0;
      }
    }
  }

  step(ps: BattleParticle[], forms: Formation[], ms: number, nav: Nav | null) {
    if (ms <= 0) return;
    if (this.frameSeen) {
      // A new batch of ticks: glide from where the dots are drawn right now.
      for (let i = 0; i < ps.length; i++) { this.fromX[i] = ps[i].x; this.fromY[i] = ps[i].y; }
      this.batchMs = 0; this.sinceBatch = 0; this.frameSeen = false;
    }
    this.batchMs += ms;
    this.swapIn(ps);
    if (nav && !this.snapped) {
      for (let t = 0; t < 2; t++) { this.buildField(t, ps, nav); this.sinceField[t] = t === 0 ? 0 : FIELD_MS / 2; }
      this.snapOut(ps, nav);
      this.snapped = true;
      this.snapShown = true; // before the first frame of the fight: draw them where they now stand, no glide through walls
    }
    for (let left = ms; left > 1e-6; left -= SUBSTEP_MS) this.substep(ps, forms, Math.min(SUBSTEP_MS, left), nav);
    this.swapOut(ps);
  }

  private substep(ps: BattleParticle[], forms: Formation[], ms: number, nav: Nav | null) {
    if (nav) {
      for (let t = 0; t < 2; t++) {
        this.sinceField[t] += ms;
        if (this.sinceField[t] >= FIELD_MS || !this.fields[t]) { this.buildField(t, ps, nav); this.sinceField[t] = 0; }
      }
    }
    this.sort(ps);
    const dir = { x: 0, y: 0 };
    const slot = { x: 0, y: 0 };
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      const f = forms[p.stackIndex];
      const pace = f.speed * (0.93 + 0.14 * hash(p.id));
      const most = f.speed * MAX_PACE;
      let wx = 0, wy = 0; // the velocity he wants, px/ms

      if (p.isFlying || !f.real) {
        // Flyers (and the old fixed-size blocks) follow their place in the block, capped.
        slotPosition(f, p.slot, slot);
        const tx = slot.x + p.jx * 0.3 - p.x, ty = slot.y + p.jy * 0.3 - p.y;
        const d = Math.hypot(tx, ty);
        if (d > 1e-6) { const v = Math.min(most, d / 300); wx = (tx / d) * v; wy = (ty / d) * v; }
      } else if (f.state === 'ROUTING') {
        const fl = this.fields[p.team === 'PLAYER' ? 0 : 1];
        if (nav && fl && Number.isFinite(nav.flowAt(fl, p.x, p.y, dir)) && (dir.x || dir.y)) { wx = -dir.x; wy = -dir.y; }
        else { wx = -f.fx; wy = -f.fy; }
        const run = f.speed * 1.3 * (0.8 + 0.4 * hash(p.id + 7));
        wx *= run; wy *= run;
      } else {
        const t = p.team === 'PLAYER' ? 0 : 1;
        const hold = Math.max(f.contactPx, f.gap0 * HOLD);
        const fl0 = this.fields[t];
        // The route field already says how far the nearest enemy is (in cells, roads cost 0.6 a cell): only men within
        // reach of one look for him among the soldiers.
        const fd = nav && fl0 ? nav.flowAt(fl0, p.x, p.y, dir) : 0;
        const near = !nav || !fl0 || fd * nav.g.cell * 0.55 <= hold * CLOSE_IN + this.cell ? this.nearestEnemy(ps, 1 - t, p.x, p.y, hold * CLOSE_IN) : -1;
        const shooterInRange = f.role !== 'MELEE' && f.state === 'HOLDING';
        if (shooterInRange) {
          // stand
        } else if (near >= 0 && near_d2 < (hold * CLOSE_IN) ** 2) {
          if (near_d2 > hold * hold) {
            const q = ps[near];
            const d = Math.sqrt(near_d2);
            wx = ((q.x - p.x) / d) * pace; wy = ((q.y - p.y) / d) * pace;
          }
        } else {
          if (nav && fl0 && Number.isFinite(fd) && (dir.x || dir.y)) {
            const v = pace * nav.pace(p.x, p.y);
            wx = dir.x * v; wy = dir.y * v;
          } else if (near >= 0) {
            const q = ps[near];
            const d = Math.sqrt(near_d2) || 1;
            wx = ((q.x - p.x) / d) * pace; wy = ((q.y - p.y) / d) * pace;
          }
        }
      }

      // Keep a man's distance from his own side.
      if (!p.isFlying) {
        const r = f.gap0 * PERSONAL;
        this.separation(ps, p.team === 'PLAYER' ? 0 : 1, i, r, sep);
        wx += sep.x * pace * 1.2;
        wy += sep.y * pace * 1.2;
      }
      const wl = Math.hypot(wx, wy);
      if (wl > most) { wx *= most / wl; wy *= most / wl; }

      // Turn and speed up like a man: the velocity changes by at most a run's worth per ACCEL_MS.
      let ax = wx - p.vx, ay = wy - p.vy;
      const al = Math.hypot(ax, ay), amax = (most / ACCEL_MS) * ms;
      if (al > amax) { ax *= amax / al; ay *= amax / al; }
      p.vx += ax; p.vy += ay;
      const vl = Math.hypot(p.vx, p.vy);
      if (vl > most) { p.vx *= most / vl; p.vy *= most / vl; }

      const nx = p.x + p.vx * ms, ny = p.y + p.vy * ms;
      if (!nav || p.isFlying || !nav.blocked(nx, ny)) { p.x = nx; p.y = ny; }
      else if (!nav.blocked(nx, p.y)) { p.x = nx; p.vy *= 0.3; }
      else if (!nav.blocked(p.x, ny)) { p.y = ny; p.vx *= 0.3; }
      else { p.vx *= 0.3; p.vy *= 0.3; }
    }
  }

  /** Nearest living soldier of side `t` within the 3 x 3 grid cells round (x, y); its squared distance in `near_d2`. */
  private nearestEnemy(ps: BattleParticle[], t: number, x: number, y: number, radius: number): number {
    const start = this.start[t], order = this.order[t];
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    const r = Math.max(1, Math.ceil(radius / this.cell));
    let best = -1, bd = Infinity;
    for (let yy = Math.max(0, cy - r); yy <= Math.min(this.rows - 1, cy + r); yy++) {
      for (let xx = Math.max(0, cx - r); xx <= Math.min(this.cols - 1, cx + r); xx++) {
        const c = yy * this.cols + xx;
        for (let k = start[c]; k < start[c + 1]; k++) {
          const q = ps[order[k]];
          if (q.dead) continue;
          const d = (q.x - x) ** 2 + (q.y - y) ** 2;
          if (d < bd) { bd = d; best = order[k]; }
        }
      }
    }
    near_d2 = bd;
    return best;
  }

  /** Push (unit-less, about 0..few) away from own-side soldiers closer than `r`; at most 10 looked at. */
  private separation(ps: BattleParticle[], t: number, self: number, r: number, out: { x: number; y: number }) {
    out.x = 0; out.y = 0;
    const p = ps[self];
    const start = this.start[t], order = this.order[t];
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(p.x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(p.y / this.cell)));
    let seen = 0;
    const r2 = r * r;
    for (let yy = Math.max(0, cy - 1); yy <= Math.min(this.rows - 1, cy + 1) && seen < 10; yy++) {
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(this.cols - 1, cx + 1) && seen < 10; xx++) {
        const c = yy * this.cols + xx;
        for (let k = start[c]; k < start[c + 1] && seen < 10; k++) {
          const j = order[k];
          if (j === self) continue;
          const q = ps[j];
          const dx = p.x - q.x, dy = p.y - q.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r2) continue;
          seen++;
          if (d2 < 1e-9) { const a = hash(self * 31 + j) * Math.PI * 2; out.x += Math.cos(a); out.y += Math.sin(a); continue; }
          const d = Math.sqrt(d2);
          const push = (r - d) / r;
          out.x += (dx / d) * push;
          out.y += (dy / d) * push;
        }
      }
    }
  }

  /**
   * Measure each real block on foot from its men, for the rules (lib/battle/live.ts): facing toward its target block,
   * width and depth from the middle 90% of its men across and along that facing, front edge at the front of them
   * (shapeW / shapeD, read by lib/battle/live.ts rect).
   */
  syncBlocks(ps: BattleParticle[], forms: Formation[], targets: Int32Array) {
    if (!this.hasTrue) return;
    this.swapIn(ps);
    this.measure(ps, forms, targets);
    this.everMeasured = true;
    this.snapShown = false;
    this.swapOut(ps);
  }

  /**
   * Gap between two measured blocks, px: the distance between their nearest men (true positions), cached until the men
   * next move. A box round a crowd spread through streets reaches far beyond its men (Skeleton Warriors on Esplanade:
   * box 54 m from the Witch Hunters, nearest men 187 m), so range and contact are measured on the men themselves.
   * Searched among each block's 96 men nearest the other block's middle: it can only say "farther" than the truth, never
   * "nearer", so nobody strikes from out of reach. Also gives the midpoint of that nearest pair (for the fighting's
   * damage to buildings).
   */
  menGap(ps: BattleParticle[], i: number, j: number, mid?: { x: number; y: number }): number {
    const key = i < j ? i * 4096 + j : j * 4096 + i;
    let c = this.gapCache.get(key);
    if (!c) {
      const a = this.nearestTo(ps, i, this.cx[j], this.cy[j]), b = this.nearestTo(ps, j, this.cx[i], this.cy[i]);
      let best = Infinity, bi = -1, bj = -1;
      for (const p of a) for (const q of b) {
        const d = (this.rx[p] - this.rx[q]) ** 2 + (this.ry[p] - this.ry[q]) ** 2;
        if (d < best) { best = d; bi = p; bj = q; }
      }
      c = bi < 0 ? { d: Infinity, x: 0, y: 0 } : { d: Math.sqrt(best), x: (this.rx[bi] + this.rx[bj]) / 2, y: (this.ry[bi] + this.ry[bj]) / 2 };
      this.gapCache.set(key, c);
    }
    if (mid) { mid.x = c.x; mid.y = c.y; }
    return c.d;
  }

  /** Indices of block `i`'s (up to) 96 living men nearest to (x, y). */
  private nearestTo(ps: BattleParticle[], i: number, x: number, y: number): number[] {
    const idx: number[] = [], d: number[] = [];
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k];
      if (p.dead || p.stackIndex !== i) continue;
      idx.push(k); d.push((this.rx[k] - x) ** 2 + (this.ry[k] - y) ** 2);
    }
    if (idx.length <= 96) return idx;
    const order = Float64Array.from(d).sort();
    const cut = order[95];
    return idx.filter((_, k) => d[k] <= cut).slice(0, 96);
  }
  private gapCache = new Map<number, { d: number; x: number; y: number }>();
  private cx = new Float64Array(0);
  private cy = new Float64Array(0);

  private measure(ps: BattleParticle[], forms: Formation[], targets: Int32Array) {
    const n = forms.length;
    this.gapCache.clear();
    const sx = new Float64Array(n), sy = new Float64Array(n), cnt = new Int32Array(n);
    for (const p of ps) {
      if (p.dead) continue;
      sx[p.stackIndex] += p.x; sy[p.stackIndex] += p.y; cnt[p.stackIndex]++;
    }
    const cx = new Float64Array(n), cy = new Float64Array(n);
    for (let i = 0; i < n; i++) if (cnt[i]) { cx[i] = sx[i] / cnt[i]; cy[i] = sy[i] / cnt[i]; }
    this.cx = cx; this.cy = cy;
    // Each block's men along and across its facing, in typed arrays (sorted much faster than plain ones).
    const fwd = Array.from(cnt, c => new Float64Array(c)), side = Array.from(cnt, c => new Float64Array(c));
    const fill = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const f = forms[i];
      this.measured[i] = f.real && !f.isFlying && cnt[i] > 0 ? 1 : 0;
      if (!this.measured[i]) continue;
      const t = targets[i];
      if (t >= 0 && cnt[t] > 0) {
        const dx = cx[t] - cx[i], dy = cy[t] - cy[i];
        const l = Math.hypot(dx, dy);
        if (l > f.gap0) {
          // Turn toward it by at most TURN_PER_TICK, so the outline the rules fight with swings, not jumps.
          const want = Math.atan2(dy / l, dx / l), have = Math.atan2(f.fy, f.fx);
          let d = want - have;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          const a = have + Math.max(-TURN_PER_TICK, Math.min(TURN_PER_TICK, d));
          f.fx = Math.cos(a); f.fy = Math.sin(a);
        }
      }
    }
    for (const p of ps) {
      const i = p.stackIndex;
      if (p.dead || !this.measured[i]) continue;
      const f = forms[i];
      const dx = p.x - cx[i], dy = p.y - cy[i];
      fwd[i][fill[i]] = dx * f.fx + dy * f.fy;
      side[i][fill[i]++] = -dx * f.fy + dy * f.fx;
    }
    const q = (a: Float64Array, k: number) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * k)))];
    for (let i = 0; i < n; i++) {
      if (!this.measured[i]) continue;
      const f = forms[i];
      const a = fwd[i].sort(), s = side[i].sort();
      const a5 = q(a, 0.05), a95 = q(a, 0.95), s5 = q(s, 0.05), s95 = q(s, 0.95);
      const w = Math.max(f.gap0, s95 - s5 + f.gap0);
      const d = Math.max(f.gapY0, a95 - a5 + f.gapY0);
      const mid = (s5 + s95) / 2;
      f.x = cx[i] + f.fx * (a95 + f.gapY0 / 2) - f.fy * mid;
      f.y = cy[i] + f.fy * (a95 + f.gapY0 / 2) + f.fx * mid;
      // The block's own spacing (f.gap / f.gapY) is left alone: the dots are drawn sized by it (mapBattleLayer.ts), and
      // a crowd spreading through the streets must not make its men look bigger. The outline lives in shapeW / shapeD.
      this.shapeW[i] = w;
      this.shapeD[i] = d;
    }
  }
}

// Scratch shared by the methods above (one crowd steps at a time).
let near_d2 = Infinity;
const sep = { x: 0, y: 0 };
