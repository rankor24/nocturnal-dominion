import type { BattleSim } from './battleSim';
import { slotPosition } from './formations';
import { GROUND, type GroundData } from './ground';
import { RULES } from './rules';
import type { FormationState } from './formations';

/**
 * Per-frame movement checks for the soldiers drawn on the battlefield (dev tool, picture only).
 *
 * The thresholds come from docs/research/2026-12-05-formation-numbers-and-recommendation.md section 2.7, where they are
 * labelled SOURCED, DERIVED or GUESS; nothing here changes the battle. Every number is computed from the dots' stored
 * positions, one frame against the frame before.
 *
 *  - teleport: a dot moved further in one frame than a sprinting man could (RUN_MPS, ~8 m/s, GUESS for a hard sprint).
 *  - jitter: a dot reversed its direction from one frame to the next while moving (zig-zag); share of moving dots.
 *  - overlap: two living dots closer than their drawn size (research check 1/2: dots never overlap).
 *  - inWall: a soldier on foot standing on a building or water cell.
 *  - slot error: distance from the dot to its place in its block, in units of the block's spacing (check 5).
 *  - rank RMS: how far the dots of one rank stray front-to-back from that rank's own line, in rank spacings (check 3).
 *  - speed CV: spread of speeds inside one marching block (check 8).
 */

/** m/s a man can sprint for a moment (GUESS); any faster in one frame is a jump, not a step. */
export const RUN_MPS = 8;
/** Below this speed a dot counts as standing (m/s), so tiny settling motions are not called jitter. */
const MOVING_MPS = 0.15;

export interface FrameMetrics {
  /** Battle time, s. */
  t: number;
  alive: number;
  /** Largest one-frame step of any dot, m/s. */
  maxMps: number;
  teleports: number;
  /** % of moving dots that turned back on themselves this frame. */
  jitterPct: number;
  /** % of living dots that overlap another living dot. */
  overlapPct: number;
  inWall: number;
  /** Slot error p95 / max (block spacings), by block state. */
  slot: Partial<Record<FormationState, { p95: number; max: number; n: number }>>;
  /** Worst rank (p95 over ranks) RMS front-to-back stray, rank spacings, for blocks not routing. */
  rankRmsP95: number;
  /** Highest speed spread among marching blocks (std / mean of dot speeds). */
  speedCvMax: number;
  /** Largest move of a block's anchor this frame, m (the rules move blocks in 100 ms ticks). */
  anchorStepMaxM: number;
  /** Where the worst jumping / zig-zagging dot stands, field px (for pointing a close-up camera). */
  worstAt: { x: number; y: number; what: string } | null;
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((1000 * n) / d) / 10 : 0);
const p95 = (a: number[]) => {
  if (!a.length) return 0;
  a.sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(a.length * 0.95))];
};
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Remembers last frame's positions and works out the checks for each new frame. */
export class MotionCheck {
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private had = new Uint8Array(0);
  private ax = new Float32Array(0);
  private ay = new Float32Array(0);
  private gridHead = new Int32Array(0);
  private gridNext = new Int32Array(0);

  constructor(private mPerPx: number, private ground: GroundData | null) {}

  reset() { this.had = new Uint8Array(0); }

  /** Drawn size of a dot in metres: the same rule as lib/battle/mapBattleLayer.ts sizeOf. */
  private sizeM(sim: BattleSim, i: number) {
    const d = sim.particles[i];
    return Math.max(0.35, sim.formations[d.stackIndex].gap * this.mPerPx * 0.55, d.radius * 1.6 * this.mPerPx);
  }

  /** Checks for the frame just stepped; `dtMs` is battle time since the last call. */
  sample(sim: BattleSim, tSec: number, dtMs: number): FrameMetrics {
    const ps = sim.particles;
    const n = ps.length;
    const forms = sim.formations;
    if (this.had.length !== n) {
      this.px = new Float32Array(n); this.py = new Float32Array(n);
      this.vx = new Float32Array(n); this.vy = new Float32Array(n);
      this.had = new Uint8Array(n);
      this.gridNext = new Int32Array(n);
    }
    if (this.ax.length !== forms.length) {
      this.ax = new Float32Array(forms.length).fill(NaN);
      this.ay = new Float32Array(forms.length).fill(NaN);
    }
    const m = this.mPerPx;
    const dtS = Math.max(1e-6, dtMs / 1000);
    let alive = 0, moving = 0, reversed = 0, teleports = 0, inWall = 0, maxMps = 0;
    let worst: FrameMetrics['worstAt'] = null;
    let worstScore = 0;
    const g = this.ground;
    // Speeds per block, for the spread check.
    const sum = new Float64Array(forms.length), sum2 = new Float64Array(forms.length), cnt = new Int32Array(forms.length);
    const slotErr: Record<string, number[]> = {};
    const slot = { x: 0, y: 0 };

    for (let i = 0; i < n; i++) {
      const p = ps[i];
      if (p.dead) { this.had[i] = 0; continue; }
      alive++;
      const f = forms[p.stackIndex];
      if (this.had[i]) {
        const dx = (p.x - this.px[i]) * m, dy = (p.y - this.py[i]) * m;
        const mps = Math.hypot(dx, dy) / dtS;
        if (mps > maxMps) maxMps = mps;
        // Faster than a sprint, or (fast units such as dragons) one and a half times their own charge speed.
        if (mps > Math.max(RUN_MPS, f.speed * m * 1000 * RULES.chargeSpeedMult * 1.5)) {
          teleports++;
          if (mps > worstScore) {
            worstScore = mps;
            const rank = Math.floor(p.slot / f.files);
            const sp = { x: 0, y: 0 };
            slotPosition(f, p.slot, sp);
            const fromSlot = Math.hypot(p.x - sp.x, p.y - sp.y) * m;
            worst = { x: p.x, y: p.y, what: `jump ${mps.toFixed(1)} m/s ${p.team[0]}:${p.defId} ${f.state} rank ${rank} files ${f.files}/${f.baseFiles} ${fromSlot.toFixed(0)} m from slot${p.isFlying ? ' flying' : ''}` };
          }
        }
        const pvx = this.vx[i], pvy = this.vy[i];
        const pm = Math.hypot(pvx, pvy) / dtS;
        if (mps > MOVING_MPS) {
          moving++;
          if (pm > MOVING_MPS && dx * pvx + dy * pvy < -0.5 * Math.hypot(dx, dy) * Math.hypot(pvx, pvy)) {
            reversed++;
            if (!worst && mps > worstScore * 0.5) worst = { x: p.x, y: p.y, what: 'zig-zag' };
          }
        }
        this.vx[i] = dx; this.vy[i] = dy;
        if (f.state === 'ADVANCING') { sum[f.index] += mps; sum2[f.index] += mps * mps; cnt[f.index]++; }
      } else {
        this.vx[i] = 0; this.vy[i] = 0;
      }
      this.px[i] = p.x; this.py[i] = p.y; this.had[i] = 1;

      if (g && !p.isFlying) {
        const cx = Math.floor(p.x / g.cell), cy = Math.floor(p.y / g.cell);
        if (cx >= 0 && cy >= 0 && cx < g.cols && cy < g.rows) {
          const k = g.kind[cy * g.cols + cx];
          if (k === GROUND.BUILDING || k === GROUND.WATER) inWall++;
        }
      }
      if (f.state !== 'ROUTING' && !f.routing) {
        slotPosition(f, p.slot, slot);
        const e = Math.hypot(p.x - slot.x, p.y - slot.y) / Math.max(1e-6, f.gap);
        (slotErr[f.state] ??= []).push(e);
      }
    }

    // Overlap: a uniform grid one dot-size wide, each dot against its 3 x 3 cells.
    let overlapping = 0;
    {
      let cellM = 0.5;
      for (const f of forms) cellM = Math.max(cellM, f.gap * m * 0.55);
      const cell = cellM / m;
      const size = 1 << 16; // hashed cells; collisions only cost time, never a wrong answer (distance is checked)
      if (this.gridHead.length !== size) this.gridHead = new Int32Array(size);
      this.gridHead.fill(-1);
      const key = (cx: number, cy: number) => (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) & (size - 1);
      for (let i = 0; i < n; i++) {
        const p = ps[i];
        if (p.dead) continue;
        const k = key(Math.floor(p.x / cell), Math.floor(p.y / cell));
        this.gridNext[i] = this.gridHead[k];
        this.gridHead[k] = i;
      }
      for (let i = 0; i < n; i++) {
        const p = ps[i];
        if (p.dead) continue;
        const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
        const si = this.sizeM(sim, i);
        let hit = false;
        for (let yy = cy - 1; yy <= cy + 1 && !hit; yy++) for (let xx = cx - 1; xx <= cx + 1 && !hit; xx++) {
          for (let j = this.gridHead[key(xx, yy)]; j >= 0; j = this.gridNext[j]) {
            if (j === i) continue;
            const q = ps[j];
            if (q.dead || q.isFlying !== p.isFlying) continue;
            const d = Math.hypot(q.x - p.x, q.y - p.y) * m;
            if (d < (si + this.sizeM(sim, j)) / 2) { hit = true; break; }
          }
        }
        if (hit) overlapping++;
      }
    }

    // Ranks: for each block, the dots of one rank should sit on one line across its facing.
    const rankRms: number[] = [];
    for (const f of forms) {
      if (f.live <= 0 || f.state === 'ROUTING' || f.routing) continue;
      const v = sim.visuals[f.index];
      const ranks = Math.ceil(v.slotOwner.length / f.files);
      for (let r = 0; r < ranks; r++) {
        let s = 0, s2 = 0, c = 0;
        for (let fi = 0; fi < f.files; fi++) {
          const o = v.slotOwner[r * f.files + fi];
          if (o === undefined || o < 0) continue;
          const p = ps[o];
          const along = p.x * f.fx + p.y * f.fy;
          s += along; s2 += along * along; c++;
        }
        if (c >= 3) rankRms.push(Math.sqrt(Math.max(0, s2 / c - (s / c) ** 2)) / Math.max(1e-6, f.gapY));
      }
    }

    let speedCvMax = 0;
    for (let k = 0; k < forms.length; k++) {
      if (cnt[k] < 5) continue;
      const mean = sum[k] / cnt[k];
      if (mean < 0.3) continue;
      const sd = Math.sqrt(Math.max(0, sum2[k] / cnt[k] - mean * mean));
      speedCvMax = Math.max(speedCvMax, sd / mean);
    }

    let anchorStepMaxM = 0;
    for (const f of forms) {
      if (!Number.isNaN(this.ax[f.index])) anchorStepMaxM = Math.max(anchorStepMaxM, Math.hypot(f.x - this.ax[f.index], f.y - this.ay[f.index]) * m);
      this.ax[f.index] = f.x; this.ay[f.index] = f.y;
    }

    const slotOut: FrameMetrics['slot'] = {};
    for (const [state, errs] of Object.entries(slotErr)) {
      const max = errs.reduce((a, b) => Math.max(a, b), 0);
      slotOut[state as FormationState] = { p95: r2(p95(errs)), max: r2(max), n: errs.length };
    }
    return {
      t: r2(tSec), alive, maxMps: r2(maxMps), teleports, jitterPct: pct(reversed, moving), overlapPct: pct(overlapping, alive),
      inWall, slot: slotOut, rankRmsP95: r2(p95(rankRms)), speedCvMax: r2(speedCvMax), anchorStepMaxM: r2(anchorStepMaxM), worstAt: worst,
    };
  }
}

/** Running summary over many frames: averages, worsts and the moments worth a close look. */
export class MotionLog {
  frames = 0;
  teleportFrames = 0;
  teleports = 0;
  jitterSum = 0;
  jitterMax = 0;
  overlapSum = 0;
  overlapMax = 0;
  inWallMax = 0;
  rankMax = 0;
  cvMax = 0;
  maxMps = 0;
  slotMax: Partial<Record<FormationState, number>> = {};
  /** Up to 40 flagged moments (worst first within each kind). */
  flagged: { t: number; what: string; x: number; y: number }[] = [];
  /** The five fastest single-frame jumps of the run. */
  worst: { t: number; mps: number; what: string }[] = [];

  add(f: FrameMetrics) {
    this.frames++;
    if (f.teleports) { this.teleportFrames++; this.teleports += f.teleports; }
    this.jitterSum += f.jitterPct; this.jitterMax = Math.max(this.jitterMax, f.jitterPct);
    this.overlapSum += f.overlapPct; this.overlapMax = Math.max(this.overlapMax, f.overlapPct);
    this.inWallMax = Math.max(this.inWallMax, f.inWall);
    this.rankMax = Math.max(this.rankMax, f.rankRmsP95);
    this.cvMax = Math.max(this.cvMax, f.speedCvMax);
    this.maxMps = Math.max(this.maxMps, f.maxMps);
    for (const [s, v] of Object.entries(f.slot)) this.slotMax[s as FormationState] = Math.max(this.slotMax[s as FormationState] ?? 0, v!.p95);
    if (f.worstAt && this.flagged.length < 40) this.flagged.push({ t: f.t, what: f.worstAt.what, x: Math.round(f.worstAt.x), y: Math.round(f.worstAt.y) });
    if (f.worstAt && f.teleports) {
      this.worst.push({ t: f.t, mps: f.maxMps, what: f.worstAt.what });
      this.worst.sort((a, b) => b.mps - a.mps);
      if (this.worst.length > 5) this.worst.length = 5;
    }
  }

  summary() {
    return {
      frames: this.frames,
      teleportFrames: this.teleportFrames, teleports: this.teleports, maxMps: this.maxMps,
      jitterAvgPct: this.frames ? r2(this.jitterSum / this.frames) : 0, jitterMaxPct: this.jitterMax,
      overlapAvgPct: this.frames ? r2(this.overlapSum / this.frames) : 0, overlapMaxPct: this.overlapMax,
      inWallMax: this.inWallMax, rankRmsMax: this.rankMax, speedCvMax: this.cvMax, slotP95Max: this.slotMax,
      worstJumps: this.worst,
      flagged: this.flagged.slice(0, 6),
    };
  }
}
