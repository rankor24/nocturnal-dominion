import { LiveBattle } from './live';
import { RULES } from './rules';
import { fieldGeometry } from './movement';
import { autoHostDeploy, suggestHostField, toEngine } from './host';
import { buildArmies, makeScenario } from './stress';
import { groundOf, type GroundFixture } from './motionRun';
import { MOTION } from './motion';
import { SwarmCrowd } from './swarm';
import { FlowCrowd } from './flowCrowd';
import type { ArmyStack } from '../../types';
import type { GroundData } from './ground';

/**
 * Headless bench of the mass free walk (lib/battle/swarm.ts, `motion=swarm`), dev tool: `npm run battle:swarm`.
 * Mixed undead against a mirror host, each side scaled to exactly `size` men (every man one dot), on a ground fixture
 * read from the real map. Times every part of each rules tick and fingerprints every man's position, so runs on 1
 * thread and on many can be compared bit for bit.
 */

export interface SwarmBenchOptions {
  size: number;
  ground: GroundFixture | null;
  threads: number;
  lod: boolean;
  ticks: number;
  seed: number;
  /** Also play it as watched: 60 frames a second at `speed`, the picture stepping between the rules ticks. */
  watched?: { speed: number };
  /** Run to the end (auto-resolve) after the timed ticks. */
  finish?: boolean;
  /** 'flow': the approved free walk (lib/battle/flowCrowd.ts) on the same battle, for comparison. */
  engine?: 'swarm' | 'flow' | 'flowAll';
  /** Measure the men's spacing at these battle seconds (watched runs). */
  spacingAt?: number[];
}

/**
 * Spacing of the drawn men, per side: the distance from each man to his nearest living comrade (m). Boris sees stacked
 * men as missing dots, so the share nearer than 0.3 m is the number to watch.
 */
export const spacingOf = (sim: LiveBattle['sim'], mPerPx: number) => {
  const out: Record<string, { men: number; nnP10: number; nnP50: number; stacked03: number }> = {};
  for (const team of ['PLAYER', 'ENEMY'] as const) {
    const ps = sim.particles.filter(p => !p.dead && !p.isFlying && p.team === team);
    const cell = 1 / mPerPx; // 1 m
    const grid = new Map<number, number[]>();
    const key = (x: number, y: number) => Math.floor(x / cell) * 100003 + Math.floor(y / cell);
    ps.forEach((p, k) => { const kk = key(p.x, p.y); (grid.get(kk) ?? grid.set(kk, []).get(kk)!).push(k); });
    const d: number[] = [];
    const step = Math.max(1, Math.floor(ps.length / 20000));
    for (let k = 0; k < ps.length; k += step) {
      const p = ps[k];
      const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
      let best = Infinity;
      for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
        for (const j of grid.get((cx + dx) * 100003 + cy + dy) ?? []) {
          if (j === k) continue;
          const dd = Math.hypot(ps[j].x - p.x, ps[j].y - p.y);
          if (dd < best) best = dd;
        }
      }
      d.push(Math.min(best, 2 * cell) * mPerPx);
    }
    d.sort((a, b) => a - b);
    const q = (f: number) => +(d[Math.floor(d.length * f)] ?? 0).toFixed(2);
    out[team] = { men: ps.length, nnP10: q(0.1), nnP50: q(0.5), stacked03: +((100 * d.filter(v => v < 0.3).length) / Math.max(1, d.length)).toFixed(1) };
  }
  return out;
};

/** Scale a host's stacks to exactly `size` men (largest stack takes the rounding). */
const scaleTo = (army: ArmyStack[], size: number) => {
  const total = army.reduce((a, s) => a + s.count, 0);
  const out = army.map(s => ({ ...s, count: Math.max(1, Math.round((s.count * size) / total)) }));
  for (const s of out) s.totalHp = (s.totalHp / Math.max(1, army.find(a => a.uid === s.uid)!.count)) * s.count;
  const diff = size - out.reduce((a, s) => a + s.count, 0);
  const big = out.reduce((a, s) => (s.count > a.count ? s : a), out[0]);
  const per = big.totalHp / big.count;
  big.count += diff;
  big.totalHp = per * big.count;
  return out;
};

/**
 * A ground fixture is stored in the px of the field it was read for. Put it at its true size (same metres per cell) in
 * the middle of this field, open ground round it. (Reading the fixture as it is would shrink the city into the corner
 * of a bigger field.)
 */
export const fitGround = (f: GroundFixture, widthPx: number, heightPx: number, mPerPx: number): GroundData => {
  const g0 = groundOf(f);
  const cellM = f.widthM / f.cols;
  const cell = cellM / mPerPx;
  const cols = Math.ceil(widthPx / cell), rows = Math.ceil(heightPx / cell);
  const ox = Math.floor((cols - f.cols) / 2), oy = Math.floor((rows - f.rows) / 2);
  const kind = new Uint8Array(cols * rows), owner = new Int32Array(cols * rows);
  for (let y = 0; y < f.rows; y++) for (let x = 0; x < f.cols; x++) {
    const nx = x + ox, ny = y + oy;
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
    kind[ny * cols + nx] = g0.kind[y * f.cols + x];
    owner[ny * cols + nx] = g0.owner[y * f.cols + x];
  }
  const k = cell / f.cell;
  return { cols, rows, cell, kind, owner, buildings: g0.buildings.map(b => ({ ...b, x: b.x * k + ox * cell, y: b.y * k + oy * cell })) };
};

export const setupSwarmBattle = (o: SwarmBenchOptions) => {
  MOTION.flow = true; MOTION.swarm = o.engine !== 'flow'; MOTION.ownCount = true; MOTION.far4 = o.lod;
  const raw = buildArmies(makeScenario('mixed', o.size, { kind: 'mirror' }, 'hd', 'ULTRA'));
  const armies = { player: scaleTo(raw.player, o.size), enemy: scaleTo(raw.enemy, o.size) };
  const fs = suggestHostField(armies.player, armies.enemy);
  const field = fieldGeometry(fs.widthM, fs.depthM);
  const places = { ...autoHostDeploy(armies.player, 'PLAYER', fs), ...autoHostDeploy(armies.enemy, 'ENEMY', fs) };
  const eng = toEngine(places, fs);
  const battle = new LiveBattle({
    player: armies.player, enemy: armies.enemy, positions: eng.positions, shapes: eng.shapes, seed: o.seed, quality: 'ULTRA',
    playerColor: '#ef4444', enemyColor: '#d4a017', field, ground: o.ground ? fitGround(o.ground, field.widthPx, field.heightPx, field.mPerPx) : null,
  });
  if (o.engine === 'flow') battle.sim.crowd.mode = 'flow';
  if (o.engine === 'flowAll') {
    // Baseline: the approved free walk on the same million men (spawned one per man above).
    const old = new FlowCrowd();
    old.configure(field.widthPx, field.heightPx, battle.sim.formations, battle.sim.particles.length);
    (battle.sim.crowd as unknown as { flow: FlowCrowd }).flow = old;
  }
  const swarm = battle.sim.crowd.flow;
  if (swarm instanceof SwarmCrowd) swarm.setThreads(o.threads);
  else if (o.engine === 'swarm' || o.engine === undefined) throw new Error('swarm engine not selected');
  return { battle, swarm, mPerPx: field.mPerPx, field: `${fs.widthM} x ${fs.depthM} m`, men: { player: armies.player.reduce((a, s) => a + s.count, 0), enemy: armies.enemy.reduce((a, s) => a + s.count, 0) } };
};

export const runSwarmBench = (o: SwarmBenchOptions) => {
  const t0 = performance.now();
  const { battle, swarm, field, men, mPerPx } = setupSwarmBattle(o);
  const sw = swarm instanceof SwarmCrowd ? swarm : null;
  const spacing: Record<string, unknown> = {};
  const want = [...(o.spacingAt ?? [])];
  const setupMs = performance.now() - t0;
  const sim = battle.sim;
  const tickMs: number[] = [];
  const fightMs: number[] = [];
  const startAlive = sim.particles.length;
  let fightFrom = -1;
  const prints: number[] = [];
  let frames = 0, presentMs = 0;
  const FRAME = 1000 / 60;
  let acc = 0;
  for (let k = 0; k < o.ticks && !battle.ended; ) {
    if (o.watched) {
      // One display frame: the rules ticks it covers, then the picture.
      acc += FRAME * o.watched.speed;
      while (acc >= RULES.tickMs && k < o.ticks && !battle.ended) {
        const a = performance.now(); battle.step(true); tickMs.push(performance.now() - a); acc -= RULES.tickMs; k++;
        if (k % 10 === 0 && sw) prints.push(sw.fingerprint());
      }
      const a = performance.now();
      sim.step(FRAME * o.watched.speed, Math.min(1, FRAME / (RULES.tickMs * 0.8)), null, () => {});
      presentMs += performance.now() - a; frames++;
      if (want.length && battle.elapsedMs >= want[0] * 1000) spacing[`${want.shift()}s`] = spacingOf(sim, mPerPx);
    } else {
      const a = performance.now(); battle.step(false); const dt = performance.now() - a; tickMs.push(dt); k++;
      if (fightFrom < 0 && sim.particles.length && k % 5 === 0 && sim.aliveCount() < startAlive - 50) fightFrom = k;
      if (fightFrom >= 0) fightMs.push(dt);
      if (k % 10 === 0 && sw) prints.push(sw.fingerprint());
    }
  }
  let result: unknown = null;
  if (o.finish) {
    const a = performance.now();
    const r = battle.outcome();
    result = { winner: r.winner, reason: r.reason, ticks: battle.tick, ms: Math.round(performance.now() - a), player: r.finalPlayer.reduce((s, x) => s + x.count, 0), enemy: r.finalEnemy.reduce((s, x) => s + x.count, 0), print: sw ? sw.fingerprint() : 0 };
  }
  const fs2 = [...fightMs].sort((a, b) => a - b);
  const fq = (f: number) => fs2.length ? Math.round(fs2[Math.min(fs2.length - 1, Math.floor(fs2.length * f))] * 10) / 10 : 0;
  const sorted = [...tickMs].sort((a, b) => a - b);
  const q = (f: number) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))] * 10) / 10 : 0;
  const t = sw ? sw.timing : { walk: 0, book: 0, fields: 0, gaps: 0, deaths: 0, ticks: 1 }, n = Math.max(1, t.ticks);
  const threads = sw ? sw.threads : 1, ready = sw ? sw.workersReady : 0;
  sw?.dispose();
  return {
    field, men, dots: sim.particles.length, threads, workersReady: ready, lod: o.lod, setupMs: Math.round(setupMs),
    tick: { p50: q(0.5), p90: q(0.9), max: q(1), first: Math.round(tickMs[0] ?? 0) },
    fighting: { fromTick: fightFrom, ticks: fs2.length, p50: fq(0.5), p90: fq(0.9), p99: fq(0.99), max: fq(1) },
    perTick: { walk: +(t.walk / n).toFixed(1), book: +(t.book / n).toFixed(1), fields: +(t.fields / n).toFixed(1), gaps: +(t.gaps / n).toFixed(1), deaths: +(t.deaths / n).toFixed(1) },
    frames, presentPerFrame: frames ? +(presentMs / frames).toFixed(1) : 0,
    prints, result, spacing, engine: o.engine ?? 'swarm', battleSeconds: battle.elapsedMs / 1000,
  };
};
