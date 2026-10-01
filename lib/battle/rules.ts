import { ArmyStack, UNIT_DEFINITIONS, UnitKind } from '../../types';

export const RULES = {
  /** 5 min at 1×. Only 100k-scale grinds come near it. */
  maxTicks: 3000,
  /** Real time per tick. Fixed: the armies decide fight length, playback never stretches or squeezes it. */
  tickMs: 100,
  /** Normalised field distance closed per tick per point of unit speed (≈ canvas march speed on a 600 px tall field). */
  closingPerSpeed: 0.0012,
  /** Flyers close the distance this much faster. */
  flyingSpeedMult: 1.5,
  /** Normalised reach. Melee must touch; ranged and magic fire from distance. */
  meleeReach: 0.03,
  rangedReach: 0.5,
  magicReach: 0.42,
  /** Regiment block shape, wide:deep. */
  formationAspect: 3,
  /** Ranks of a melee block that actually fight. */
  fightingRanks: 2,
  /**
   * Share of a full exchange of blows dealt per tick (melee counts only the men at the front, see fightingMen).
   * Sanity check: 1000 vs 1000 Town Guards ≈ 30 s; 200 Bone Dragons vs 200 peasants = one tick after contact.
   */
  tickDamageScale: 0.15,
  /** Higher = stacks fight what is directly opposite them on the field. */
  flankFalloff: 4,
  /** Ranged/magic weight multiplier for rear-rank targets. */
  rangedRearBias: 1.5,
  damageJitter: 0.2,
  defenseDivisor: 20,
  lifestealRatio: 0.2,
  /** Share of current max stack HP restored per tick. No resurrection. */
  regenPerTick: 0.0075,
  evasion: 0.33,
  evasionByUnit: { banshee: 0.45, vampire_hunter: 0.25 } as Record<string, number>,
  /** Ground melee hitting a flyer deals this share of damage. */
  flyingVsMelee: 0.8,
  lastStandThreshold: 0.25,
  lastStandDefenseMult: 3,
  swarmBonusPer: 5000,
  swarmBonusStep: 0.1,
  swarmBonusCap: 0.5,
  /** Morale lost per tick = (units lost / starting units) × this. */
  moraleLossScale: 150,
  moraleStackDestroyed: 10,
  /** Morale loss multiplier while a LEADER stack lives. */
  leaderMoraleShield: 0.5,
  /** A side at 0 morale holds if at least this share of its living units is fearless. */
  fearlessShareToHold: 0.5,
  /** Extra losses on the routing side while fleeing. */
  routPursuitLoss: 0.2,
  /** Player losses when retreating mid-battle. */
  retreatRearGuardLoss: 0.1,
  /** Share of a CANNIBALIZE stack's losses recovered after a won battle. */
  cannibalizeRecovery: 0.15,
} as const;

/** Undead don't feel fear. Humans and mercenaries do. */
export const isFearless = (stack: ArmyStack): boolean =>
  UNIT_DEFINITIONS[stack.defId]?.kind === UnitKind.UNDEAD;

/** Men of a melee regiment in contact: its front ranks. Same 3:1 block shape the canvas draws. */
export const fightingMen = (count: number): number =>
  Math.min(count, Math.ceil(Math.sqrt(count * RULES.formationAspect)) * RULES.fightingRanks);
