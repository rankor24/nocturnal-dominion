import type { ArmyStack } from '../../types';
import { suggestFieldSize } from './battlefield';
import { autoDeploy } from './deploy';
import { LiveBattle } from './live';
import { fieldGeometry } from './movement';

/**
 * A scouting report: the battle fought out in advance with the real engine (the one auto-resolve and the watched battle
 * use), on the field the game would suggest, regiments in their default places, three times with different dice. The "Str"
 * number cannot say this: it adds every man's blows and hit points, but a host of cheap men loses to a smaller host of
 * armoured elites that regenerate, and a knife-edge fight goes either way with the dice.
 */
export interface Forecast {
  /** Test fights the player won, out of `runs`. */
  wins: number;
  runs: number;
  /** Average share of the player's men lost over all the test fights, 0-1. */
  playerLost: number;
  /** Average share of the enemy's men lost, 0-1. */
  enemyLost: number;
  /** Average length of a fight in seconds at 1x. */
  seconds: number;
}

const men = (army: ArmyStack[]) => army.reduce((a, s) => a + Math.max(0, s.count), 0);

export const forecastBattle = (player: ArmyStack[], enemy: ArmyStack[], seeds: number[] = [1, 2, 3]): Forecast => {
  const size = suggestFieldSize(Math.max(men(player), men(enemy)));
  const field = fieldGeometry(size.widthM, size.depthM);
  const positions = { ...autoDeploy(player, 'PLAYER', size), ...autoDeploy(enemy, 'ENEMY', size) };
  let wins = 0, playerLost = 0, enemyLost = 0, seconds = 0;
  for (const seed of seeds) {
    const battle = new LiveBattle({ player, enemy, positions, seed, quality: 'LOW', playerColor: '#ef4444', enemyColor: '#a3a3a3', field });
    while (!battle.ended) battle.step(false);
    const result = battle.outcome();
    if (result.winner === 'PLAYER') wins++;
    playerLost += 1 - men(result.finalPlayer) / Math.max(1, men(player));
    enemyLost += 1 - men(result.finalEnemy) / Math.max(1, men(enemy));
    seconds += battle.tick / 10;
  }
  const n = seeds.length;
  return { wins, runs: n, playerLost: playerLost / n, enemyLost: enemyLost / n, seconds: seconds / n };
};
