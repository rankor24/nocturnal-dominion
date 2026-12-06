import { Formation, slotPosition } from './formations';
import type { Nav } from './nav';
import type { BattleParticle } from './types';
import type { StackVisual } from './deaths';
import { LinesCrowd } from './lines';
import { MOTION } from './motion';
import { FlowCrowd } from './flowCrowd';
import { SwarmCrowd } from './swarm';

/** Threads for the mass free walk: every core when shared memory is allowed, else this one. */
const swarmThreads = () => {
  const isolated = typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : typeof SharedArrayBuffer !== 'undefined';
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 1;
  return isolated ? Math.max(1, Math.min(16, cores)) : 1;
};

/**
 * The picture of a regiment is a crowd of soldiers, not a plank.
 *
 * The rules still see a block (counts, frontage, who fights whom). Here every soldier is his own little agent:
 *  - off the fight he follows his place in the block, but a little off the grid, at his own pace, with a sway, so a
 *    marching regiment stretches and bunches like men do;
 *  - once his block is in contact, the front rows pick the NEAREST ENEMY SOLDIER and go for him: they close in,
 *    lunge, fall back and lunge again at their own rhythm, and shove past each other (so the front is ragged and
 *    deep, and men of both sides mix);
 *  - the ranks behind lean forward, so pressure builds at the front and the block bulges where it fights.
 * A spatial grid keeps "nearest enemy" cheap at 100,000 soldiers. This is picture only: nothing here changes counts.
 */

const slot = { x: 0, y: 0 };
const open = { x: 0, y: 0 };
const REBUILD_MS = 60;
const FRONT_SHARE = 0.25; // share of a block's ranks (at least 2) that engage individually

export class Crowd {
  private cell = 4;
  private cols = 1;
  private rows = 1;
  private heads: [Int32Array, Int32Array] = [new Int32Array(1), new Int32Array(1)];
  private next = new Int32Array(0);
  private clock = 0;
  private sinceRebuild = REBUILD_MS;
  private hot = new Uint8Array(0);
  private frontRanks = new Int32Array(0);
  /** The battlefield's ground, if any: soldiers on foot are kept out of buildings and water. */
  nav: Nav | null = null;
  /** 'lines': soldiers keep their place in the line (lib/battle/lines.ts, trial behind lib/battle/motion.ts). */
  mode: 'crowd' | 'lines' | 'flow' = MOTION.flow ? 'flow' : MOTION.lines ? 'lines' : 'crowd';
  readonly lines = new LinesCrowd();
  /** 'flow': free walk (lib/battle/flowCrowd.ts, trial behind `motion=flow`). */
  readonly flow: FlowCrowd | SwarmCrowd = MOTION.swarm
    ? new SwarmCrowd({ lod: MOTION.far4, threads: swarmThreads() })
    : new FlowCrowd();

  /** Size the grid for this field and spacing. */
  configure(width: number, height: number, formations: Formation[], particleCount: number) {
    let gap = 0;
    let n = 0;
    for (const f of formations) { gap += f.gap * f.live; n += f.live; }
    const avgGap = n > 0 ? gap / n : 4;
    this.cell = Math.max(3, Math.round(avgGap * 2.4));
    this.cols = Math.ceil(width / this.cell) + 2;
    this.rows = Math.ceil(height / this.cell) + 2;
    if (this.mode === 'crowd') {
      this.heads = [new Int32Array(this.cols * this.rows), new Int32Array(this.cols * this.rows)];
      this.next = new Int32Array(particleCount);
    } else {
      this.heads = [new Int32Array(0), new Int32Array(0)];
      this.next = new Int32Array(0);
    }
    this.hot = new Uint8Array(formations.length);
    this.frontRanks = new Int32Array(formations.length);
    this.clock = 0;
    this.sinceRebuild = REBUILD_MS;
    this.lines.configure(width, height);
    this.flow.configure(width, height, formations, particleCount);
  }

  private cellOf(x: number, y: number): number {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    return cy * this.cols + cx;
  }

  private rebuild(particles: BattleParticle[]) {
    this.heads[0].fill(-1);
    this.heads[1].fill(-1);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.dead) continue;
      const c = this.cellOf(p.x, p.y);
      const h = this.heads[p.team === 'PLAYER' ? 0 : 1];
      this.next[i] = h[c];
      h[c] = i;
    }
  }

  /** Nearest living soldier of `team` within about two cells of (x, y), or -1. */
  private nearest(particles: BattleParticle[], team: 0 | 1, x: number, y: number, self: number): number {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    const h = this.heads[team];
    let best = -1;
    let bestD = (this.cell * 1.9) * (this.cell * 1.9);
    for (let yy = Math.max(0, cy - 1); yy <= Math.min(this.rows - 1, cy + 1); yy++) {
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(this.cols - 1, cx + 1); xx++) {
        for (let j = h[yy * this.cols + xx]; j >= 0; j = this.next[j]) {
          if (j === self) continue;
          const q = particles[j];
          if (q.dead) continue;
          const dx = q.x - x;
          const dy = q.y - y;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = j; }
        }
      }
    }
    return best;
  }

  /** Push away from allies standing closer than `r` (at most a few checked). Writes the push into `out`. */
  private separation(particles: BattleParticle[], team: 0 | 1, p: BattleParticle, r: number, out: { x: number; y: number }) {
    out.x = 0; out.y = 0;
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(p.x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(p.y / this.cell)));
    const h = this.heads[team];
    let seen = 0;
    for (let yy = Math.max(0, cy - 1); yy <= Math.min(this.rows - 1, cy + 1) && seen < 8; yy++) {
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(this.cols - 1, cx + 1) && seen < 8; xx++) {
        for (let j = h[yy * this.cols + xx]; j >= 0 && seen < 8; j = this.next[j]) {
          if (j === p.id) continue;
          const q = particles[j];
          if (q.dead) continue;
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r * r || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const push = (r - d) / r;
          out.x += (dx / d) * push;
          out.y += (dy / d) * push;
          seen++;
        }
      }
    }
  }

  step(particles: BattleParticle[], formations: Formation[], ms: number, visuals: StackVisual[] | null = null) {
    if (ms <= 0) return;
    if (this.mode === 'lines') { this.lines.step(particles, formations, ms, visuals, this.nav); return; }
    if (this.mode === 'flow') {
      if (!this.flow.driven) this.flow.step(particles, formations, ms, this.nav);
      this.flow.present(particles, formations, ms);
      return;
    }
    this.clock += ms;
    this.sinceRebuild += ms;
    if (this.sinceRebuild >= REBUILD_MS) { this.rebuild(particles); this.sinceRebuild = 0; }
    const t = this.clock;
    const reach = this.cell * 1.9;

    // Which blocks are in a fight, and how many of their ranks go at it one on one.
    for (const f of formations) {
      const inContact = f.live > 0 && f.role === 'MELEE' && f.state !== 'ROUTING'
        && (f.state === 'ENGAGED' || (f.state === 'ADVANCING' && f.contact < reach * 1.5));
      this.hot[f.index] = inContact ? 1 : 0;
      this.frontRanks[f.index] = Math.max(2, Math.round(Math.ceil(f.live / f.files) * FRONT_SHARE));
    }

    const push = { x: 0, y: 0 };
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.dead) continue;
      const f = formations[p.stackIndex];
      slotPosition(f, p.slot, slot);

      if (f.state === 'ROUTING') {
        // Ranks dissolve: every soldier runs for himself, some faster than others, so the block thins into a stream.
        const away = f.team === 'PLAYER' ? 1 : -1;
        p.vx = (p.vx + (Math.random() - 0.5) * 0.02 * ms) * 0.96;
        p.vy = (p.vy + (Math.random() - 0.5) * 0.02 * ms) * 0.96;
        p.x += (slot.x - p.x) * 0.0015 * p.lag * ms + p.vx;
        p.y += (slot.y - p.y) * 0.0015 * p.lag * ms + p.vy + away * f.speed * (p.lag - 1) * 0.6 * ms;
        continue;
      }

      // A slow wave runs along every line: the front breathes in and out instead of standing ruled straight.
      const file = p.slot % f.files;
      const wave = Math.sin(file * 0.11 + t * 0.0012 + f.index * 1.7) * f.gap * (0.25 + 1.1 * (1 - f.discipline));
      let tx = slot.x + p.jx + f.fx * wave;
      let ty = slot.y + p.jy + f.fy * wave;
      let k = (0.004 + 0.012 * f.discipline) * p.lag;
      const rank = Math.floor(p.slot / f.files);

      if (this.hot[f.index]) {
        const front = this.frontRanks[f.index];
        if (rank < front) {
          const foe = this.nearest(particles, p.team === 'PLAYER' ? 1 : 0, p.x, p.y, -1);
          if (foe >= 0) {
            const q = particles[foe];
            const dx = q.x - p.x;
            const dy = q.y - p.y;
            const d = Math.hypot(dx, dy) || 1;
            // Stand at arm's length from him, lunging in and falling back at this soldier's own rhythm.
            const want = f.gap * (0.85 + 0.55 * Math.sin(t * 0.008 + p.phase));
            tx = q.x - (dx / d) * want;
            ty = q.y - (dy / d) * want;
            // Do not pile onto a mate: ease off from allies who stand too close.
            this.separation(particles, p.team === 'PLAYER' ? 0 : 1, p, f.gap * 0.7, push);
            tx += push.x * f.gap * 0.6;
            ty += push.y * f.gap * 0.6;
            k = (0.01 + 0.012 * p.lag) ;
          }
        } else {
          // Ranks behind lean into the men in front: pressure builds where the fight is.
          const lean = Math.max(0, 1 - (rank - front) / (front * 2 + 1));
          tx += f.fx * f.gap * 0.7 * lean;
          ty += f.fy * f.gap * 0.7 * lean;
        }
      } else if (f.state === 'ADVANCING') {
        // Marching men sway and straggle instead of sliding as a grid.
        const sway = Math.sin(t * 0.004 + p.phase) * f.gap * 0.35 * (1.2 - f.discipline);
        tx += -f.fy * sway;
        ty += f.fx * sway;
      }
      k = Math.min(1, k * ms);
      p.x += (tx - p.x) * k;
      p.y += (ty - p.y) * k;
      // Walls and water: a soldier whose place in the block falls inside a building squeezes past it instead.
      if (this.nav && !p.isFlying && this.nav.pushOut(p.x, p.y, open)) {
        p.x += (open.x - p.x) * 0.5;
        p.y += (open.y - p.y) * 0.5;
      }
    }
    void reach;
  }
}
