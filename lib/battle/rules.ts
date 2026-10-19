import { ArmyStack, UNIT_DEFINITIONS, UnitKind } from '../../types';
import { getUnitRole } from './roles';

export const RULES = {
  /** 15 min at 1×: after that dawn ends the fight. Only the biggest grinds come near it. */
  maxTicks: 9000,
  /** Real time per tick. Fixed: the armies decide fight length, playback never stretches or squeezes it. */
  tickMs: 100,
  /** Reach as a share of the field's depth (FIELD_DEPTH_M metres). Melee must touch (the edges of the blocks meet); ranged and magic fire from distance. Speeds are in lib/battle/movement.ts, in metres per second. */
  meleeReach: 0.01,
  rangedReach: 0.5,
  magicReach: 0.42,
  /** Longbows outrange crossbows: the archers' edge is time under fire, not stronger arrows. */
  rangedReachByUnit: { skeleton_archer: 0.62, crossbowman: 0.45, heavy_arbalest: 0.5, bombard_cannon: 0.5, vampire_marksman: 0.52, vampire_hunter: 0.5 } as Record<string, number>,
  /** Regiment block shape, wide:deep. */
  formationAspect: 3,
  /** Ranks of a melee block that actually fight. */
  fightingRanks: 2,
  /**
   * Share of a full exchange of blows dealt per tick (melee counts only the men at the front, see fightingMen).
   * Sanity check: 1000 vs 1000 Town Guards ≈ 30 s; 200 Bone Dragons vs 200 peasants = one tick after contact.
   */
  tickDamageScale: 0.15,
  /**
   * Ranged and magic units fire with every rank (melee only with its front ranks), so on the melee scale a
   * volley duel is over in 1-3 s at any army size. This keeps a barrage lasting, so arrows are seen and a
   * screen of melee in front of the archers has time to matter.
   */
  rangedDamageScale: 0.045,
  /** Higher = stacks fight what is directly opposite them on the field. */
  flankFalloff: 4,
  /** Ranged/magic weight multiplier for rear-rank targets. */
  /** Below 1: shooters prefer the nearer front-rank screen over the rear rank behind it. */
  rangedRearBias: 0.5,
  /**
   * Live battles (lib/battle/live.ts), per second of battle:
   * melee = share of a regiment's fighting front (fightingMen x damage) that lands, scaled by how much of its front
   * touches the enemy; ranged and magic = share of the whole regiment's damage, i.e. a shot every few seconds per man
   * at full accuracy (accuracy falls to half at the edge of range).
   */
  meleePerSecond: 2,
  rangedPerSecond: 0.03,
  magicPerSecond: 0.05,
  /**
   * Weight of shooters' and casters' damage in the strength score (lib/armyUtils.ts calculateArmyPower), calibrated with
   * `npm run battle:matchups` so armies of equal strength fight close to even: they shoot through the whole approach and
   * from behind their screen without being hit back, so they are worth more than their rate alone says.
   */
  rangedPowerWeight: 2.5,
  /** A shooter caught in melee fights hand to hand at this share of a melee regiment's strength. */
  shooterInMelee: 0.5,
  /** Blows landing on a block's flank, or from behind it. */
  flankHitMult: 1.3,
  rearHitMult: 1.6,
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
  /**
   * Morale lost per tick = (units lost / starting units) × this. 110 means a side that fights on without a leader only
   * breaks when about nine in ten of its men are dead: armies fight nearly to the last man instead of running at 70%.
   */
  moraleLossScale: 110,
  /** Extra morale lost when a whole regiment is wiped out. */
  moraleStackDestroyed: 3,
  /** Morale loss multiplier while a LEADER stack lives. */
  leaderMoraleShield: 0.5,
  /** Undead lose morale at this share of the human rate (Boris, 2026-10-19). In practice an undead host fights to the end. */
  undeadMoraleFactor: 0.5,
  /** Extra losses on the routing side while fleeing. */
  routPursuitLoss: 0.2,
  /** Player losses when retreating mid-battle. */
  retreatRearGuardLoss: 0.1,
  /** Share of a CANNIBALIZE stack's losses recovered after a won battle. */
  cannibalizeRecovery: 0.15,
} as const;

/** How much a loss of this unit type shakes its side: undead half as much as the living. */
export const moraleWeight = (defId: string): number =>
  UNIT_DEFINITIONS[defId]?.kind === UnitKind.UNDEAD ? RULES.undeadMoraleFactor : 1;

/** Men of a melee regiment in contact: its front ranks. Same 3:1 block shape the canvas draws. */
export const fightingMen = (count: number): number =>
  Math.min(count, Math.ceil(Math.sqrt(count * RULES.formationAspect)) * RULES.fightingRanks);

/** Normalised reach of a unit type: melee must touch, shooters fire from range. Shared by the resolver and the canvas. */
export const reachOf = (defId: string): number => {
  const role = getUnitRole(defId);
  if (role === 'MELEE') return RULES.meleeReach;
  if (role === 'MAGIC') return RULES.magicReach;
  return RULES.rangedReachByUnit[defId] ?? RULES.rangedReach;
};
