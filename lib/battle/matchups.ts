import { FactionId, TerritoryTier } from '../../types';
import { autoDeploy } from './deploy';
import { battleDuration } from './playback';
import { resolveBattle } from './resolve';
import { getUnitRole } from './roles';
import { RULES } from './rules';
import { buildArmies, CompositionId, EnemySpec, makeScenario } from './stress';

/**
 * Benchmark (no test, no UI): the same matchups resolved over many seeds, to see what a rules change does to
 * who wins, how often a side breaks and runs instead of fighting on, how dead the loser is when it ends, and how
 * long the two hosts take to meet. Run with `npm run battle:matchups`.
 */

interface Matchup { composition: CompositionId; size: number; enemy: EnemySpec }

export const MATCHUPS: Matchup[] = [
  { composition: 'archers+screen', size: 20000, enemy: { kind: 'garrison', faction: FactionId.CHURCH_INQUISITION, tier: TerritoryTier.STRONGHOLD } },
  { composition: 'mixed', size: 10000, enemy: { kind: 'mirror' } },
  { composition: 'zombies', size: 50000, enemy: { kind: 'mirror' } },
  { composition: 'flyers', size: 6000, enemy: { kind: 'mirror' } },
  { composition: 'archers+screen', size: 100000, enemy: { kind: 'garrison', faction: FactionId.MERCHANT_GUILD, tier: TerritoryTier.STRONGHOLD } },
  { composition: 'mixed', size: 100000, enemy: { kind: 'garrison', faction: FactionId.PEASANT_VILLAGES, tier: TerritoryTier.DOMINION } },
  { composition: 'artillery', size: 20000, enemy: { kind: 'mirror' } },
];

export interface MatchupRow {
  id: string;
  samples: number;
  playerWins: number;
  routs: number;
  stalemates: number;
  /** Seconds before the first blow lands (usually arrows), and before the first sword blow (the lines touch; -1 = never). */
  firstBlowS: number;
  firstMeleeS: number;
  fightS: number;
  /** Share of the losing side dead when the fight ends (a rout leaves survivors who fled). */
  loserDeadPct: number;
  winnerDeadPct: number;
}

export const runMatchups = (samples = 40): MatchupRow[] =>
  MATCHUPS.map(m => {
    const scenario = makeScenario(m.composition, m.size, m.enemy, 'hd', 'ULTRA');
    const { player, enemy } = buildArmies(scenario);
    const positions = { ...autoDeploy(player, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };
    const startP = player.reduce((a, s) => a + s.count, 0);
    const startE = enemy.reduce((a, s) => a + s.count, 0);
    const row = { wins: 0, routs: 0, stale: 0, first: 0, melee: 0, meleeSeen: 0, fight: 0, loser: 0, winner: 0 };
    const roleOf = new Map([...player, ...enemy].map(s => [s.uid, getUnitRole(s.defId)] as const));
    for (let seed = 1; seed <= samples; seed++) {
      const t = resolveBattle({ player, enemy, positions, seed });
      if (t.winner === 'PLAYER') row.wins++;
      if (t.winner === 'NONE') row.stale++;
      if (t.reason === 'ROUTED') row.routs++;
      const firstBlow = t.frames.findIndex(f => f.engagements.some(e => e.damage > 0));
      row.first += (firstBlow < 0 ? t.frames.length : firstBlow) * RULES.tickMs / 1000;
      const firstMelee = t.frames.findIndex(f => f.engagements.some(e => e.damage > 0 && roleOf.get(e.attackerUid) === 'MELEE'));
      if (firstMelee >= 0) { row.melee += (firstMelee * RULES.tickMs) / 1000; row.meleeSeen++; }
      row.fight += battleDuration(t) / 1000;
      const deadP = 1 - t.finalPlayer.reduce((a, s) => a + s.count, 0) / startP;
      const deadE = 1 - t.finalEnemy.reduce((a, s) => a + s.count, 0) / startE;
      const [loser, winner] = t.winner === 'PLAYER' ? [deadE, deadP] : [deadP, deadE];
      row.loser += loser;
      row.winner += winner;
    }
    const n = samples;
    return {
      id: scenario.id,
      samples: n,
      playerWins: Math.round((100 * row.wins) / n),
      routs: Math.round((100 * row.routs) / n),
      stalemates: Math.round((100 * row.stale) / n),
      firstBlowS: Math.round((row.first / n) * 10) / 10,
      firstMeleeS: row.meleeSeen ? Math.round((row.melee / row.meleeSeen) * 10) / 10 : -1,
      fightS: Math.round((row.fight / n) * 10) / 10,
      loserDeadPct: Math.round((100 * row.loser) / n),
      winnerDeadPct: Math.round((100 * row.winner) / n),
    };
  });
