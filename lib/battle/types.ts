import type { ArmyStack } from '../../types';

export type CombatRole = 'MELEE' | 'RANGED' | 'MAGIC';
export type Team = 'PLAYER' | 'ENEMY';

export interface BattleParticle {
  id: number;
  stackId: string;
  /** Index into formations / per-stack arrays. */
  stackIndex: number;
  /** Place in the regiment block: file = slot % files, rank = floor(slot / files). Rank 0 is the front line. */
  slot: number;
  defId: string;
  x: number;
  y: number;
  /** Only used while routing, when ranks dissolve. */
  vx: number;
  vy: number;
  team: Team;
  color: string;
  radius: number;
  dead: boolean;
  role: CombatRole;
  isFlying: boolean;
}

export interface GoreParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

export interface Projectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  size: number;
  explodeOnImpact: boolean;
  history: { x: number; y: number }[];
}

export interface Beam {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  life: number;
  width: number;
}

export interface Explosion {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  type: 'RING' | 'CLOUD' | 'FLASH';
}

export interface BreathParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

export interface CombatLogEntry {
  /** Resolver tick the event happened on. Internal only, never shown to the player. */
  tick: number;
  message: string;
  type: 'damage' | 'death' | 'heal' | 'info';
}

export type BattleEndReason = 'ANNIHILATED' | 'ROUTED' | 'STALEMATE';

export interface StackFrame {
  uid: string;
  count: number;
  totalHp: number;
}

export interface Engagement {
  attackerUid: string;
  targetUid: string;
  damage: number;
  kills: number;
}

export interface TimelineFrame {
  tick: number;
  player: StackFrame[];
  enemy: StackFrame[];
  engagements: Engagement[];
  morale: Record<Team, number>;
  log: CombatLogEntry[];
}

export interface BattleTimeline {
  seed: number;
  /** frames[0] is the starting state, before anyone acts. */
  frames: TimelineFrame[];
  winner: Team | 'NONE';
  reason: BattleEndReason;
  finalPlayer: ArmyStack[];
  finalEnemy: ArmyStack[];
}
