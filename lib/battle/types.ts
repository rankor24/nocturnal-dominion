export type CombatRole = 'MELEE' | 'RANGED' | 'MAGIC';
export type Team = 'PLAYER' | 'ENEMY';

export interface BattleParticle {
  id: number;
  stackId: string;
  defId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  team: Team;
  color: string;
  radius: number;
  dead: boolean;
  maxHp: number;
  currentHp: number;
  role: CombatRole;
  isFlying: boolean;
  range: number;
  cooldown: number;
  maxCooldown: number;
  speedFactor: number;
  discipline: number;
  slotX: number;
  slotY: number;
}

export interface PressureCell {
  player: number;
  enemy: number;
  playerVx: number;
  playerVy: number;
  enemyVx: number;
  enemyVy: number;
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
