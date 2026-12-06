import { LiveBattle } from './live';
import { RULES } from './rules';
import { fieldGeometry } from './movement';
import { depthOf, slotPosition, widthOf, type Formation } from './formations';
import { autoHostDeploy, suggestHostField, toEngine } from './host';
import { buildArmies, CompositionId, makeScenario, EnemySpec } from './stress';
import { groundOf, type GroundFixture } from './motionRun';
import { GROUND } from './ground';
import { MOTION } from './motion';
import type { GraphicsQuality } from '../../types';

/**
 * Movement accounting (dev tool, analysis only): WHERE every metre of block and dot movement comes from.
 *
 * Same real-size set-up as lib/battle/motionTrace.ts. On top it splits, per regiment and time window:
 *  - the block's anchor movement by the rule that made it (march, push-apart, gap slide, melee push, rout), and how much
 *    of it cancelled out (pushed one way, pulled back the other);
 *  - every dot's PLACE movement into: block moved (translation), block turned (rotation), files changed (re-deal),
 *    spacing changed (kx / ky), slot number changed in the tick, slot number changed by a kill (closeRanks);
 *  - the dots' own path length (what is drawn).
 * The per-rule numbers come from probe lines that scripts/battle-trace.mjs adds to formations.ts and live.ts inside its
 * headless build only (`globalThis.__acc(blockIndex, key, px)`); the game files are not changed.
 */

export interface AccountOptions {
  composition: CompositionId;
  size: number;
  enemy: EnemySpec;
  ground: GroundFixture | null;
  seed: number;
  quality: GraphicsQuality;
  seconds: number;
  speed: number;
  /** Display frame length, ms (default 16.7). */
  baseMs?: number;
  /** The bench's clock (components/dev/MapBattlePage.tsx:219): every 100 ms of real time, `speed` ticks back to back. */
  burst?: boolean;
  /** Free walk (lib/battle/flowCrowd.ts). */
  flow?: boolean;
  /** Blocks (by defId substring) to log tick by tick between `logFrom` and `logTo` s. */
  logBlocks?: string[];
  logFrom?: number;
  logTo?: number;
}

const SOURCES = ['march', 'sep', 'slide', 'slideOld', 'push', 'rout', 'turnFlank', 'turnTail'] as const;
type Source = typeof SOURCES[number];
const PLACE = ['translate', 'rotate', 'files', 'spacing', 'reslotTick', 'reslotKill'] as const;
type Place = typeof PLACE[number];

interface Acc {
  /** Anchor metres by rule. */
  src: Record<Source, number>;
  /** Net anchor path, m (sum of the per-tick net moves). */
  path: number;
  /** Place metres per dot (mean over the block's dots), by cause. */
  place: Record<Place, number>;
  /** Drawn path per dot, m (mean). */
  dotPath: number;
  /** Dot-frames faster than 8 m/s and all dot-frames. */
  fast: number;
  dotFrames: number;
  filesChanges: number;
  filesReversals: number;
  stateFlips: number;
  targetSwitches: number;
  turnDeg: number;
  /** Largest one-tick move of a dot's place, m. */
  placeJumpMax: number;
  ticks: number;
  /** Dot-frames standing on a building/water cell. */
  onWall: number;
  /** Drawn path per dot (mean) while the dot follows its place, fights one on one at the contact line, or routs (crowd.ts modes). */
  pathPlace: number;
  pathContact: number;
  pathRout: number;
}

const blank = (): Acc => ({
  src: Object.fromEntries(SOURCES.map(s => [s, 0])) as Record<Source, number>,
  path: 0,
  place: Object.fromEntries(PLACE.map(s => [s, 0])) as Record<Place, number>,
  dotPath: 0, fast: 0, dotFrames: 0, filesChanges: 0, filesReversals: 0, stateFlips: 0, targetSwitches: 0, turnDeg: 0, placeJumpMax: 0, ticks: 0, onWall: 0, pathPlace: 0, pathContact: 0, pathRout: 0,
});

interface Snap { x: number; y: number; fx: number; fy: number; files: number; gap: number; gapY: number }
const snapOf = (f: Formation): Snap => ({ x: f.x, y: f.y, fx: f.fx, fy: f.fy, files: f.files, gap: f.gap, gapY: f.gapY });
const at = (s: Snap, slot: number, out: { x: number; y: number }) => slotPosition(s as unknown as Formation, slot, out);

export const WINDOWS = [
  { name: 'first tick (0-0.1 s)', from: 0, to: 0.1001 },
  { name: 'start (0.1-2 s)', from: 0.1001, to: 2 },
  { name: 'march (2-12 s)', from: 2, to: 12 },
  { name: '12-40 s', from: 12, to: 40 },
  { name: '40 s-end', from: 40, to: Infinity },
];

export const runAccount = (o: AccountOptions) => {
  const armies = buildArmies(makeScenario(o.composition, o.size, o.enemy, 'hd', 'ULTRA'));
  const size = suggestHostField(armies.player, armies.enemy);
  const field = fieldGeometry(size.widthM, size.depthM);
  const places = { ...autoHostDeploy(armies.player, 'PLAYER', size), ...autoHostDeploy(armies.enemy, 'ENEMY', size) };
  const eng = toEngine(places, size);
  const ground = o.ground ? groundOf(o.ground) : null;
  MOTION.lines = false;
  MOTION.flow = !!o.flow;
  MOTION.ownCount = !!o.flow;
  const battle = new LiveBattle({
    player: armies.player, enemy: armies.enemy, positions: eng.positions, shapes: eng.shapes, seed: o.seed, quality: o.quality,
    playerColor: '#ef4444', enemyColor: '#d4a017', field, ground,
  });
  const sim = battle.sim;
  sim.crowd.mode = o.flow ? 'flow' : 'crowd';
  const m = field.mPerPx;
  const forms = sim.formations;
  const names = forms.map(f => `${f.team[0]}:${f.defId}#${f.index}`);
  const internals = battle as unknown as { stackOf: { count: number }[]; target: Int32Array };
  const FRAME = o.baseMs ?? 1000 / 60;
  const frames = Math.round((o.seconds * 1000) / (FRAME * o.speed));
  const n = sim.particles.length;

  // The per-rule probe (scripts/battle-trace.mjs puts calls to it into formations.ts and live.ts in its build).
  const tickSrc: Record<Source, number>[] = forms.map(() => Object.fromEntries(SOURCES.map(s => [s, 0])) as Record<Source, number>);
  const g = globalThis as unknown as { __acc?: (i: number, k: Source, v: number) => void };
  g.__acc = (i, k, v) => { tickSrc[i][k] += v; };

  const acc: Acc[][] = WINDOWS.map(() => forms.map(blank));
  const windowOf = (t: number) => WINDOWS.findIndex(w => t > w.from - 1e-9 && t <= w.to);

  // Two depths of one block at the start: the dots' (formations.ts depthOf, used by push-apart, held-behind, blocking)
  // and the men's (live.ts rect, used for contact, blows and the push).
  const depths = forms.map(f => {
    const s = internals.stackOf[f.index];
    const w = widthOf(f);
    const filesMen = f.real ? Math.max(1, Math.round(w / (f.acrossPx * f.kx))) : f.files;
    const dMen = f.real ? Math.max(1, Math.ceil(Math.max(1, s.count) / filesMen)) * f.deepPx * f.ky : depthOf(f);
    return { block: names[f.index], men: s.count, dots: f.live, files: f.files, widthM: Math.round(w * m), depthDotsM: Math.round(depthOf(f) * m), depthMenM: Math.round(dMen * m), gapM: +(f.gap * m).toFixed(2), gapYM: +(f.gapY * m).toFixed(2) };
  });

  // Every dot's offset from its slot (spawn.ts standOff, world axes), m: how far a dot stands off its grid place by design.
  const standOffM = forms.map(f => {
    const d = sim.particles.filter(p => p.stackIndex === f.index).map(p => Math.hypot(p.jx, p.jy) * m).sort((a, b) => a - b);
    return { block: names[f.index], p50: +(d[Math.floor(d.length / 2)] ?? 0).toFixed(1), p95: +(d[Math.floor(d.length * 0.95)] ?? 0).toFixed(1), max: +(d[d.length - 1] ?? 0).toFixed(1), gapM: +(f.gap * m).toFixed(1) };
  });

  const log: Record<string, unknown>[] = [];
  const logWanted = (f: Formation) => (o.logBlocks ?? []).some(b => names[f.index].includes(b));
  const prevFilesDelta = new Int32Array(forms.length);
  const prevState = forms.map(f => f.state);
  const prevTarget = Int32Array.from(internals.target);
  const px = new Float64Array(n), py = new Float64Array(n);
  for (let i = 0; i < n; i++) { px[i] = sim.particles[i].x; py[i] = sim.particles[i].y; }
  const slot0 = new Int32Array(n);
  const p0 = { x: 0, y: 0 }, pa = { x: 0, y: 0 }, pb = { x: 0, y: 0 };
  let simMs = 0, tickAcc = 0, realAcc = 0;

  const runTick = () => {
    const t = (simMs + 1e-6) / 1000;
    const w = windowOf(Math.max(t, 1e-6));
    const before = forms.map(snapOf);
    for (let i = 0; i < n; i++) slot0[i] = sim.particles[i].slot;
    for (const s of tickSrc) for (const k of SOURCES) s[k] = 0;
    battle.step(true);
    const tNow = simMs / 1000;
    for (const f of forms) {
      const a = acc[w][f.index];
      const b0 = before[f.index];
      a.ticks++;
      for (const k of SOURCES) a.src[k] += tickSrc[f.index][k] * m;
      a.path += Math.hypot(f.x - b0.x, f.y - b0.y) * m;
      const dFiles = f.files - b0.files;
      if (dFiles !== 0) {
        a.filesChanges++;
        if (prevFilesDelta[f.index] !== 0 && Math.sign(dFiles) !== Math.sign(prevFilesDelta[f.index])) a.filesReversals++;
        prevFilesDelta[f.index] = dFiles;
      }
      if (f.state !== prevState[f.index]) a.stateFlips++;
      const tg = internals.target[f.index];
      if (tg !== prevTarget[f.index] && prevTarget[f.index] >= 0) a.targetSwitches++;
      const turn = Math.acos(Math.max(-1, Math.min(1, b0.fx * f.fx + b0.fy * f.fy))) * 180 / Math.PI;
      a.turnDeg += turn;
      if (logWanted(f) && tNow >= (o.logFrom ?? 0) && tNow <= (o.logTo ?? 0)) {
        log.push({
          t: +tNow.toFixed(1), block: names[f.index], state: f.state, prevState: prevState[f.index], target: tg >= 0 ? names[tg] : '-',
          files: `${b0.files}->${f.files}`, kx: `${(b0.gap / f.gap0).toFixed(2)}->${f.kx.toFixed(2)}`, gapY_m: +(f.gapY * m).toFixed(2), live: f.live,
          depthDots_m: Math.round(depthOf(f) * m), turnDeg: +turn.toFixed(2),
          march_m: +(tickSrc[f.index].march * m).toFixed(2), sep_m: +(tickSrc[f.index].sep * m).toFixed(2), slide_m: +(tickSrc[f.index].slide * m).toFixed(2),
          push_m: +(tickSrc[f.index].push * m).toFixed(2), net_m: +(Math.hypot(f.x - b0.x, f.y - b0.y) * m).toFixed(2),
        });
      }
      prevState[f.index] = f.state;
      prevTarget[f.index] = tg;
    }
    // Every living dot: how far its place moved in this tick, split by cause (order: translate, rotate, files, spacing, slot).
    const sums = forms.map(() => ({ translate: 0, rotate: 0, files: 0, spacing: 0, reslotTick: 0, n: 0, max: 0 }));
    for (let i = 0; i < n; i++) {
      const p = sim.particles[i];
      if (p.dead) continue;
      const f = forms[p.stackIndex];
      const b0 = before[f.index];
      const s1 = snapOf(f);
      const sm = sums[f.index];
      at(b0, slot0[i], p0);
      const steps: [keyof typeof sm, Snap, number][] = [
        ['translate', { ...b0, x: s1.x, y: s1.y }, slot0[i]],
        ['rotate', { ...b0, x: s1.x, y: s1.y, fx: s1.fx, fy: s1.fy }, slot0[i]],
        ['files', { ...s1, gap: b0.gap, gapY: b0.gapY }, slot0[i]],
        ['spacing', s1, slot0[i]],
        ['reslotTick', s1, p.slot],
      ];
      pa.x = p0.x; pa.y = p0.y;
      for (const [k, s, sl] of steps) {
        at(s, sl, pb);
        (sm[k] as number) += Math.hypot(pb.x - pa.x, pb.y - pa.y) * m;
        pa.x = pb.x; pa.y = pb.y;
      }
      const total = Math.hypot(pa.x - p0.x, pa.y - p0.y) * m;
      if (total > sm.max) sm.max = total;
      sm.n++;
    }
    for (const f of forms) {
      const sm = sums[f.index];
      if (!sm.n) continue;
      const a = acc[w][f.index];
      for (const k of ['translate', 'rotate', 'files', 'spacing', 'reslotTick'] as const) a.place[k] += sm[k] / sm.n;
      if (sm.max > a.placeJumpMax) a.placeJumpMax = sm.max;
    }
  };

  // Head-counts and every block's shape twice a battle second, to compare with the bench panel ("undead N vs M").
  const timeline: Record<string, unknown>[] = [];
  let nextStamp = 0;
  const stamp = () => {
    const men = { PLAYER: 0, ENEMY: 0 } as Record<string, number>;
    forms.forEach(f => { men[f.team] += internals.stackOf[f.index].count; });
    const row: Record<string, unknown> = { t: +(simMs / 1000).toFixed(1), undead: men.PLAYER, hunters: men.ENEMY };
    for (const f of forms) if (f.live > 3) row[names[f.index].slice(2)] = `${f.state[0]} ${f.files}f k${f.kx.toFixed(2)} (${Math.round(f.x * m)},${Math.round(f.y * m)})`;
    timeline.push(row);
  };
  for (let k = 1; k <= frames && !battle.ended; k++) {
    if (simMs >= nextStamp) { stamp(); nextStamp += 500; }
    const frameMs = FRAME;
    if (o.burst) {
      realAcc += frameMs;
      while (realAcc >= RULES.tickMs - 1e-6) { for (let s = 0; s < o.speed && !battle.ended; s++) runTick(); realAcc -= RULES.tickMs; }
    } else {
      tickAcc += frameMs * o.speed;
      while (tickAcc >= RULES.tickMs - 1e-6 && !battle.ended) { runTick(); tickAcc -= RULES.tickMs; }
    }
    // Kills in the dot step re-slot the dots behind (deaths.ts closeRanks).
    for (let i = 0; i < n; i++) slot0[i] = sim.particles[i].slot;
    sim.step(frameMs * o.speed, Math.min(1, frameMs / (RULES.tickMs * 0.8)), null, () => {});
    simMs += frameMs * o.speed;
    const t = simMs / 1000;
    const w = windowOf(t);
    const dtS = (frameMs * o.speed) / 1000;
    const kill = new Float64Array(forms.length), cnt = new Int32Array(forms.length);
    const path = new Float64Array(forms.length), pContact = new Float64Array(forms.length), pRout = new Float64Array(forms.length);
    const crowdIn = sim.crowd as unknown as { hot: Uint8Array; frontRanks: Int32Array };
    for (let i = 0; i < n; i++) {
      const p = sim.particles[i];
      if (p.dead) { px[i] = p.x; py[i] = p.y; continue; }
      const f = forms[p.stackIndex];
      if (p.slot !== slot0[i]) {
        at(snapOf(f), slot0[i], pa); at(snapOf(f), p.slot, pb);
        kill[f.index] += Math.hypot(pb.x - pa.x, pb.y - pa.y) * m;
      }
      const d = Math.hypot(p.x - px[i], p.y - py[i]) * m;
      px[i] = p.x; py[i] = p.y;
      path[f.index] += d;
      if (f.state === 'ROUTING') pRout[f.index] += d;
      else if (crowdIn.hot[f.index] && Math.floor(p.slot / f.files) < crowdIn.frontRanks[f.index]) pContact[f.index] += d;
      cnt[f.index]++;
      const a = acc[w][f.index];
      a.dotFrames++;
      if (d / dtS > 8) a.fast++;
      if (ground && !p.isFlying) {
        const cx = Math.floor(p.x / ground.cell), cy = Math.floor(p.y / ground.cell);
        const kind = cx >= 0 && cy >= 0 && cx < ground.cols && cy < ground.rows ? ground.kind[cy * ground.cols + cx] : 0;
        if (kind === GROUND.BUILDING || kind === GROUND.WATER) a.onWall++;
      }
    }
    for (const f of forms) {
      if (!cnt[f.index]) continue;
      acc[w][f.index].place.reslotKill += kill[f.index] / cnt[f.index];
      acc[w][f.index].dotPath += path[f.index] / cnt[f.index];
      acc[w][f.index].pathContact += pContact[f.index] / cnt[f.index];
      acc[w][f.index].pathRout += pRout[f.index] / cnt[f.index];
      acc[w][f.index].pathPlace += (path[f.index] - pContact[f.index] - pRout[f.index]) / cnt[f.index];
    }
  }

  const windows = WINDOWS.map((win, wi) => ({
    window: win.name,
    blocks: forms.map(f => {
      const a = acc[wi][f.index];
      const anchorSum = a.src.march + a.src.sep + a.src.slide + a.src.slideOld + a.src.push + a.src.rout;
      const placeSum = PLACE.reduce((s, k) => s + a.place[k], 0);
      return {
        block: names[f.index], ticks: a.ticks,
        march: +a.src.march.toFixed(1), sep: +a.src.sep.toFixed(1), slide: +(a.src.slide + a.src.slideOld).toFixed(1), push: +a.src.push.toFixed(1), rout: +a.src.rout.toFixed(1),
        anchorNet: +a.path.toFixed(1), cancelled: +(anchorSum - a.path).toFixed(1),
        turnDeg: +a.turnDeg.toFixed(1), turnTail: +a.src.turnTail.toFixed(1), turnFlank: +a.src.turnFlank.toFixed(1),
        place_translate: +a.place.translate.toFixed(1), place_rotate: +a.place.rotate.toFixed(1), place_files: +a.place.files.toFixed(1), place_spacing: +a.place.spacing.toFixed(1),
        place_reslotTick: +a.place.reslotTick.toFixed(1), place_reslotKill: +a.place.reslotKill.toFixed(1), placeSum: +placeSum.toFixed(1), placeJumpMax: +a.placeJumpMax.toFixed(0),
        dotPath: +a.dotPath.toFixed(1), pathPlace: +a.pathPlace.toFixed(1), pathContact: +a.pathContact.toFixed(1), pathRout: +a.pathRout.toFixed(1), fastPct: a.dotFrames ? +(100 * a.fast / a.dotFrames).toFixed(1) : 0, onWallPct: a.dotFrames ? +(100 * a.onWall / a.dotFrames).toFixed(1) : 0,
        filesChanges: a.filesChanges, filesReversals: a.filesReversals, stateFlips: a.stateFlips, targetSwitches: a.targetSwitches,
      };
    }),
  }));
  // Free walk: per block, how many men have no way to the enemy (route field cost Infinity where they stand) and how
  // many stand still (slower than 0.1 m/s), at the end of the run.
  const flowDiag: Record<string, unknown>[] = [];
  const fc = sim.crowd.flow as unknown as { fields: ({ dist: Float32Array; dx: Float32Array; dy: Float32Array } | undefined)[] };
  if (o.flow && battle.nav) {
    const dir = { x: 0, y: 0 };
    for (const f of forms) {
      let men = 0, noWay = 0, still = 0, stillWithWay = 0, offGrid = 0, onClosed = 0, ownCellNoWay = 0;
      for (const p of sim.particles) {
        if (p.dead || p.stackIndex !== f.index || p.isFlying) continue;
        men++;
        const fl = fc.fields[p.team === 'PLAYER' ? 0 : 1];
        const d = fl ? battle.nav.flowAt(fl, p.x, p.y, dir) : Infinity;
        const v = Math.hypot(p.vx, p.vy) * m * 1000;
        if (!Number.isFinite(d)) {
          noWay++;
          const g2 = battle.nav.g, cx = Math.floor(p.x / g2.cell), cy = Math.floor(p.y / g2.cell);
          const c = cy * g2.cols + cx;
          if (cx < 0 || cy < 0 || cx >= g2.cols || cy >= g2.rows) offGrid++;
          else if (g2.kind[c] >= 3) onClosed++;
          else if (fl && !Number.isFinite(fl.dist[c])) ownCellNoWay++;
        }
        if (v < 0.1) { still++; if (Number.isFinite(d)) stillWithWay++; }
      }
      if (men) flowDiag.push({ block: names[f.index], state: f.state, men, noWay, offGrid, onClosed, ownCellNoWay, still, stillWithWay });
    }
  }
  if (o.flow && battle.nav) {
    for (let t = 0; t < 2; t++) {
      const fl = fc.fields[t];
      if (!fl) { flowDiag.push({ block: `field ${t}`, state: 'none' }); continue; }
      let reached = 0, open = 0;
      for (let i = 0; i < fl.dist.length; i++) { if (battle.nav.g.kind[i] < 3) open++; if (Number.isFinite(fl.dist[i])) reached++; }
      flowDiag.push({ block: `field ${t === 0 ? 'undead' : 'hunters'}`, state: `reaches ${reached} of ${open} open cells` });
    }
  }
  delete g.__acc;
  return { field: `${size.widthM} x ${size.depthM} m`, mPerPx: m, dots: n, battleSeconds: simMs / 1000, ended: battle.ended, depths, standOffM, windows, log, timeline, flowDiag };
};
