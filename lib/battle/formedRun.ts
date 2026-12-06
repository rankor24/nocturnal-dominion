import { LiveBattle } from './live';
import { RULES } from './rules';
import { fieldGeometry } from './movement';
import { autoHostDeploy, suggestHostField, toEngine } from './host';
import { buildArmies, CompositionId, makeScenario, EnemySpec } from './stress';
import { groundOf, type GroundFixture } from './motionRun';
import { MOTION } from './motion';
import { FlowCrowd } from './flowCrowd';
import type { GraphicsQuality } from '../../types';

/**
 * Formed on open ground + Continuum Fluid Clash (lib/battle/flowCrowd.ts, MOTION.formed),
 * headless benchmark and movement/clash audit.
 */

export interface FormedRunOptions {
  composition: CompositionId;
  size: number;
  enemy: EnemySpec;
  ground: GroundFixture | null;
  seed: number;
  quality: GraphicsQuality;
  seconds: number;
  /** false: the pure free walk (`&form=off`), to compare. */
  formed: boolean;
  /** Battle seconds at which to keep every dot (x, y in m, team, block). */
  snapAt?: number[];
}

export interface FormedMetrics {
  maxMps: number;
  overSpeedPct: number;
  jitterPct: number;
  inWallPct: number;
  friendlyOverlapPct: number;
  clashCellsPeak: number;
  frontShiftM: number;
}

export const runFormed = (o: FormedRunOptions) => {
  const armies = buildArmies(makeScenario(o.composition, o.size, o.enemy, 'hd', 'ULTRA'));
  const size = suggestHostField(armies.player, armies.enemy);
  const field = fieldGeometry(size.widthM, size.depthM);
  const places = { ...autoHostDeploy(armies.player, 'PLAYER', size), ...autoHostDeploy(armies.enemy, 'ENEMY', size) };
  const eng = toEngine(places, size);
  const ground = o.ground ? groundOf(o.ground) : null;
  MOTION.lines = false;
  MOTION.flow = true;
  MOTION.formed = o.formed;
  MOTION.ownCount = true;
  const battle = new LiveBattle({
    player: armies.player, enemy: armies.enemy, positions: eng.positions, shapes: eng.shapes, seed: o.seed, quality: o.quality,
    playerColor: '#ef4444', enemyColor: '#d4a017', field, ground,
  });
  const sim = battle.sim;
  sim.crowd.mode = 'flow';
  const flow = sim.crowd.flow;
  if (!(flow instanceof FlowCrowd)) throw new Error('formed mode lives in the free walk (motion=flow), not the swarm');
  const m = field.mPerPx;
  const FRAME = 1000 / 60;
  const frames = Math.round((o.seconds * 1000) / FRAME);
  const names = sim.formations.map(f => `${f.team[0]}:${f.defId}#${f.index}`);
  const timeline: Record<string, number | string>[] = [];
  const snaps: { t: number; dots: [number, number, number, number][] }[] = [];
  const pending = [...(o.snapAt ?? [])].sort((a, b) => a - b);
  const switches: { t: number; block: string; to: string }[] = [];
  const last: number[] = sim.formations.map(() => -1);

  const np = sim.particles.length;
  const prevX = new Float32Array(np);
  const prevY = new Float32Array(np);
  const prevDx = new Float32Array(np);
  const prevDy = new Float32Array(np);
  const had = new Uint8Array(np);
  const hasDir = new Uint8Array(np);

  let maxMps = 0;
  let speedSamples = 0;
  let overSpeed = 0;
  let formedMoving = 0;
  let formedJitter = 0;
  let wallSamples = 0;
  let inWall = 0;
  let overlapChecked = 0;
  let overlapFound = 0;
  let clashCellsPeak = 0;
  let firstClashX = NaN, firstClashY = NaN;
  let frontShiftM = 0;

  let minGapPx = Infinity;
  for (const f of sim.formations) if (!f.isFlying && f.gap0 > 0) minGapPx = Math.min(minGapPx, f.gap0);
  if (!Number.isFinite(minGapPx)) minGapPx = 4;
  const ovCell = Math.max(1, minGapPx * 0.6);
  const ovCols = Math.ceil(field.widthPx / ovCell) + 2;
  const ovRows = Math.ceil(field.heightPx / ovCell) + 2;
  const ovHead = new Int32Array(2 * ovCols * ovRows);
  const ovNext = new Int32Array(np);

  const nf = sim.formations.length;
  const maxMarchMps = new Float32Array(nf);
  const maxMeleeMps = new Float32Array(nf);
  const maxRoutMps = new Float32Array(nf);
  for (let b = 0; b < nf; b++) {
    const f = sim.formations[b];
    const baseMps = f.speed * m * 1000;
    const isCav = f.defId.includes('crusader') || f.defId.includes('blood_knight');
    const chMult = f.discipline < 0.3 ? 1.25 : isCav ? 1.75 : 1.5;
    maxMarchMps[b] = baseMps * 1.15;
    maxMeleeMps[b] = baseMps * (f.role === 'MELEE' ? chMult : 1.15);
    maxRoutMps[b] = baseMps * 1.55;
  }
  const auditStride = np > 25000 ? Math.max(1, Math.floor(np / 15000)) : 1;

  let tickAcc = 0, simMs = 0, nextRow = 0;
  let postSnapStarted = false;
  let maxD2 = 0;
  const dtS = FRAME / 1000;
  const invDt = 1 / dtS;
  const minMoveM2 = (0.15 * dtS) ** 2;

  for (let k = 1; k <= frames; k++) {
    tickAcc += FRAME;
    let steppedFirstTick = false;
    while (tickAcc >= RULES.tickMs - 1e-6 && !battle.ended) {
      const wasZero = battle.tick === 0;
      battle.step(true);
      if (wasZero) steppedFirstTick = true;
      tickAcc -= RULES.tickMs;
    }
    if (battle.ended) sim.flushKills(() => {});
    sim.step(FRAME, Math.min(1, FRAME / (RULES.tickMs * 0.8)), null, () => {});
    simMs += FRAME;

    if (steppedFirstTick) {
      // Seed prev positions after initial snapOut so pre-battle building overlap isn't counted as movement
      for (let i = 0; i < np; i += auditStride) {
        const p = sim.particles[i];
        prevX[i] = p.x; prevY[i] = p.y;
        had[i] = p.dead ? 0 : 1;
        hasDir[i] = 0;
      }
      postSnapStarted = true;
    } else if (postSnapStarted) {
      const g = battle.nav?.g ?? null;
      const gCell = g ? g.cell : 1;
      const gCols = g ? g.cols : 0;
      const gRows = g ? g.rows : 0;
      const gKind = g ? g.kind : null;
      for (let i = 0; i < np; i += auditStride) {
        const p = sim.particles[i];
        if (p.dead || p.isFlying) { had[i] = 0; hasDir[i] = 0; continue; }
        const b = p.stackIndex;
        const f = sim.formations[b];
        if (gKind) {
          const cx = (p.x / gCell) | 0, cy = (p.y / gCell) | 0;
          if (cx >= 0 && cy >= 0 && cx < gCols && cy < gRows) {
            wallSamples++;
            if (gKind[cy * gCols + cx] >= 3) inWall++;
          }
        }
        if (had[i]) {
          const dx = (p.x - prevX[i]) * m;
          const dy = (p.y - prevY[i]) * m;
          const d2 = dx * dx + dy * dy;
          if (d2 > maxD2) maxD2 = d2;
          const limit = f.state === 'ROUTING' ? maxRoutMps[b] : f.role === 'MELEE' ? maxMeleeMps[b] : maxMarchMps[b];
          const limD = limit * 1.03 * dtS;
          speedSamples++;
          if (d2 > limD * limD) overSpeed++;

          if (flow.formed[b] && d2 > minMoveM2) {
            formedMoving++;
            if (hasDir[i]) {
              const pd2 = prevDx[i] * prevDx[i] + prevDy[i] * prevDy[i];
              const dot = dx * prevDx[i] + dy * prevDy[i];
              if (pd2 > minMoveM2 && dot < 0 && dot * dot > 0.25 * d2 * pd2) {
                formedJitter++;
              }
            }
            prevDx[i] = dx; prevDy[i] = dy; hasDir[i] = 1;
          } else {
            hasDir[i] = 0;
          }
        }
        prevX[i] = p.x; prevY[i] = p.y; had[i] = 1;
      }
    }

    for (const f of sim.formations) {
      const fm = flow.formed.length ? flow.formed[f.index] : 0;
      if (fm !== last[f.index]) {
        if (last[f.index] >= 0) switches.push({ t: Math.round(simMs / 100) / 10, block: names[f.index], to: fm ? 'formed' : 'loose' });
        last[f.index] = fm;
      }
    }
    if (pending.length && simMs >= pending[0] * 1000) {
      pending.shift();
      snaps.push({ t: Math.round(simMs / 100) / 10, dots: sim.particles.filter(p => !p.dead).map(p => [+(p.x * m).toFixed(2), +(p.y * m).toFixed(2), p.team === 'PLAYER' ? 0 : 1, flow.formed[p.stackIndex] ?? 0]) });
    }
    if (simMs < nextRow) continue;
    nextRow += 1000;

    // Sample fluid clash line breadth and centroid
    const fl = flow.fluid;
    let clCnt = 0, clSumX = 0, clSumY = 0, clW = 0;
    for (let cy = 0; cy < fl.rows; cy++) {
      for (let cx = 0; cx < fl.cols; cx++) {
        const w = fl.clash[cy * fl.cols + cx];
        if (w > 0.02) {
          clCnt++;
          clSumX += (cx + 0.5) * fl.cell * m * w;
          clSumY += (cy + 0.5) * fl.cell * m * w;
          clW += w;
        }
      }
    }
    if (clCnt > clashCellsPeak) clashCellsPeak = clCnt;
    if (clW > 0) {
      const ccx = clSumX / clW, ccy = clSumY / clW;
      if (!Number.isFinite(firstClashX)) { firstClashX = ccx; firstClashY = ccy; }
      else frontShiftM = Math.max(frontShiftM, Math.hypot(ccx - firstClashX, ccy - firstClashY));
    }

    // Sample cross-block friendly overlap (different stackIndex within 0.45 * minGap)
    ovHead.fill(-1);
    const ovN = ovCols * ovRows;
    for (let i = 0; i < np; i++) {
      const p = sim.particles[i];
      if (p.dead || p.isFlying) continue;
      const t = p.team === 'PLAYER' ? 0 : 1;
      const cx = Math.min(ovCols - 1, Math.max(0, Math.floor(p.x / ovCell)));
      const cy = Math.min(ovRows - 1, Math.max(0, Math.floor(p.y / ovCell)));
      const key = t * ovN + cy * ovCols + cx;
      ovNext[i] = ovHead[key];
      ovHead[key] = i;
    }
    const r2 = (minGapPx * 0.45) ** 2;
    const stride = Math.max(1, Math.floor(np / 2000));
    for (let i = 0; i < np; i += stride) {
      const p = sim.particles[i];
      if (p.dead || p.isFlying) continue;
      overlapChecked++;
      const t = p.team === 'PLAYER' ? 0 : 1;
      const cx = Math.min(ovCols - 1, Math.max(0, Math.floor(p.x / ovCell)));
      const cy = Math.min(ovRows - 1, Math.max(0, Math.floor(p.y / ovCell)));
      let hit = false;
      for (let yy = Math.max(0, cy - 1); yy <= Math.min(ovRows - 1, cy + 1) && !hit; yy++) {
        for (let xx = Math.max(0, cx - 1); xx <= Math.min(ovCols - 1, cx + 1) && !hit; xx++) {
          for (let j = ovHead[t * ovN + yy * ovCols + xx]; j >= 0; j = ovNext[j]) {
            const q = sim.particles[j];
            if (q.stackIndex === p.stackIndex) continue;
            if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 < r2) { hit = true; break; }
          }
        }
      }
      if (hit) overlapFound++;
    }

    for (const f of sim.formations) {
      if (f.live <= 0 || f.isFlying) continue;
      const idx = sim.particles.filter(p => !p.dead && p.stackIndex === f.index);
      if (!idx.length) continue;
      const sample = idx.filter((_, j) => j % Math.max(1, Math.floor(idx.length / 300)) === 0);
      const nn = sample.map(p => {
        let b = Infinity;
        for (const q of idx) { if (q === p) continue; const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2; if (d < b) b = d; }
        return Math.sqrt(b) * m;
      }).sort((a, b) => a - b);
      const fi = flow.formedInfo(f.index);
      timeline.push({
        t: Math.round(simMs / 1000), block: names[f.index], mode: flow.formed[f.index] ? 'formed' : 'loose', state: f.state, men: idx.length,
        nnM: +nn[Math.floor(nn.length / 2)].toFixed(2), x: Math.round(f.x * m), y: Math.round(f.y * m), dressed: +fi.dressed.toFixed(2),
        slotErr: +fi.slotErr.toFixed(2), gapM: +(f.gap0 * m).toFixed(2), gapYM: +(f.gapY0 * m).toFixed(2),
        mps: +(fi.speed * m * 1000).toFixed(2), contactM: +(f.contact * m).toFixed(1), files: fi.files, ranks: fi.ranks,
        heading: Math.round(Math.atan2(fi.hy, fi.hx) * 180 / Math.PI),
      });
    }
  }

  maxMps = Math.sqrt(maxD2) * invDt;
  const pct = (a: number, b: number) => (b > 0 ? Math.round((1000 * a) / b) / 10 : 0);
  const metrics: FormedMetrics = {
    maxMps: Math.round(maxMps * 100) / 100,
    overSpeedPct: pct(overSpeed, speedSamples),
    jitterPct: pct(formedJitter, formedMoving),
    inWallPct: pct(inWall, wallSamples),
    friendlyOverlapPct: pct(overlapFound, overlapChecked),
    clashCellsPeak,
    frontShiftM: Math.round(frontShiftM * 10) / 10,
  };

  return { field: { w: size.widthM, d: size.depthM }, mPerPx: m, timeline, switches, snaps, metrics, ended: battle.ended, winner: battle.winner };
};
