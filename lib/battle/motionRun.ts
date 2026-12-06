import { LiveBattle } from './live';
import { RULES } from './rules';
import { autoDeploy } from './deploy';
import { fieldGeometry } from './movement';
import { suggestFieldSize } from './battlefield';
import { MotionCheck, MotionLog } from './motionCheck';
import { MOTION } from './motion';
import { buildArmies, CompositionId, makeScenario } from './stress';
import type { GroundData } from './ground';
import type { GraphicsQuality } from '../../types';

/**
 * Headless twin of the test bench's manual clock (components/dev/MapBattlePage.tsx, clock=manual): one campaign battle
 * (old fixed-size blocks, the game's own rows) on a ground grid read from the real map, stepped in 1/60 s frames with a
 * 100 ms rules tick in between, and the per-frame movement checks of lib/battle/motionCheck.ts on every frame.
 * Picture only: the battle's counts come from lib/battle/live.ts unchanged.
 */

/** A ground grid saved from the bench (`?mapbattle=1&dump=1`, snapshot().groundDump). */
export interface GroundFixture {
  spot: { name: string; lng: number; lat: number; bearing: number };
  widthM: number;
  depthM: number;
  cols: number;
  rows: number;
  cell: number;
  kind: number[];
  owner: number[];
  /** [id, height m, area m², x px, y px] */
  buildings: number[][];
}

const unrle = <T extends Uint8Array | Int32Array>(pairs: number[], out: T): T => {
  let o = 0;
  for (let i = 0; i < pairs.length; i += 2) { out.fill(pairs[i], o, o + pairs[i + 1]); o += pairs[i + 1]; }
  return out;
};

export const groundOf = (f: GroundFixture): GroundData => ({
  cols: f.cols, rows: f.rows, cell: f.cell,
  kind: unrle(f.kind, new Uint8Array(f.cols * f.rows)),
  owner: unrle(f.owner, new Int32Array(f.cols * f.rows)),
  buildings: f.buildings.map(([id, h, area, x, y]) => ({ id, h, area, x, y })),
});

export interface MotionRunOptions {
  composition: CompositionId;
  size: number;
  ground: GroundFixture | null;
  seed: number;
  quality: GraphicsQuality;
  seconds: number;
  /** Battle speed (1 = the campaign's 1x). */
  speed?: number;
  /** Size of the human army relative to the undead one (default 1). */
  enemyScale?: number;
  /** Soldiers keep their place in the line (lib/battle/lines.ts). */
  lines?: boolean;
  /** The rules re-read their own head-count every tick (on with `lines`; lib/battle/motion.ts). */
  ownCount?: boolean;
  /** Old blocks keep their shape moving sideways past buildings (rules change, lib/battle/motion.ts). */
  streetFix?: boolean;
  /** Personal offset of the men in lines mode (share of spacing). */
  disorder?: number;
}

export const runMotion = (o: MotionRunOptions) => {
  const base = buildArmies(makeScenario(o.composition, o.size, { kind: 'mirror' }, 'hd', 'ULTRA'));
  // The human army at `enemyScale` of the undead's size (1 = the same size), so a beaten human host can be seen running.
  const k = o.enemyScale ?? 1;
  const armies = { player: base.player, enemy: base.enemy.map(s => ({ ...s, count: Math.max(1, Math.round(s.count * k)), totalHp: Math.max(1, Math.round(s.totalHp * k)) })) };
  const men = (a: typeof armies.player) => a.reduce((s, x) => s + x.count, 0);
  const size = o.ground ? { widthM: o.ground.widthM, depthM: o.ground.depthM } : suggestFieldSize(Math.max(men(armies.player), men(armies.enemy)));
  const field = fieldGeometry(size.widthM, size.depthM);
  const positions = { ...autoDeploy(armies.player, 'PLAYER', size), ...autoDeploy(armies.enemy, 'ENEMY', size) };
  const ground = o.ground ? groundOf(o.ground) : null;
  MOTION.lines = !!o.lines;
  MOTION.ownCount = !!o.lines || !!o.ownCount;
  MOTION.streetFix = !!o.streetFix;
  const battle = new LiveBattle({
    player: armies.player, enemy: armies.enemy, positions, seed: o.seed, quality: o.quality,
    playerColor: '#ef4444', enemyColor: '#d4a017', field, ground,
  });
  const sim = battle.sim;
  sim.crowd.mode = o.lines ? 'lines' : 'crowd';
  if (o.disorder !== undefined) sim.crowd.lines.disorder = o.disorder;
  const check = new MotionCheck(field.mPerPx, battle.nav?.g ?? null);
  const whole = new MotionLog();
  // Windows: before any block is in contact, the first 5 s of contact, after that.
  const windows = { march: new MotionLog(), contact: new MotionLog(), fight: new MotionLog(), after: new MotionLog() };
  let contactAt = -1;
  const speed = o.speed ?? 1;
  const FRAME = 1000 / 60;
  let tickAcc = 0, simMs = 0;
  // Until the battle ends and 10 s more (the beaten side running), or `seconds` of battle at most.
  const frames = Math.round((o.seconds * 1000) / (FRAME * speed));
  let endedAt = -1, flushed = false;
  for (let k = 0; k < frames; k++) {
    tickAcc += FRAME * speed;
    while (tickAcc >= RULES.tickMs - 1e-6 && !battle.ended) { battle.step(true); tickAcc -= RULES.tickMs; }
    if (battle.ended && endedAt < 0) endedAt = simMs;
    if (endedAt >= 0 && simMs - endedAt > 10000) break;
    const routing = battle.ended && battle.reason === 'ROUTED' ? (battle.winner === 'PLAYER' ? 'ENEMY' : 'PLAYER') : null;
    if (battle.ended && !flushed) { sim.flushKills(() => {}); flushed = true; }
    sim.step(FRAME * speed, Math.min(1, FRAME / (RULES.tickMs * 0.8)), routing, () => {});
    simMs += FRAME * speed;
    const m = check.sample(sim, simMs / 1000, FRAME * speed);
    whole.add(m);
    if (contactAt < 0 && sim.formations.some(f => f.live > 0 && f.state === 'ENGAGED' && !f.isFlying)) contactAt = simMs;
    const w = battle.ended ? windows.after : contactAt < 0 ? windows.march : simMs - contactAt < 5000 ? windows.contact : windows.fight;
    w.add(m);
  }
  return {
    field: `${size.widthM} x ${size.depthM} m`, ground: o.ground?.spot.name ?? 'open field',
    dots: sim.particles.length, contactAt: contactAt < 0 ? null : +(contactAt / 1000).toFixed(1),
    seconds: +(simMs / 1000).toFixed(1), ended: battle.ended, endedAt: endedAt < 0 ? null : +(endedAt / 1000).toFixed(1), winner: battle.winner, reason: battle.reason,
    men: { player: men(battle.armies.PLAYER), enemy: men(battle.armies.ENEMY) },
    whole: whole.summary(),
    march: windows.march.summary(), contact: windows.contact.summary(), fight: windows.fight.summary(), after: windows.after.summary(),
  };
};
