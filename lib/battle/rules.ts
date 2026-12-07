import { UNIT_DEFINITIONS, UnitKind } from '../../types';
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
   * touches the enemy; ranged and magic = telling hits per man per second from the whole regiment (a volley every
   * ten seconds or so, of which about one arrow in eight finds a man), halving at the edge of range. Set so a line of
   * fodder charging an equal-strength archer block loses about a quarter of its men on the way in, then wins the melee:
   * archers need a screen (Total War), they do not win alone.
   */
  meleePerSecond: 1.5,
  rangedPerSecond: 0.012,
  magicPerSecond: 0.04,
  /**
   * Weight of shooters' and casters' damage in the strength score (lib/armyUtils.ts calculateArmyPower), calibrated with
   * `npm run battle:matchups` so armies of equal strength fight close to even: they shoot through the whole approach and
   * from behind their screen without being hit back, so they are worth more than their rate alone says.
   */
  rangedPowerWeight: 4,
  magicPowerWeight: 2,
  /** A shooter caught in melee fights hand to hand at this share of a melee regiment's strength. */
  shooterInMelee: 0.5,
  /**
   * Real shooting (`?fire=real`, lib/battle/motion.ts). A regiment shoots with the share of its lines of fire that
   * get through (lib/battle/ballistics.ts). All three numbers are first GUESSES (agent, 2026-12-07), not Boris's:
   *  - a shot raised over a roof is shot blind and comes down steep, so it counts this much of a flat shot;
   *  - a regiment that can shoot along fewer than `fireHideShare` of its lines walks on to find its target, and stops
   *    again once `fireSeeShare` of them are open (two numbers, so it does not dither at a corner).
   */
  lobAccuracy: 0.5,
  fireHideShare: 0.2,
  fireSeeShare: 0.35,
  /** Ground melee runs the last stretch to the enemy (metres) at this multiple of its marching pace. */
  chargeDistanceM: 40,
  chargeSpeedMult: 2,
  /** Blows landing on a block's flank, or from behind it. */
  flankHitMult: 1.3,
  rearHitMult: 1.6,
  damageJitter: 0.2,
  defenseDivisor: 20,
  lifestealRatio: 0.2,
  /** Share of current max stack HP restored per tick: half a percent a second, so a regiment knits itself back together over about three minutes. No resurrection. */
  regenPerTick: 0.0005,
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
   * Morale lost per tick = (units lost / starting units) × this. 150 means a living host without a leader breaks when
   * about two in three of its men are dead (Total War: survivors run, the winner does not have to kill them all); the
   * undead, at half the rate (undeadMoraleFactor), never break and fight to the last.
   */
  moraleLossScale: 150,
  /** Extra morale lost when a whole regiment is wiped out. */
  moraleStackDestroyed: 3,
  /** Morale loss multiplier while a LEADER stack lives. */
  leaderMoraleShield: 0.5,
  /** Undead lose morale at this share of the human rate (Boris, 2026-10-19). In practice an undead host fights to the end. */
  undeadMoraleFactor: 0.5,
  /** Extra losses on the routing side while fleeing. */
  routPursuitLoss: 0.2,
  /**
   * Real size (lib/battle/live.ts realMoraleAndPush), my first values, not measured: morale a piece loses per second
   * while hit in its flank or rear; per second for each friendly piece that broke within panicReachM metres in the last
   * panicTicks ticks; and how fast (m/s) the weaker of two pieces locked in melee gives ground.
   */
  /** Real size has no clock: a fight ends in a stalemate only after 10 minutes with no blow landing at all, or as a last
   *  guard against a battle that can never end, after 6 hours of battle time. */
  idleTicksToStalemate: 6000,
  realMaxTicks: 216000,
  flankedMoralePerSecond: 2,
  panicReachM: 80,
  panicTicks: 200,
  panicPerSecond: 1.5,
  pushMps: 0.4,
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
