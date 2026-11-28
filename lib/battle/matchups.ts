import { ArmyStack, FactionId, TerritoryTier, UNIT_DEFINITIONS } from '../../types';
import { calculateArmyPower } from '../armyUtils';
import { autoDeploy } from './deploy';
import { LiveBattle } from './live';
import { battleDuration } from './playback';
import { resolveBattle } from './resolve';
import { getUnitRole } from './roles';
import { RULES } from './rules';
import { buildArmies, CompositionId, EnemySpec, makeScenario } from './stress';
import { autoHostDeploy, suggestHostField, toEngine } from './host';
import { fieldGeometry } from './movement';

/**
 * Benchmark (no test, no UI): the same matchups fought over many seeds, to see what a rules change does to who
 * wins, how often a side breaks and runs, how dead the loser is at the end, when the lines first touch and how long
 * it all takes. `npm run battle:matchups` (live engine) or `-- --calculator` (the old pre-computed resolver).
 */

interface Matchup { label: string; build: () => { player: ArmyStack[]; enemy: ArmyStack[] } }

const stack = (defId: string, count: number, uid: string): ArmyStack => ({
  uid, defId, count: Math.max(1, Math.round(count)), totalHp: Math.max(1, Math.round(count)) * UNIT_DEFINITIONS[defId].baseStats.hp, upgrades: [], equippedItems: [],
});
const scenario = (composition: CompositionId, size: number, enemy: EnemySpec) => () => buildArmies(makeScenario(composition, size, enemy, 'hd', 'ULTRA'));
const humanArmy = (n: number) => [stack('town_guard', n * 0.5, 'e-guard'), stack('crossbowman', n * 0.4, 'e-xbow'), stack('crusader', n * 0.1, 'e-crus')];

/** The human army whose power (the game's strength score) equals the player's: a fair fight should be close to 50/50. */
const powerMatched = (composition: CompositionId, size: number) => () => {
  const { player } = buildArmies(makeScenario(composition, size, { kind: 'mirror' }, 'hd', 'ULTRA'));
  const target = calculateArmyPower(player);
  let lo = 10, hi = size * 20;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (calculateArmyPower(humanArmy(mid)) < target) lo = mid; else hi = mid;
  }
  return { player, enemy: humanArmy(lo) };
};

export const MATCHUPS: Matchup[] = [
  { label: '1k Town Guard vs 1k Town Guard', build: () => ({ player: [stack('town_guard', 1000, 'p-tg')], enemy: [stack('town_guard', 1000, 'e-tg')] }) },
  { label: 'archers+screen 20k vs Church t3', build: scenario('archers+screen', 20000, { kind: 'garrison', faction: FactionId.CHURCH_INQUISITION, tier: TerritoryTier.STRONGHOLD }) },
  { label: 'mixed 10k vs human 10k', build: scenario('mixed', 10000, { kind: 'mirror' }) },
  { label: 'zombies 50k vs human 50k', build: scenario('zombies', 50000, { kind: 'mirror' }) },
  { label: 'flyers 6k vs human 6k', build: scenario('flyers', 6000, { kind: 'mirror' }) },
  { label: 'archers+screen 100k vs Merchant t3', build: scenario('archers+screen', 100000, { kind: 'garrison', faction: FactionId.MERCHANT_GUILD, tier: TerritoryTier.STRONGHOLD }) },
  { label: 'mixed 100k vs Peasant t4', build: scenario('mixed', 100000, { kind: 'garrison', faction: FactionId.PEASANT_VILLAGES, tier: TerritoryTier.DOMINION }) },
  { label: 'EQUAL POWER mixed 20k', build: powerMatched('mixed', 20000) },
  { label: 'EQUAL POWER archers+screen 20k', build: powerMatched('archers+screen', 20000) },
  { label: 'EQUAL POWER zombies 20k', build: powerMatched('zombies', 20000) },
  { label: 'EQUAL POWER archers+champions 20k', build: powerMatched('archers+champions', 20000) },
];

export interface MatchupRow {
  matchup: string;
  armies: string;
  samples: number;
  playerWins: number;
  routs: number;
  stalemates: number;
  /** Seconds before the first blow lands (usually arrows), and before the first sword blow (-1 = never). */
  firstBlowS: number;
  firstMeleeS: number;
  fightS: number;
  /** Share of each side's starting army dead before the lines first touch (arrows on the march). */
  deadBeforeContactPct: number;
  /** Share of the losing side dead when the fight ends (a rout leaves survivors who fled). */
  loserDeadPct: number;
  winnerDeadPct: number;
}

interface Run { winner: string; reason: string; firstBlow: number; firstMelee: number; seconds: number; deadAtContact: number; finalP: number; finalE: number }

/** The live engine at real size (lib/battle/host.ts): the field the game would suggest, both hosts in the game's own rows. */
export const realBattle = (player: ArmyStack[], enemy: ArmyStack[], seed: number, quality: 'LOW' | 'MEDIUM' = 'LOW') => {
  const size = suggestHostField(player, enemy);
  const places = { ...autoHostDeploy(player, 'PLAYER', size), ...autoHostDeploy(enemy, 'ENEMY', size) };
  const { positions, shapes } = toEngine(places, size);
  return new LiveBattle({ player, enemy, positions, shapes, seed, quality, playerColor: '#ef4444', enemyColor: '#fbbf24', field: fieldGeometry(size.widthM, size.depthM) });
};

let realMode = false;

const live = (player: ArmyStack[], enemy: ArmyStack[], seed: number): Run => {
  const positions = { ...autoDeploy(player, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };
  const b = realMode
    ? realBattle(player, enemy, seed)
    : new LiveBattle({ player, enemy, positions, seed, quality: 'MEDIUM', playerColor: '#ef4444', enemyColor: '#fbbf24' });
  const role = new Map([...player, ...enemy].map(s => [s.uid, getUnitRole(s.defId)] as const));
  const start = player.reduce((a, s) => a + s.count, 0) + enemy.reduce((a, s) => a + s.count, 0);
  let firstBlow = -1, firstMelee = -1, deadAtContact = 0;
  while (!b.ended) {
    const f = b.step(true)!;
    if (!f) break;
    if (firstBlow < 0 && f.engagements.some(e => e.damage > 0)) firstBlow = f.tick;
    if (firstMelee < 0 && f.engagements.some(e => e.damage > 0 && role.get(e.attackerUid) === 'MELEE')) {
      firstMelee = f.tick;
      deadAtContact = 1 - (f.player.reduce((a, s) => a + s.count, 0) + f.enemy.reduce((a, s) => a + s.count, 0)) / start;
    }
  }
  const o = b.outcome();
  return { winner: o.winner, reason: o.reason, firstBlow, firstMelee, seconds: b.elapsedMs / 1000, deadAtContact, finalP: o.finalPlayer.reduce((a, s) => a + s.count, 0), finalE: o.finalEnemy.reduce((a, s) => a + s.count, 0) };
};

const calculator = (player: ArmyStack[], enemy: ArmyStack[], seed: number): Run => {
  const positions = { ...autoDeploy(player, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };
  const t = resolveBattle({ player, enemy, positions, seed });
  const role = new Map([...player, ...enemy].map(s => [s.uid, getUnitRole(s.defId)] as const));
  const firstBlow = t.frames.findIndex(f => f.engagements.some(e => e.damage > 0));
  const firstMelee = t.frames.findIndex(f => f.engagements.some(e => e.damage > 0 && role.get(e.attackerUid) === 'MELEE'));
  const start = player.reduce((a, s) => a + s.count, 0) + enemy.reduce((a, s) => a + s.count, 0);
  const at = firstMelee >= 0 ? t.frames[firstMelee] : null;
  const deadAtContact = at ? 1 - (at.player.reduce((a, s) => a + s.count, 0) + at.enemy.reduce((a, s) => a + s.count, 0)) / start : 0;
  return { winner: t.winner, reason: t.reason, firstBlow, firstMelee, seconds: battleDuration(t) / 1000, deadAtContact, finalP: t.finalPlayer.reduce((a, s) => a + s.count, 0), finalE: t.finalEnemy.reduce((a, s) => a + s.count, 0) };
};

export const runMatchups = (samples = 20, engine: 'live' | 'calculator' = 'live', real = false): MatchupRow[] => {
  realMode = real;
  return MATCHUPS.map(m => {
    const { player, enemy } = m.build();
    const startP = player.reduce((a, s) => a + s.count, 0);
    const startE = enemy.reduce((a, s) => a + s.count, 0);
    const acc = { wins: 0, routs: 0, stale: 0, first: 0, melee: 0, meleeSeen: 0, fight: 0, before: 0, loser: 0, winner: 0 };
    for (let seed = 1; seed <= samples; seed++) {
      const r = (engine === 'live' ? live : calculator)(player, enemy, seed);
      if (r.winner === 'PLAYER') acc.wins++;
      if (r.winner === 'NONE') acc.stale++;
      if (r.reason === 'ROUTED') acc.routs++;
      acc.first += Math.max(0, r.firstBlow) * RULES.tickMs / 1000;
      if (r.firstMelee >= 0) { acc.melee += (r.firstMelee * RULES.tickMs) / 1000; acc.meleeSeen++; acc.before += r.deadAtContact; }
      acc.fight += r.seconds;
      const deadP = 1 - r.finalP / startP;
      const deadE = 1 - r.finalE / startE;
      const [loser, winner] = r.winner === 'PLAYER' ? [deadE, deadP] : [deadP, deadE];
      acc.loser += loser;
      acc.winner += winner;
    }
    const n = samples;
    const pct = (v: number) => Math.round(100 * v);
    return {
      matchup: m.label,
      armies: `${startP.toLocaleString()} v ${startE.toLocaleString()}`,
      samples: n,
      playerWins: pct(acc.wins / n),
      routs: pct(acc.routs / n),
      stalemates: pct(acc.stale / n),
      firstBlowS: Math.round((acc.first / n) * 10) / 10,
      firstMeleeS: acc.meleeSeen ? Math.round((acc.melee / acc.meleeSeen) * 10) / 10 : -1,
      fightS: Math.round(acc.fight / n),
      deadBeforeContactPct: acc.meleeSeen ? pct(acc.before / acc.meleeSeen) : -1,
      loserDeadPct: pct(acc.loser / n),
      winnerDeadPct: pct(acc.winner / n),
    };
  });
};
