import type { ArmyStack } from '../../types';
import { FIELD_DEPTH_M, FIELD_WIDTH_M } from './movement';
import { getUnitRole, isUnitFlying } from './roles';
import type { Team } from './types';

export type DeployPositions = Record<string, { x: number; y: number }>;

/**
 * Real size of a battle's field. The lines are drawn on the old 240 x 150 m field (the "reference"); on a bigger field
 * they keep their metres round the centre, so a regiment and the gap between the hosts are the same on any field and
 * the extra ground is room to move (Total War: the size of the map never changes a unit). A smaller field squeezes them.
 */
export interface FieldSize { widthM: number; depthM: number }

const refShare = (field?: FieldSize) => ({
  x: field ? Math.min(FIELD_WIDTH_M, field.widthM) / field.widthM : 1,
  y: field ? Math.min(FIELD_DEPTH_M, field.depthM) / field.depthM : 1,
});

/** A point of the reference field -> the same place (metres from the centre) on `field`, normalised to it. */
export const toField = (p: { x: number; y: number }, field?: FieldSize) => {
  const k = refShare(field);
  return { x: 0.5 + (p.x - 0.5) * k.x, y: 0.5 + (p.y - 0.5) * k.y };
};

/** The inverse of toField. */
export const fromField = (p: { x: number; y: number }, field?: FieldSize) => {
  const k = refShare(field);
  return { x: 0.5 + (p.x - 0.5) / k.x, y: 0.5 + (p.y - 0.5) / k.y };
};

/** Deployment kept where it stood (metres from the centre) when the field is resized; nothing leaves the field. */
export const rescalePositions = (positions: DeployPositions, from: FieldSize, to: FieldSize): DeployPositions => {
  const out: DeployPositions = {};
  for (const [uid, p] of Object.entries(positions)) {
    const q = toField(fromField(p, from), to);
    out[uid] = { x: Math.min(0.98, Math.max(0.02, q.x)), y: Math.min(0.98, Math.max(0.02, q.y)) };
  }
  return out;
};

// Reference field, normalised. Player zone y 0.55–0.95, enemy zone y 0.05–0.45.
export const PLAYER_FRONT_MAX_Y = 0.75; // player stacks above this line are front rank
export const ENEMY_FRONT_MIN_Y = 0.25;  // enemy stacks below this line are front rank
/** Nearest the centre line a player regiment may be placed, on `field`. */
export const playerZoneMinY = (field?: FieldSize) => toField({ x: 0.5, y: 0.55 }, field).y;

export const isFrontRank = (side: Team, pos: { x: number; y: number } | undefined, field?: FieldSize): boolean => {
  if (!pos) return true;
  const y = fromField(pos, field).y;
  return side === 'PLAYER' ? y < PLAYER_FRONT_MAX_Y : y > ENEMY_FRONT_MIN_Y;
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

/** Default positions: every regiment at the centre of its slot (on `field`: the same metres from its centre). */
export const autoDeploy = (army: ArmyStack[], side: Team, field?: FieldSize): DeployPositions => {
  const positions: DeployPositions = {};
  const plans = planRows(army, side);
  for (const s of army) positions[s.uid] = toField(plans[s.uid], field);
  return positions;
};
