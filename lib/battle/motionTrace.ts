import { LiveBattle } from './live';
import { RULES } from './rules';
import { fieldGeometry } from './movement';
import { slotPosition, widthOf, depthOf } from './formations';
import { autoHostDeploy, suggestHostField, toEngine } from './host';
import { buildArmies, CompositionId, makeScenario, EnemySpec } from './stress';
import { groundOf, type GroundFixture } from './motionRun';
import { GROUND } from './ground';
import { MOTION } from './motion';
import { FactionId, TerritoryTier, type GraphicsQuality } from '../../types';

/**
 * Speed of every dot, frame by frame, from the first frame of a battle, per regiment (dev tool, picture only).
 *
 * Same set-up as the test bench's manual clock (components/dev/MapBattlePage.tsx), in real-size mode: the soldiers step
 * every 1/60 s display frame (x playback speed) and the rules tick every 100 ms. For each regiment and frame it keeps
 * how fast its dots moved in m/s (median, 90th percentile, fastest) and how far they stand from their place in the block.
 * A walking man is about 1.4 m/s, a sprint about 8 m/s (lib/battle/motionCheck.ts RUN_MPS).
 */

export interface TraceOptions {
  composition: CompositionId;
  size: number;
  enemy: EnemySpec;
  ground: GroundFixture | null;
  seed: number;
  quality: GraphicsQuality;
  /** Battle seconds to trace. */
  seconds: number;
  speed: number;
  /** Frames to keep one row each for (the first ones), then one row every `every` frames. */
  firstFrames?: number;
  every?: number;
  /** Soldiers keep their place in the line (lib/battle/lines.ts, the trial behind `motion=lines`). */
  lines?: boolean;
  /** Free walk (lib/battle/flowCrowd.ts, the trial behind `motion=flow`). */
  flow?: boolean;
  /** Battle times (s) at which to compare the dots with where they stood one video frame (1/30 s at 2x = 66.7 ms of battle) later. */
  videoAt?: number[];
  /** Every `every`-th display frame lasts `ms` instead of 16.7 ms (a hitch), as the live game's frames do. */
  hitch?: { every: number; ms: number };
  /** Display frame length, ms (default 16.7; the recording's panel showed about 6). */
  baseMs?: number;
}

export interface BlockRow {
  frame: number;
  /** Battle time, s. */
  t: number;
  block: string;
  state: string;
  dots: number;
  /** m/s of the dots' one-frame move. */
  p50: number;
  p90: number;
  max: number;
  /** Share (%) of the block's dots faster than a sprint (8 m/s). */
  over8: number;
  /** Share (%) of the block's dots faster than 50 m/s. */
  over50: number;
  /** Distance of the dots from their place in the block, m. */
  slotP50: number;
  slotP95: number;
  slotMax: number;
  /** The block's anchor move this frame, m. */
  anchorM: number;
  /** Share (%) of the block's dots standing on a building or water cell, and the median speed (m/s) of those and of the rest. */
  wall: number;
  p50Wall: number;
  p50Open: number;
  /** The block's anchor (front middle) on the field, m. */
  x: number;
  y: number;
}

const q = (a: number[], f: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * f))] : 0);
const r1 = (v: number) => Math.round(v * 10) / 10;

export const runTrace = (o: TraceOptions) => {
  const armies = buildArmies(makeScenario(o.composition, o.size, o.enemy, 'hd', 'ULTRA'));
  const size = suggestHostField(armies.player, armies.enemy);
  const field = fieldGeometry(size.widthM, size.depthM);
  const places = { ...autoHostDeploy(armies.player, 'PLAYER', size), ...autoHostDeploy(armies.enemy, 'ENEMY', size) };
  const eng = toEngine(places, size);
  const ground = o.ground ? groundOf(o.ground) : null;
  MOTION.lines = !!o.lines;
  MOTION.flow = !!o.flow;
  MOTION.ownCount = !!o.lines || !!o.flow;
  const battle = new LiveBattle({
    player: armies.player, enemy: armies.enemy, positions: eng.positions, shapes: eng.shapes, seed: o.seed, quality: o.quality,
    playerColor: '#ef4444', enemyColor: '#d4a017', field, ground,
  });
  const sim = battle.sim;
  sim.crowd.mode = o.flow ? 'flow' : o.lines ? 'lines' : 'crowd';
  const m = field.mPerPx;
  const FRAME = o.baseMs ?? 1000 / 60;
  const first = o.firstFrames ?? 60;
  const every = o.every ?? 6;
  const frames = Math.round((o.seconds * 1000) / (FRAME * o.speed));
  const n = sim.particles.length;
  const px = new Float32Array(n), py = new Float32Array(n);
  const rows: BlockRow[] = [];
  const names = sim.formations.map(f => `${f.team[0]}:${f.defId}#${f.index}`);
  const ax = sim.formations.map(f => f.x), ay = sim.formations.map(f => f.y);
  const slot = { x: 0, y: 0 };
  let tickAcc = 0, simMs = 0;
  // Frame 0 = the dots as the battle opens, before anything has been stepped.
  for (let i = 0; i < n; i++) { px[i] = sim.particles[i].x; py[i] = sim.particles[i].y; }
  const open = sim.formations.map(f => ({ name: names[f.index], state: f.state, dots: 0, live: f.live, files: f.files, baseFiles: (f as unknown as { baseFiles?: number }).baseFiles ?? -1, gapM: r1(f.gap * m), x: Math.round(f.x * m), y: Math.round(f.y * m) }));
  // The test lib/battle/formations.ts separateFriendly applies to every pair of friendly ground blocks at the start,
  // and the real gap between the two blocks (front edge of one to the back edge of the other), in m.
  const pairs: { a: string; b: string; overlapLatM: number; overlapAlongM: number; pushedM: number; realGapM: number }[] = [];
  for (const a of sim.formations) for (const b of sim.formations) {
    if (b.index <= a.index || a.live <= 0 || b.live <= 0 || a.isFlying || b.isFlying || a.team !== b.team) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    const along = dx * a.fx + dy * a.fy;
    const lateral = -dx * a.fy + dy * a.fx;
    const oLat = (widthOf(a) + widthOf(b)) / 2 - Math.abs(lateral);
    const oAlong = (depthOf(a) + depthOf(b)) / 2 + a.gap - Math.abs(along);
    if (oLat <= 0) continue;
    // Anchors are the FRONT edge of a block, its ranks stand behind it: the empty space between the two is
    // |along| minus the depth of whichever stands behind the other.
    const rear = along * 1 >= 0 ? depthOf(b) : depthOf(a);
    pairs.push({ a: names[a.index], b: names[b.index], overlapLatM: r1(oLat * m), overlapAlongM: r1(oAlong * m), pushedM: oAlong > 0 ? r1(oLat * 0.1 * m) : 0, realGapM: r1((Math.abs(along) - rear) * m) });
  }
  // Dot displacement over one video frame and the spacing to the nearest neighbour, the same two things measured on the recording.
  const videoStep: Record<string, { dispP50M: number[]; dispP90M: number[]; nnM: number[] }> = {};
  const pending = [...(o.videoAt ?? [])].sort((a, b) => a - b);
  let snap: { t: number; x: Float32Array; y: Float32Array } | null = null;
  const nnOf = (idx: number[]) => {
    const xs = idx.map(i => sim.particles[i].x * m), ys = idx.map(i => sim.particles[i].y * m);
    const d: number[] = [];
    for (let a = 0; a < idx.length; a++) {
      let best = Infinity;
      for (let b = 0; b < idx.length; b++) { if (a === b) continue; const dd = Math.hypot(xs[a] - xs[b], ys[a] - ys[b]); if (dd < best) best = dd; }
      d.push(best);
    }
    return q(d.sort((x, y) => x - y), 0.5);
  };
  for (let k = 1; k <= frames; k++) {
    const frameMs = o.hitch && k % o.hitch.every === 0 ? o.hitch.ms : FRAME;
    tickAcc += frameMs * o.speed;
    while (tickAcc >= RULES.tickMs - 1e-6 && !battle.ended) { battle.step(true); tickAcc -= RULES.tickMs; }
    const routing = battle.ended && battle.reason === 'ROUTED' ? (battle.winner === 'PLAYER' ? 'ENEMY' : 'PLAYER') : null;
    if (battle.ended) sim.flushKills(() => {});
    sim.step(frameMs * o.speed, Math.min(1, frameMs / (RULES.tickMs * 0.8)), routing, () => {});
    simMs += frameMs * o.speed;
    const dtS = (frameMs * o.speed) / 1000;
    if (!snap && pending.length && simMs >= pending[0] * 1000) {
      pending.shift();
      snap = { t: simMs, x: Float32Array.from(sim.particles, p => p.x), y: Float32Array.from(sim.particles, p => p.y) };
    } else if (snap && simMs >= snap.t + 66) {
      const by = new Map<number, number[]>();
      sim.particles.forEach((p, i) => { if (!p.dead) (by.get(p.stackIndex) ?? by.set(p.stackIndex, []).get(p.stackIndex)!).push(i); });
      for (const [fi, idx] of by) {
        const disp = idx.map(i => Math.hypot(sim.particles[i].x - snap!.x[i], sim.particles[i].y - snap!.y[i]) * m).sort((x, y) => x - y);
        const v = (videoStep[names[fi]] ??= { dispP50M: [], dispP90M: [], nnM: [] });
        v.dispP50M.push(q(disp, 0.5)); v.dispP90M.push(q(disp, 0.9));
        if (idx.length <= 1700) v.nnM.push(nnOf(idx));
      }
      snap = null;
    }
    const keep = k <= first || k % every === 0 || o.hitch !== undefined;
    const speeds: number[][] = sim.formations.map(() => []);
    const inWall: number[][] = sim.formations.map(() => []);
    const openSp: number[][] = sim.formations.map(() => []);
    const slots: number[][] = sim.formations.map(() => []);
    for (let i = 0; i < n; i++) {
      const p = sim.particles[i];
      if (p.dead) continue;
      const mps = Math.hypot(p.x - px[i], p.y - py[i]) * m / dtS;
      px[i] = p.x; py[i] = p.y;
      if (!keep) continue;
      speeds[p.stackIndex].push(mps);
      if (ground && !p.isFlying) {
        const cx = Math.floor(p.x / ground.cell), cy = Math.floor(p.y / ground.cell);
        const kind = cx >= 0 && cy >= 0 && cx < ground.cols && cy < ground.rows ? ground.kind[cy * ground.cols + cx] : 0;
        (kind === GROUND.BUILDING || kind === GROUND.WATER ? inWall : openSp)[p.stackIndex].push(mps);
      } else openSp[p.stackIndex].push(mps);
      slotPosition(sim.formations[p.stackIndex], p.slot, slot);
      slots[p.stackIndex].push(Math.hypot(p.x - slot.x, p.y - slot.y) * m);
    }
    for (const f of sim.formations) {
      const a = Math.hypot(f.x - ax[f.index], f.y - ay[f.index]) * m;
      ax[f.index] = f.x; ay[f.index] = f.y;
      if (!keep || f.live <= 0) continue;
      const s = speeds[f.index].sort((x, y) => x - y);
      const d = slots[f.index].sort((x, y) => x - y);
      if (!s.length) continue;
      rows.push({
        frame: k, t: r1(simMs / 1000), block: names[f.index], state: f.state, dots: s.length,
        p50: r1(q(s, 0.5)), p90: r1(q(s, 0.9)), max: r1(s[s.length - 1]),
        over8: r1((100 * s.filter(v => v > 8).length) / s.length), over50: r1((100 * s.filter(v => v > 50).length) / s.length),
        wall: r1((100 * inWall[f.index].length) / s.length), p50Wall: r1(q(inWall[f.index].sort((x, y) => x - y), 0.5)), p50Open: r1(q(openSp[f.index].sort((x, y) => x - y), 0.5)),
        slotP50: r1(q(d, 0.5)), slotP95: r1(q(d, 0.95)), slotMax: r1(d[d.length - 1]), anchorM: r1(a), x: r1(f.x * m), y: r1(f.y * m),
      });
    }
  }
  return { field: `${size.widthM} x ${size.depthM} m`, mPerPx: m, dots: n, open, pairs, videoStep, rows, battleSeconds: simMs / 1000 };
};

/** The recording's set-up: mixed undead 285,000 vs the Vampire Hunters' Dominion garrison. */
export const HUNTERS_285K: EnemySpec = { kind: 'garrison', faction: FactionId.VAMPIRE_HUNTERS, tier: TerritoryTier.DOMINION };
