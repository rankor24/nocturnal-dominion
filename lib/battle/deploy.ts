import type { ArmyStack } from '../../types';
import { getUnitRole, isUnitFlying } from './roles';
import type { Team } from './types';

export type DeployPositions = Record<string, { x: number; y: number }>;

// Normalised battlefield. Player zone y 0.55–0.95, enemy zone y 0.05–0.45.
export const PLAYER_FRONT_MAX_Y = 0.75; // player stacks above this line are front rank
export const ENEMY_FRONT_MIN_Y = 0.25;  // enemy stacks below this line are front rank

export const isFrontRank = (side: Team, pos: { x: number; y: number } | undefined): boolean => {
  if (!pos) return true;
  return side === 'PLAYER' ? pos.y < PLAYER_FRONT_MAX_Y : pos.y > ENEMY_FRONT_MIN_Y;
};

/** Melee and flyers in front, ranged and casters behind, spread evenly left→right. */
export const autoDeploy = (army: ArmyStack[], side: Team): DeployPositions => {
  const front = army.filter(s => getUnitRole(s.defId) === 'MELEE' || isUnitFlying(s.defId));
  const rear = army.filter(s => !front.includes(s));
  const positions: DeployPositions = {};
  const place = (stacks: ArmyStack[], y: number) => {
    stacks.forEach((s, i) => {
      positions[s.uid] = { x: 0.05 + ((i + 1) / (stacks.length + 1)) * 0.9, y };
    });
  };
  place(front, side === 'PLAYER' ? 0.62 : 0.35);
  place(rear, side === 'PLAYER' ? 0.85 : 0.15);
  return positions;
};
