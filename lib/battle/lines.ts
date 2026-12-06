import type { StackVisual } from './deaths';
import type { Formation } from './formations';
import type { Nav } from './nav';
import { RULES } from './rules';
import type { BattleParticle } from './types';

/**
 * Soldiers who keep their place in the line (trial, behind the `motion=lines` switch; lib/battle/motion.ts).
 *
 * Built from docs/research/2026-12-05-formation-numbers-and-recommendation.md section 6 (slots, not crowd physics):
 *  - every man walks to his own place in his block (his slot), never to the man in front or to an enemy;
 *  - he moves like a man: at his block's pace, a little faster to catch up, never faster than a run, and he cannot
 *    turn on the spot (speed and acceleration are capped), so nothing jumps or zig-zags;
 *  - the block's place comes from the rules in 100 ms ticks; here it glides between ticks so the march is even;
 *  - in contact the front ranks hold their line and surge a little forward and back (Sabin's "micro-pulse"); a man who
 *    falls is replaced by the man behind him in the same file (lib/battle/deaths.ts closeRanks, Burnod/Rawlins);
 *  - when a block narrows for a street, the men are re-slotted in their order (front to back, left to right), so the
 *    front files in and the rear waits instead of men crossing each other; men do not walk backwards in formation;
 *  - no man stands in a building: a place inside one moves to the nearest open ground, and a step into a wall slides
 *    along it;
 *  - two men never stand closer than about 0.6 of the spacing (a light push-out after each frame);
 *  - a routed block breaks up: every man runs off on his own line at his own pace (fixed per man, no dice per frame).
 * Picture only: the rules (lib/battle/live.ts) never read where a soldier stands, so the battle's result is unchanged.
 */

/** 0..1 from an integer, fixed per man: his own small differences, the same every frame. */
const hash = (n: number) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};

/** Longest single movement step, battle ms (high playback speeds are cut into steps this long). */
const SUBSTEP_MS = 34;
/** ms a man takes to close most of the gap to his place. */
const ARRIVE_MS = 450;
/** ms from standing to full pace. */
const ACCEL_MS = 380;
/** Slowest a man in formation steps backwards, share of his pace (the rear waits, it does not walk back). */
const BACK_SHARE = 0.3;
/** Closest two men may stand, share of the spacing (dots are drawn 0.55 of it wide). */
const PERSONAL = 0.6;
/** ms over which a man steps aside from a neighbour standing too close. */
const SIDESTEP_MS = 300;
/** Furthest back (in ranks) a man is moved in his file to find a free place behind a building. */
const MAX_SKIP = 40;

export class LinesCrowd {
  /** Men's personal offset from their place, share of the spacing at discipline 0 (a bench slider; 0 = exact grid). */
  disorder = 0.06;
  private nf = 0;
  // The block's place as drawn: it glides from where it was to where the rules put it.
  private ax = new Float64Array(0);
  private ay = new Float64Array(0);
  private fromX = new Float64Array(0);
  private fromY = new Float64Array(0);
  private toX = new Float64Array(0);
  private toY = new Float64Array(0);
  private blend = new Float64Array(0);
  private dur = new Float64Array(0);
  private since = new Float64Array(0);
  private fx = new Float64Array(0);
  private fy = new Float64Array(0);
  private files = new Int32Array(0);
  /** Per block, per slot: the rank the man actually stands in (places inside buildings are skipped, file by file). */
  private standRank: Int32Array[] = [];
  private started = false;
  private clock = 0;
  // Push-out grid.
  private cell = 4;
  private cols = 1;
  private rows = 1;
  private head = new Int32Array(1);
  private next = new Int32Array(0);
  private pushX = new Float32Array(0);
  private pushY = new Float32Array(0);
  private width = 0;
  private height = 0;
  /** Open cells joined to the field's main open ground (sealed courtyards count as walls), and for every other cell the
   *  nearest such cell. Re-read every few seconds, since falling buildings open new ground. */
  private reach: Uint8Array | null = null;
  private nearReach: Int32Array | null = null;
  private reachAt = -1e9;
  private reachNav: Nav | null = null;

  configure(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.started = false;
    this.nf = 0;
    this.clock = 0;
    this.reach = null;
    this.nearReach = null;
    this.reachNav = null;
  }

  private ensure(forms: Formation[], n: number) {
    if (this.nf !== forms.length) {
      const k = forms.length;
      this.nf = k;
      this.ax = new Float64Array(k); this.ay = new Float64Array(k);
      this.fromX = new Float64Array(k); this.fromY = new Float64Array(k);
      this.toX = new Float64Array(k); this.toY = new Float64Array(k);
      this.blend = new Float64Array(k); this.dur = new Float64Array(k).fill(RULES.tickMs); this.since = new Float64Array(k);
      this.fx = new Float64Array(k); this.fy = new Float64Array(k);
      this.files = new Int32Array(k);
      this.standRank = forms.map(() => new Int32Array(0));
      for (const f of forms) {
        const i = f.index;
        this.ax[i] = this.fromX[i] = this.toX[i] = f.x;
        this.ay[i] = this.fromY[i] = this.toY[i] = f.y;
        this.fx[i] = f.fx; this.fy[i] = f.fy;
        this.files[i] = f.files;
      }
    }
    if (this.next.length !== n) { this.next = new Int32Array(n); this.pushX = new Float32Array(n); this.pushY = new Float32Array(n); }
    let gap = 0;
    for (const f of forms) gap = Math.max(gap, f.gap);
    const cell = Math.max(1, gap * 1.2);
    const cols = Math.ceil(this.width / cell) + 3, rows = Math.ceil(this.height / cell) + 3;
    if (cell !== this.cell || cols !== this.cols || rows !== this.rows) {
      this.cell = cell; this.cols = cols; this.rows = rows;
      this.head = new Int32Array(cols * rows);
    }
  }

  /** Where the block is drawn this frame: between the rules' last two placings, and its facing likewise. */
  private glide(forms: Formation[], ms: number) {
    for (const f of forms) {
      const i = f.index;
      this.since[i] += ms;
      if (f.x !== this.toX[i] || f.y !== this.toY[i]) {
        this.fromX[i] = this.ax[i]; this.fromY[i] = this.ay[i];
        this.toX[i] = f.x; this.toY[i] = f.y;
        // Glide over the time between the last two placings (100 ms at 1x), so the pace is even.
        this.dur[i] = Math.min(400, Math.max(16, this.since[i]));
        this.blend[i] = 0;
        this.since[i] = 0;
      }
      this.blend[i] = Math.min(this.dur[i], this.blend[i] + ms);
      const k = this.blend[i] / this.dur[i];
      this.ax[i] = this.fromX[i] + (this.toX[i] - this.fromX[i]) * k;
      this.ay[i] = this.fromY[i] + (this.toY[i] - this.fromY[i]) * k;
      // Facing turns smoothly toward the rules' facing (real pieces wheel; old blocks never turn).
      const t = Math.min(1, ms / 150);
      let nx = this.fx[i] + (f.fx - this.fx[i]) * t, ny = this.fy[i] + (f.fy - this.fy[i]) * t;
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;
      this.fx[i] = nx; this.fy[i] = ny;
    }
  }

  /** The block narrowed or widened: men take the new places in their own order, so nobody crosses another. */
  private regrid(f: Formation, v: StackVisual, ps: BattleParticle[]) {
    const i = f.index;
    const ax = this.ax[i], ay = this.ay[i], fx = this.fx[i], fy = this.fy[i];
    const ids: number[] = [];
    for (let s = 0; s < v.slotOwner.length; s++) if (v.slotOwner[s] >= 0) ids.push(v.slotOwner[s]);
    const back = (id: number) => -((ps[id].x - ax) * fx + (ps[id].y - ay) * fy);
    const side = (id: number) => (ps[id].x - ax) * -fy + (ps[id].y - ay) * fx;
    ids.sort((a, b) => back(a) - back(b));
    v.slotOwner.fill(-1);
    for (let r = 0; r * f.files < ids.length; r++) {
      const rank = ids.slice(r * f.files, (r + 1) * f.files).sort((a, b) => side(a) - side(b));
      for (let k = 0; k < rank.length; k++) {
        const slot = r * f.files + k;
        v.slotOwner[slot] = rank[k];
        ps[rank[k]].slot = slot;
      }
    }
    this.files[i] = f.files;
  }

  private readReach(nav: Nav) {
    const g = nav.g;
    const n = g.cols * g.rows;
    const comp = new Int32Array(n).fill(-1);
    const q = new Int32Array(n);
    let best = -1, bestSize = 0, label = 0;
    for (let s0 = 0; s0 < n; s0++) {
      if (comp[s0] >= 0 || g.kind[s0] >= 3) continue;
      let h = 0, t = 0;
      q[t++] = s0; comp[s0] = label;
      while (h < t) {
        const c = q[h++], x = c % g.cols, y = (c / g.cols) | 0;
        if (x > 0 && comp[c - 1] < 0 && g.kind[c - 1] < 3) { comp[c - 1] = label; q[t++] = c - 1; }
        if (x < g.cols - 1 && comp[c + 1] < 0 && g.kind[c + 1] < 3) { comp[c + 1] = label; q[t++] = c + 1; }
        if (y > 0 && comp[c - g.cols] < 0 && g.kind[c - g.cols] < 3) { comp[c - g.cols] = label; q[t++] = c - g.cols; }
        if (y < g.rows - 1 && comp[c + g.cols] < 0 && g.kind[c + g.cols] < 3) { comp[c + g.cols] = label; q[t++] = c + g.cols; }
      }
      if (t > bestSize) { bestSize = t; best = label; }
      label++;
    }
    const reach = new Uint8Array(n);
    const near = new Int32Array(n).fill(-1);
    let h = 0, t = 0;
    for (let c = 0; c < n; c++) if (comp[c] === best) { reach[c] = 1; near[c] = c; q[t++] = c; }
    while (h < t) {
      const c = q[h++], x = c % g.cols, y = (c / g.cols) | 0;
      const visit = (d: number) => { if (near[d] < 0) { near[d] = near[c]; q[t++] = d; } };
      if (x > 0) visit(c - 1);
      if (x < g.cols - 1) visit(c + 1);
      if (y > 0) visit(c - g.cols);
      if (y < g.rows - 1) visit(c + g.cols);
    }
    this.reach = reach;
    this.nearReach = near;
    this.reachNav = nav;
    this.reachAt = this.clock;
  }

  /** Can a man stand at (x, y): open ground joined to the field's main open area (off the grid counts as open). */
  private standable(nav: Nav, x: number, y: number) {
    const g = nav.g;
    const cx = Math.floor(x / g.cell), cy = Math.floor(y / g.cell);
    if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) return true;
    return this.reach ? this.reach[cy * g.cols + cx] === 1 : !nav.blocked(x, y);
  }

  /** The middle of the nearest standable cell to (x, y), into `out`. */
  private nearestStandable(nav: Nav, x: number, y: number, out: { x: number; y: number }) {
    const g = nav.g;
    const cx = Math.floor(x / g.cell), cy = Math.floor(y / g.cell);
    if (!this.nearReach || cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) return false;
    const c = this.nearReach[cy * g.cols + cx];
    if (c < 0) return false;
    out.x = ((c % g.cols) + 0.5) * g.cell;
    out.y = (((c / g.cols) | 0) + 0.5) * g.cell;
    return true;
  }

  /**
   * A block on top of a building: the places inside it are skipped, file by file, so the men of that file stand in the
   * next free places behind it (the block flows round the house and closes up again past it) instead of all crowding
   * onto the one open spot nearest the wall.
   */
  private layout(forms: Formation[], visuals: StackVisual[] | null, nav: Nav | null) {
    if (!visuals) return;
    if (nav && (this.reachNav !== nav || this.clock - this.reachAt > 3000)) this.readReach(nav);
    for (const f of forms) {
      const v = visuals[f.index];
      if (!v || f.live <= 0) continue;
      let sr = this.standRank[f.index];
      if (sr.length !== v.slotOwner.length) sr = this.standRank[f.index] = new Int32Array(v.slotOwner.length);
      const ranks = Math.ceil(v.slotOwner.length / f.files);
      if (!nav || f.isFlying) {
        for (let s = 0; s < sr.length; s++) sr[s] = Math.floor(s / f.files);
        continue;
      }
      const i = f.index, fx = this.fx[i], fy = this.fy[i];
      for (let file = 0; file < f.files; file++) {
        const lateral = (file - (f.files - 1) / 2) * f.gap;
        const bx = this.ax[i] - fy * lateral, by = this.ay[i] + fx * lateral;
        let at = 0;
        for (let r = 0; r < ranks; r++) {
          const s = r * f.files + file;
          if (s >= v.slotOwner.length) break;
          // The next free rank in this file, at most MAX_SKIP ranks further back; past that he stands at his own
          // place and is sent to the nearest open ground (target()).
          let tries = 0, k = at;
          while (tries++ < MAX_SKIP && !this.standable(nav, bx - fx * k * f.gapY, by - fy * k * f.gapY)) k++;
          if (tries <= MAX_SKIP) at = k;
          sr[s] = at;
          if (v.slotOwner[s] >= 0) at++;
        }
      }
    }
  }

  /** Where man `p` of block `f` should stand now, written into `out`. */
  private target(p: BattleParticle, f: Formation, nav: Nav | null, out: { x: number; y: number }) {
    const i = f.index;
    const fx = this.fx[i], fy = this.fy[i];
    const file = p.slot % f.files;
    const rank = Math.floor(p.slot / f.files);
    const lateral = (file - (f.files - 1) / 2) * f.gap;
    const sr = this.standRank[i];
    let back = (sr && p.slot < sr.length ? sr[p.slot] : rank) * f.gapY;
    // In contact the two front ranks surge forward and back a little, each file at its own slow rhythm.
    if (f.state === 'ENGAGED' && f.role === 'MELEE' && rank < 2) {
      const period = 1500 + 1700 * hash(file * 31 + i * 977);
      back -= f.gap * 0.22 * Math.sin((this.clock * 2 * Math.PI) / period + file * 0.45 + hash(file + i * 13) * 6);
    }
    const amp = this.disorder * (1.3 - f.discipline) * f.gap;
    out.x = this.ax[i] - fy * lateral - fx * back + (hash(p.id * 2 + 1) - 0.5) * 2 * amp;
    out.y = this.ay[i] + fx * lateral - fy * back + (hash(p.id * 2 + 2) - 0.5) * 2 * amp;
    if (nav && !p.isFlying && !this.standable(nav, out.x, out.y)) {
      const o = { x: 0, y: 0 };
      if (this.nearestStandable(nav, out.x, out.y, o) || nav.pushOut(out.x, out.y, o)) {
        // Several men can be sent to the same open cell: each takes his own spot in it.
        const c = nav.g.cell * 0.4;
        out.x = o.x + (hash(p.id * 3 + 5) - 0.5) * 2 * c;
        out.y = o.y + (hash(p.id * 3 + 6) - 0.5) * 2 * c;
      }
    }
  }

  step(ps: BattleParticle[], forms: Formation[], ms: number, visuals: StackVisual[] | null, nav: Nav | null) {
    if (ms <= 0) return;
    this.ensure(forms, ps.length);
    const tgt = { x: 0, y: 0 };

    if (!this.started) {
      // First frame: every man appears at his place (deployment showed blocks, not men), out of any building.
      this.started = true;
      this.layout(forms, visuals, nav);
      for (const p of ps) {
        if (p.dead) continue;
        this.target(p, forms[p.stackIndex], nav, tgt);
        p.x = tgt.x; p.y = tgt.y; p.vx = 0; p.vy = 0;
      }
    }

    // Who stands too close to whom, once per frame: each man sidesteps through his own steering (below), so his speed
    // and turning limits apply to it too and nobody is shoved back and forth.
    this.crowding(ps, forms);
    const steps = Math.max(1, Math.ceil(ms / SUBSTEP_MS));
    const dt = ms / steps;
    for (let s = 0; s < steps; s++) {
      this.clock += dt;
      this.glide(forms, dt);
      if (visuals) for (const f of forms) if (f.files !== this.files[f.index] && f.live > 0) this.regrid(f, visuals[f.index], ps);
      if (s === 0) this.layout(forms, visuals, nav);
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.dead) continue;
        const f = forms[p.stackIndex];
        const k = f.index;
        let dvx: number, dvy: number, vmax: number, accel: number;
        if (f.state === 'ROUTING') {
          // Broken: each man runs on his own line away from the enemy, at his own pace.
          const a = (hash(p.id * 7 + 3) - 0.5) * 1.2;
          const c = Math.cos(a), sn = Math.sin(a);
          const ux = -this.fx[k], uy = -this.fy[k];
          vmax = f.speed * 1.3 * (0.8 + 0.4 * hash(p.id * 5 + 11));
          dvx = (ux * c - uy * sn) * vmax;
          dvy = (ux * sn + uy * c) * vmax;
          accel = vmax / 700;
        } else {
          this.target(p, f, nav, tgt);
          // The block's own motion this moment (it glides between the rules' ticks), plus a pull toward his place.
          const bvx = (this.toX[k] - this.fromX[k]) / this.dur[k] * (this.blend[k] < this.dur[k] ? 1 : 0);
          const bvy = (this.toY[k] - this.fromY[k]) / this.dur[k] * (this.blend[k] < this.dur[k] ? 1 : 0);
          const ex = tgt.x - p.x, ey = tgt.y - p.y;
          dvx = bvx + ex / ARRIVE_MS + this.pushX[i] / SIDESTEP_MS;
          dvy = bvy + ey / ARRIVE_MS + this.pushY[i] / SIDESTEP_MS;
          const far = Math.hypot(ex, ey) > f.gap * 1.5;
          // His block's pace (a little more to catch up), a run when far from his place, never more than a run.
          const run = f.speed * RULES.chargeSpeedMult * 1.2;
          vmax = Math.min(run, Math.max(Math.hypot(bvx, bvy) * 1.25, f.speed * (far ? RULES.chargeSpeedMult : 1)));
          const d = Math.hypot(dvx, dvy);
          if (d > vmax) { dvx *= vmax / d; dvy *= vmax / d; }
          // Men in formation do not walk backwards: the rear waits while the front moves on.
          const fwd = dvx * this.fx[k] + dvy * this.fy[k];
          const blockFwd = bvx * this.fx[k] + bvy * this.fy[k];
          const least = Math.min(-BACK_SHARE * f.speed, blockFwd);
          if (fwd < least) { dvx += (least - fwd) * this.fx[k]; dvy += (least - fwd) * this.fy[k]; }
          accel = Math.max(vmax, f.speed) / ACCEL_MS;
        }
        // No man changes speed or direction faster than his legs allow.
        let ddx = dvx - p.vx, ddy = dvy - p.vy;
        const dd = Math.hypot(ddx, ddy), lim = accel * dt;
        if (dd > lim) { ddx *= lim / dd; ddy *= lim / dd; }
        p.vx += ddx; p.vy += ddy;
        const nx = p.x + p.vx * dt, ny = p.y + p.vy * dt;
        if (nav && !p.isFlying && !nav.blocked(p.x, p.y) && nav.blocked(nx, ny)) {
          // A wall ahead: slide along it.
          if (!nav.blocked(nx, p.y)) { p.x = nx; p.vy *= 0.3; }
          else if (!nav.blocked(p.x, ny)) { p.y = ny; p.vx *= 0.3; }
          else { p.vx *= 0.3; p.vy *= 0.3; }
        } else {
          p.x = nx; p.y = ny;
        }
      }
    }
  }

  /**
   * Two men closer than PERSONAL x spacing: how far each should step aside (half the overlap each, summed over his
   * neighbours) into pushX/pushY. Applied as steering in step(), never as a jump.
   */
  private crowding(ps: BattleParticle[], forms: Formation[]) {
    const { cell, cols, rows, head, next, pushX, pushY } = this;
    head.fill(-1);
    pushX.fill(0);
    pushY.fill(0);
    const cx = (x: number) => Math.min(cols - 1, Math.max(0, Math.floor(x / cell) + 1));
    const cy = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor(y / cell) + 1));
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      const c = cy(p.y) * cols + cx(p.x);
      next[i] = head[c];
      head[c] = i;
    }
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      const gp = forms[p.stackIndex].gap;
      const x0 = cx(p.x), y0 = cy(p.y);
      for (let yy = Math.max(0, y0 - 1); yy <= Math.min(rows - 1, y0 + 1); yy++) {
        for (let xx = Math.max(0, x0 - 1); xx <= Math.min(cols - 1, x0 + 1); xx++) {
          for (let j = head[yy * cols + xx]; j >= 0; j = next[j]) {
            if (j <= i) continue;
            const q = ps[j];
            if (q.dead || q.isFlying !== p.isFlying) continue;
            const min = PERSONAL * Math.min(gp, forms[q.stackIndex].gap);
            const dx = q.x - p.x, dy = q.y - p.y;
            const d2 = dx * dx + dy * dy;
            if (d2 >= min * min) continue;
            const d = Math.sqrt(d2);
            const push = (min - d) * 0.5;
            const ux = d > 1e-6 ? dx / d : hash(i) - 0.5, uy = d > 1e-6 ? dy / d : hash(j) - 0.5;
            pushX[i] -= ux * push; pushY[i] -= uy * push;
            pushX[j] += ux * push; pushY[j] += uy * push;
          }
        }
      }
    }
  }
}
