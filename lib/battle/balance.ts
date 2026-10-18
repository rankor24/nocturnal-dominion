import { calculateArmyPower } from '../armyUtils';
import { useGameStore } from '../../store/gameStore';
import { useTerritoryStore } from '../../store/territoryStore';
import { generateEnemyGarrison } from '../../store/battleStore';
import { battleDuration } from './playback';
import { autoDeploy } from './deploy';
import { resolveBattle } from './resolve';
import { garrisonSeed } from './rng';

/** DevTools: __ndBattle.sample('<territoryId>', 100) */
export const sampleBattle = (territoryId: string, samples = 100) => {
  const territory = useTerritoryStore.getState().territories.find(t => t.id === territoryId);
  const army = useGameStore.getState().army;
  if (!territory || army.length === 0) {
    console.warn('sampleBattle: unknown territory or empty army');
    return;
  }
  const enemy = generateEnemyGarrison(territory.defendingFaction, territory.controlTier, garrisonSeed(territory.id, territory.controlTier));
  const positions = { ...autoDeploy(army, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };
  const startUnits = army.reduce((a, s) => a + s.count, 0);
  const tally = { wins: 0, losses: 0, stalemates: 0, routs: 0, ticks: 0, seconds: 0, lossShare: 0 };

  for (let seed = 1; seed <= samples; seed++) {
    const t = resolveBattle({ player: army, enemy, positions, seed });
    if (t.winner === 'PLAYER') tally.wins++;
    else if (t.winner === 'ENEMY') tally.losses++;
    else tally.stalemates++;
    if (t.reason === 'ROUTED') tally.routs++;
    tally.ticks += t.frames.length - 1;
    tally.seconds += battleDuration(t) / 1000;
    tally.lossShare += 1 - t.finalPlayer.reduce((a, s) => a + s.count, 0) / Math.max(1, startUnits);
  }

  console.table({
    territory: territory.name,
    playerPower: calculateArmyPower(army),
    enemyPower: calculateArmyPower(enemy),
    winRate: `${Math.round((tally.wins / samples) * 100)}%`,
    lossRate: `${Math.round((tally.losses / samples) * 100)}%`,
    stalemateRate: `${Math.round((tally.stalemates / samples) * 100)}%`,
    routRate: `${Math.round((tally.routs / samples) * 100)}%`,
    avgTicks: Math.round(tally.ticks / samples),
    avgFightSeconds: Math.round(tally.seconds / samples),
    avgPlayerLoss: `${Math.round((tally.lossShare / samples) * 100)}%`,
  });
};
