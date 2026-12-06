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
 * Formed on open ground (lib/battle/flowCrowd.ts, MOTION.formed), headless check (dev tool, picture only).
 *
 * Runs a free-walk battle (`motion=flow`) on real Riga ground the way the test bench's clock does (display frames of
 * 1/60 s, rules every 100 ms) and keeps, per block and per second: formed or loose, the files it holds, how tidy its men
 * are (median distance to the nearest friend, in m) and its anchor. Optionally the dots at some times, for a picture.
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
  let last: number[] = sim.formations.map(() => -1);
  let tickAcc = 0, simMs = 0, nextRow = 0;
  for (let k = 1; k <= frames; k++) {
    tickAcc += FRAME;
    while (tickAcc >= RULES.tickMs - 1e-6 && !battle.ended) { battle.step(true); tickAcc -= RULES.tickMs; }
    if (battle.ended) sim.flushKills(() => {});
    sim.step(FRAME, Math.min(1, FRAME / (RULES.tickMs * 0.8)), null, () => {});
    simMs += FRAME;
    for (const f of sim.formations) {
      const fm = flow.formed.length ? flow.formed[f.index] : 0;
      if (fm !== last[f.index]) { if (last[f.index] >= 0) switches.push({ t: Math.round(simMs / 100) / 10, block: names[f.index], to: fm ? 'formed' : 'loose' }); last[f.index] = fm; }
    }
    if (pending.length && simMs >= pending[0] * 1000) {
      pending.shift();
      snaps.push({ t: Math.round(simMs / 100) / 10, dots: sim.particles.filter(p => !p.dead).map(p => [+(p.x * m).toFixed(2), +(p.y * m).toFixed(2), p.team === 'PLAYER' ? 0 : 1, flow.formed[p.stackIndex] ?? 0]) });
    }
    if (simMs < nextRow) continue;
    nextRow += 1000;
    for (const f of sim.formations) {
      if (f.live <= 0 || f.isFlying) continue;
      const idx = sim.particles.filter(p => !p.dead && p.stackIndex === f.index);
      if (!idx.length) continue;
      // Median nearest-friend distance over a sample of up to 300 men (a tidy block: about its spacing; a stream: less).
      const sample = idx.filter((_, j) => j % Math.max(1, Math.floor(idx.length / 300)) === 0);
      const nn = sample.map(p => { let b = Infinity; for (const q of idx) { if (q === p) continue; const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2; if (d < b) b = d; } return Math.sqrt(b) * m; }).sort((a, b) => a - b);
      const fi = flow.formedInfo(f.index);
      timeline.push({ t: Math.round(simMs / 1000), block: names[f.index], mode: flow.formed[f.index] ? 'formed' : 'loose', state: f.state, men: idx.length, nnM: +nn[Math.floor(nn.length / 2)].toFixed(2), x: Math.round(f.x * m), y: Math.round(f.y * m), dressed: +fi.dressed.toFixed(2), slotErr: +fi.slotErr.toFixed(2), gapM: +(f.gap0 * m).toFixed(2), gapYM: +(f.gapY0 * m).toFixed(2), mps: +(fi.speed * m * 1000).toFixed(2), contactM: +(f.contact * m).toFixed(1), files: fi.files, ranks: fi.ranks, heading: Math.round(Math.atan2(fi.hy, fi.hx) * 180 / Math.PI) });
    }
  }
  return { field: { w: size.widthM, d: size.depthM }, mPerPx: m, timeline, switches, snaps, ended: battle.ended, winner: battle.winner };
};
