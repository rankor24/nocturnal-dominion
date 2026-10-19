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

/** Where a regiment stands by default, and how much of the row's width its block may use. */
export interface RowPlan {
  row: 'FRONT' | 'REAR';
  /** Normalised centre of the block. */
  x: number;
  y: number;
  /** Share of the row's width, 0..1. Rows sum to 1. Bigger armies get more, but never less than MIN_ROW_SHARE. */
  share: number;
}

/** Normalised width of the field a row spreads over (5% margin each side). */
export const ROW_SPAN = 0.9;
const MIN_ROW_SHARE = 0.08;

const isFrontline = (s: ArmyStack) => getUnitRole(s.defId) === 'MELEE' || isUnitFlying(s.defId);

/**
 * Melee and flyers in front, ranged and casters behind. Each row is cut into slots in proportion to
 * army size, so a 100,000-man regiment and a 500-man one next to it both fit on the field.
 * The canvas uses `share` to size each block and the deployment uses `x` to place it.
 */
export const planRows = (army: ArmyStack[], side: Team): Record<string, RowPlan> => {
  const plans: Record<string, RowPlan> = {};
  const place = (stacks: ArmyStack[], row: RowPlan['row'], y: number) => {
    const total = stacks.reduce((a, s) => a + Math.max(1, s.count), 0);
    const raw = stacks.map(s => Math.max(MIN_ROW_SHARE, Math.max(1, s.count) / total));
    const sum = raw.reduce((a, v) => a + v, 0);
    let cursor = 0;
    stacks.forEach((s, i) => {
      const share = raw[i] / sum;
      plans[s.uid] = { row, share, y, x: (1 - ROW_SPAN) / 2 + ROW_SPAN * (cursor + share / 2) };
      cursor += share;
    });
  };
  const front = army.filter(isFrontline);
  const rear = army.filter(s => !isFrontline(s));
  // Front rows about 54 m apart on the 150 m field: the hosts march toward each other under arrow fire before they meet.
  place(front, 'FRONT', side === 'PLAYER' ? 0.68 : 0.32);
  place(rear, 'REAR', side === 'PLAYER' ? 0.87 : 0.13);
  return plans;
};

/** Default positions: every regiment at the centre of its slot. */
export const autoDeploy = (army: ArmyStack[], side: Team): DeployPositions => {
  const positions: DeployPositions = {};
  const plans = planRows(army, side);
  for (const s of army) positions[s.uid] = { x: plans[s.uid].x, y: plans[s.uid].y };
  return positions;
};
