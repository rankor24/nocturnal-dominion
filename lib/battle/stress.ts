import { ArmyStack, FactionId, GraphicsQuality, TerritoryTier, UNIT_DEFINITIONS } from '../../types';
import { generateEnemyGarrison } from '../../store/battleStore';
import { BATTLE_QUALITY } from '../battleQuality';
import { BattleSim } from './battleSim';
import { autoDeploy } from './deploy';
import { sampleTimeline } from './playback';
import { resolveBattle } from './resolve';
import { garrisonSeed } from './rng';
import { makeLayoutContext } from './spawn';
import type { BattleTimeline } from './types';

/** Largest army the game allows (store/gameStore.ts GLOBAL_ARMY_CAP). */
export const ARMY_CAP = 500000;

export const ARMY_SIZES = [1000, 5000, 15000, 50000, 100000, 250000, 500000];

export const SCREENS = {
  modal: { width: 800, height: 600 },
  hd: { width: 1280, height: 720 },
  fhd: { width: 1920, height: 1080 },
} as const;
export type ScreenId = keyof typeof SCREENS;

const stack = (defId: string, count: number, uid: string): ArmyStack => ({
  uid,
  defId,
  count: Math.max(1, Math.round(count)),
  totalHp: Math.max(1, Math.round(count)) * UNIT_DEFINITIONS[defId].baseStats.hp,
  upgrades: [],
  equippedItems: [],
});

/** Player armies by shape. `n` is the real number of soldiers. */
export const COMPOSITIONS = {
  archers: (n: number) => [stack('skeleton_archer', n, 'p-arch')],
  'archers+screen': (n: number) => [stack('skeleton_warrior', n * 0.3, 'p-screen'), stack('skeleton_archer', n * 0.7, 'p-arch')],
  'archers+champions': (n: number) => [stack('skeleton_champion', n * 0.1, 'p-champ'), stack('skeleton_warrior', n * 0.2, 'p-screen'), stack('skeleton_archer', n * 0.7, 'p-arch')],
  zombies: (n: number) => [stack('zombie', n, 'p-zomb')],
  mixed: (n: number) => [
    stack('skeleton_warrior', n * 0.35, 'p-war'), stack('zombie', n * 0.25, 'p-zomb'), stack('skeleton_archer', n * 0.3, 'p-arch'),
    stack('lich', n * 0.05, 'p-lich'), stack('bone_dragon', Math.max(1, n * 0.0005), 'p-drag'),
  ],
  // Dev bench only: the vampire lord with his guard, so hero spells and the rarer attacks can be seen.
  hero: (n: number) => [
    stack('vampire_lord_hero', 1, 'p-hero'), stack('skeleton_warrior', n * 0.3, 'p-war'), stack('zombie', n * 0.25, 'p-zomb'),
    stack('blood_knight', n * 0.05, 'p-knight'), stack('vampire_marksman', n * 0.15, 'p-mark'), stack('skeleton_archer', n * 0.2, 'p-arch'),
    stack('banshee', n * 0.05, 'p-ban'),
  ],
  flyers: (n: number) => [stack('spectre', n * 0.6, 'p-spec'), stack('banshee', n * 0.4, 'p-ban')],
  artillery: (n: number) => [stack('skeleton_warrior', n * 0.4, 'p-screen'), stack('bombard_cannon', n * 0.1, 'p-cannon'), stack('skeleton_archer', n * 0.5, 'p-arch')],
} as const;
export type CompositionId = keyof typeof COMPOSITIONS;

export type EnemySpec =
  | { kind: 'mirror' }
  | { kind: 'garrison'; faction: FactionId; tier: TerritoryTier };

export interface StressScenario {
  id: string;
  label: string;
  composition: CompositionId;
  /** Real soldiers on the player side. */
  size: number;
  enemy: EnemySpec;
  screen: ScreenId;
  quality: GraphicsQuality;
}

const enemyArmy = (spec: EnemySpec, size: number): ArmyStack[] => {
  if (spec.kind === 'garrison') {
    return generateEnemyGarrison(spec.faction, spec.tier, garrisonSeed(`stress-${spec.faction}`, spec.tier));
  }
  return [stack('town_guard', size * 0.5, 'e-guard'), stack('crossbowman', size * 0.4, 'e-xbow'), stack('crusader', size * 0.1, 'e-crus')];
};

export const buildArmies = (s: StressScenario) => ({
  player: COMPOSITIONS[s.composition](s.size),
  enemy: enemyArmy(s.enemy, s.size),
});

export const scenarioId = (composition: CompositionId, size: number, enemy: EnemySpec, screen: ScreenId, quality: GraphicsQuality) =>
  `${composition}-${size / 1000}k-${enemy.kind === 'mirror' ? 'mirror' : `${enemy.faction.toLowerCase()}-t${enemy.tier}`}-${screen}-${quality.toLowerCase()}`;

export const makeScenario = (composition: CompositionId, size: number, enemy: EnemySpec, screen: ScreenId, quality: GraphicsQuality): StressScenario => ({
  id: scenarioId(composition, size, enemy, screen, quality),
  label: `${composition} ${size.toLocaleString()} vs ${enemy.kind === 'mirror' ? 'mirror army' : `${enemy.faction} tier ${enemy.tier}`} · ${screen} · ${quality}`,
  composition, size, enemy, screen, quality,
});

const MIRROR: EnemySpec = { kind: 'mirror' };
const DOMINION = (faction: FactionId): EnemySpec => ({ kind: 'garrison', faction, tier: TerritoryTier.DOMINION });
const STRONGHOLD = (faction: FactionId): EnemySpec => ({ kind: 'garrison', faction, tier: TerritoryTier.STRONGHOLD });

/** The set the browser page and the CLI run. Short on purpose: each row has a reason. */
export const STRESS_SCENARIOS: StressScenario[] = [
  // Size ladder with archers: where does it break?
  ...ARMY_SIZES.map(n => makeScenario('archers+screen', n, MIRROR, 'hd', n >= 250000 ? 'BENCHMARK' : n >= 100000 ? 'BENCHMARK' : n >= 50000 ? 'ULTRA' : n >= 15000 ? 'HIGH' : 'MEDIUM')),
  // The archer cases Boris asked about
  makeScenario('archers', 100000, MIRROR, 'hd', 'ULTRA'),
  makeScenario('archers+screen', 300000, DOMINION(FactionId.CHURCH_INQUISITION), 'hd', 'BENCHMARK'),
  makeScenario('archers+screen', 300000, DOMINION(FactionId.MERCHANT_GUILD), 'hd', 'BENCHMARK'),
  makeScenario('archers+screen', 300000, DOMINION(FactionId.VAMPIRE_HUNTERS), 'hd', 'BENCHMARK'),
  makeScenario('archers+champions', 100000, STRONGHOLD(FactionId.MERCHANT_GUILD), 'hd', 'ULTRA'),
  // Other shapes at scale
  makeScenario('zombies', 100000, MIRROR, 'hd', 'ULTRA'),
  makeScenario('mixed', 100000, DOMINION(FactionId.PEASANT_VILLAGES), 'hd', 'ULTRA'),
  makeScenario('flyers', 50000, MIRROR, 'hd', 'HIGH'),
  makeScenario('artillery', 50000, MIRROR, 'hd', 'HIGH'),
  // Small screens
  makeScenario('archers+screen', 100000, MIRROR, 'modal', 'ULTRA'),
  makeScenario('archers+screen', 15000, MIRROR, 'modal', 'MEDIUM'),
  makeScenario('archers+screen', 100000, MIRROR, 'fhd', 'BENCHMARK'),
];

export interface HeadlessResult {
  id: string;
  label: string;
  realPlayer: number;
  realEnemy: number;
  visibleDots: number;
  resolverMs: number;
  ticks: number;
  fightSeconds: number;
  winner: string;
  reason: string;
  playerLossPct: number;
  enemyLossPct: number;
  spawnMs: number;
  /** Mean ms per 16.7 ms simulation step, by stage, over the simulated part of the fight. */
  stepMs: { kills: number; forms: number; dots: number; volleys: number; total: number };
  maxStepMs: number;
  /** Blocks that stick out of the field, or lie on top of a friendly block, at spawn. */
  offscreenPx: number;
  overlappingBlocks: number;
  projectilePeak: number;
  /** Dots left over (+) or missing (-) against the resolver's final counts, summed over regiments. 0 = picture and rules agree. */
  dotDrift: number | null;
}

const total = (army: ArmyStack[]) => army.reduce((a, s) => a + s.count, 0);

/** Footprint of every regiment at spawn, from their front-centre and block size. */
export const blockFootprints = (sim: BattleSim) =>
  sim.formations.map(f => {
    const depth = Math.max(1, Math.ceil(f.live / f.files)) * f.gap;
    const w = f.files * f.gap;
    return { team: f.team, x0: f.x - w / 2, x1: f.x + w / 2, y0: Math.min(f.y, f.y - f.fy * depth), y1: Math.max(f.y, f.y - f.fy * depth) };
  });

/**
 * Run one scenario without a screen: real resolver, real regiments, real kill queue.
 * `maxSeconds` bounds how much of the fight is simulated frame by frame.
 */
export const runHeadless = (s: StressScenario, maxSeconds = 30): HeadlessResult => {
  const { width, height } = SCREENS[s.screen];
  const { player, enemy } = buildArmies(s);
  const positions = { ...autoDeploy(player, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };

  let t0 = performance.now();
  const timeline: BattleTimeline = resolveBattle({ player, enemy, positions, seed: 1 });
  const resolverMs = performance.now() - t0;

  const sim = new BattleSim();
  t0 = performance.now();
  sim.spawn({
    playerArmy: player, enemyArmy: enemy, positions, width, height,
    maxPerSide: BATTLE_QUALITY[s.quality].maxVisiblePerSide,
    quality: s.quality, dpr: 1, playerColor: '#ef4444', enemyColor: '#fbbf24',
  }, BATTLE_QUALITY[s.quality].maxEffects);
  const spawnMs = performance.now() - t0;
  const visibleDots = sim.particles.length;

  const feet = blockFootprints(sim);
  let offscreenPx = 0;
  for (const b of feet) offscreenPx = Math.max(offscreenPx, -b.x0, b.x1 - width, -b.y0, b.y1 - height);
  let overlappingBlocks = 0;
  for (let i = 0; i < feet.length; i++) for (let j = i + 1; j < feet.length; j++) {
    const a = feet[i], b = feet[j];
    if (a.team === b.team && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) overlappingBlocks++;
  }

  const steps = { kills: 0, forms: 0, dots: 0, volleys: 0 };
  let stepCount = 0;
  let maxStepMs = 0;
  let projectilePeak = 0;
  const ticks = Math.min(timeline.frames.length - 1, Math.round(maxSeconds * 10));
  for (let tick = 1; tick <= ticks; tick++) {
    const sample = sampleTimeline(timeline, tick * 100, player, enemy);
    if (sample.done) break;
    sim.queueLosses(sample.player, sample.enemy);
    sim.setEngagements(sample.engagements);
    for (let k = 0; k < 6; k++) {
      sim.resetTiming();
      sim.step(100 / 6, 0.2, null, () => {});
      const tm = sim.timing;
      const stepTotal = tm.kills + tm.forms + tm.dots + tm.volleys;
      steps.kills += tm.kills; steps.forms += tm.forms; steps.dots += tm.dots; steps.volleys += tm.volleys;
      stepCount++;
      maxStepMs = Math.max(maxStepMs, stepTotal);
      projectilePeak = Math.max(projectilePeak, sim.fx.arrows.n);
    }
  }
  // After a full fight, the picture must end where the rules ended.
  let dotDrift: number | null = null;
  if (ticks === timeline.frames.length - 1) {
    sim.queueLosses(timeline.finalPlayer, timeline.finalEnemy);
    sim.flushKills(() => {});
    dotDrift = 0;
    sim.visuals.forEach((v, i) => {
      const uid = sim.formations[i].uid;
      const end = [...timeline.finalPlayer, ...timeline.finalEnemy].find(a => a.uid === uid)?.count ?? 0;
      const expected = end > 0 ? Math.max(1, Math.round(v.total * Math.min(1, end / v.initialCount))) : 0;
      dotDrift! += Math.abs(v.alive - expected);
    });
  }
  const mean = (v: number) => (stepCount ? v / stepCount : 0);
  const finalPlayer = total(timeline.finalPlayer);
  const finalEnemy = total(timeline.finalEnemy);

  return {
    id: s.id,
    label: s.label,
    realPlayer: total(player),
    realEnemy: total(enemy),
    visibleDots,
    resolverMs,
    ticks: timeline.frames.length - 1,
    fightSeconds: (timeline.frames.length - 1) / 10,
    winner: timeline.winner,
    reason: timeline.reason,
    playerLossPct: Math.round((1 - finalPlayer / Math.max(1, total(player))) * 100),
    enemyLossPct: Math.round((1 - finalEnemy / Math.max(1, total(enemy))) * 100),
    spawnMs,
    stepMs: {
      kills: mean(steps.kills), forms: mean(steps.forms), dots: mean(steps.dots), volleys: mean(steps.volleys),
      total: mean(steps.kills + steps.forms + steps.dots + steps.volleys),
    },
    maxStepMs,
    offscreenPx: Math.round(offscreenPx),
    overlappingBlocks,
    projectilePeak,
    dotDrift,
  };
};

/** Visible-dot scale for a scenario without running it (quick check of how hard the cap bites). */
export const visibleScale = (s: StressScenario): number => {
  const { player, enemy } = buildArmies(s);
  const { width, height } = SCREENS[s.screen];
  return makeLayoutContext(player, enemy, { width, height, dpr: 1, maxPerSide: BATTLE_QUALITY[s.quality].maxVisiblePerSide, quality: s.quality }).globalScale;
};
