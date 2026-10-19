import { ArmyStack, UNIT_DEFINITIONS, UnitSpecial } from '../../types';
import { calculateStackStats, itemBonus } from '../armyUtils';
import { DeployPositions, isFrontRank } from './deploy';
import { createRng, Rng } from './rng';
import { FIELD_DEPTH_M, FIELD_WIDTH_M, unitMps } from './movement';
import { computeLayouts, makeLayoutContext } from './spawn';
import { getUnitRole, isUnitFlying } from './roles';
import { moraleWeight, reachOf, RULES } from './rules';
import type { BattleEndReason, BattleTimeline, CombatLogEntry, Engagement, StackFrame, Team, TimelineFrame } from './types';

export interface ResolveInput {
  player: ArmyStack[];
  enemy: ArmyStack[];
  positions: DeployPositions;
  seed: number;
  maxTicks?: number;
}

const SIDES: Team[] = ['PLAYER', 'ENEMY'];
const foe = (side: Team): Team => (side === 'PLAYER' ? 'ENEMY' : 'PLAYER');

export const unitHp = (s: ArmyStack): number => UNIT_DEFINITIONS[s.defId]?.baseStats.hp ?? 1;
const unitName = (s: ArmyStack): string => UNIT_DEFINITIONS[s.defId]?.name ?? s.defId;
const living = (army: ArmyStack[]): ArmyStack[] => army.filter(s => s.count > 0);
const totalCount = (army: ArmyStack[]): number => army.reduce((a, s) => a + Math.max(0, s.count), 0);
const snapshot = (army: ArmyStack[]): StackFrame[] => army.map(s => ({ uid: s.uid, count: s.count, totalHp: s.totalHp }));
const cloneArmy = (army: ArmyStack[]): ArmyStack[] =>
  army.map(s => ({ ...s, upgrades: [...(s.upgrades ?? [])], equippedItems: [...(s.equippedItems ?? [])] }));
const isGroundMelee = (s: ArmyStack): boolean => getUnitRole(s.defId) === 'MELEE' && !isUnitFlying(s.defId);

/** How strongly `attacker` is drawn to `target`: nearby on the x axis = likely opponent. */
export const engagementWeight = (attacker: ArmyStack, side: Team, target: ArmyStack, positions: DeployPositions): number => {
  const a = positions[attacker.uid];
  const t = positions[target.uid];
  const dx = a && t ? Math.abs(a.x - t.x) : 0.5;
  let weight = 1 / (1 + dx * RULES.flankFalloff);
  if (getUnitRole(attacker.defId) !== 'MELEE' && !isFrontRank(foe(side), t)) weight *= RULES.rangedRearBias;
  return weight;
};

/** Ground melee can only reach the enemy front rank while any front-rank stack lives. */
export const targetCandidates = (attacker: ArmyStack, side: Team, enemies: ArmyStack[], positions: DeployPositions) => {
  let candidates = living(enemies);
  if (isGroundMelee(attacker)) {
    const screen = candidates.filter(s => isFrontRank(foe(side), positions[s.uid]));
    if (screen.length > 0) candidates = screen;
  }
  const weights = candidates.map(t => engagementWeight(attacker, side, t, positions));
  return { candidates, weights };
};

export const pickTarget = (attacker: ArmyStack, side: Team, enemies: ArmyStack[], positions: DeployPositions, rng: Rng): ArmyStack | null => {
  const { candidates, weights } = targetCandidates(attacker, side, enemies, positions);
  if (candidates.length === 0) return null;
  const sum = weights.reduce((a, w) => a + w, 0);
  let roll = rng() * sum;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
};

/** Deterministic "most likely opponent" — used by the deployment matchup lines. */
export const likelyTarget = (attacker: ArmyStack, side: Team, enemies: ArmyStack[], positions: DeployPositions): ArmyStack | null => {
  const { candidates, weights } = targetCandidates(attacker, side, enemies, positions);
  let best: ArmyStack | null = null;
  let bestWeight = -1;
  candidates.forEach((c, i) => {
    if (weights[i] > bestWeight) { bestWeight = weights[i]; best = c; }
  });
  return best;
};

/** Footprint of a regiment on the ground, in metres: the same block the picture draws (lib/battle/spawn.ts at a fixed field and quality, so the result never depends on the device). */
type Footprints = Record<string, { w: number; d: number }>;
const footprints = (player: ArmyStack[], enemy: ArmyStack[]): Footprints => {
  const px = { width: 960, height: 600 };
  const ctx = makeLayoutContext(player, enemy, { ...px, dpr: 1, maxPerSide: 50000, quality: 'ULTRA' });
  const out: Footprints = {};
  for (const [army, side] of [[player, 'PLAYER'], [enemy, 'ENEMY']] as const) {
    const layouts = computeLayouts(army, side, ctx);
    for (const s of army) out[s.uid] = { w: (layouts[s.uid].width * FIELD_WIDTH_M) / px.width, d: (layouts[s.uid].depth * FIELD_DEPTH_M) / px.height };
  }
  return out;
};

/**
 * Metres of open ground still between the blocks of two stacks after `tick` ticks of both sides advancing:
 * the distance between the edges of the two rectangles, so contact is when the blocks touch, as on the map.
 * Starts from their deployment positions, so rear ranks and slow units arrive later.
 */
const gapAt = (a: ArmyStack, t: ArmyStack, positions: DeployPositions, sizes: Footprints, tick: number): number => {
  const pa = positions[a.uid];
  const pt = positions[t.uid];
  let start = 0.3 * FIELD_DEPTH_M;
  if (pa && pt) {
    const sa = sizes[a.uid];
    const st = sizes[t.uid];
    const dx = Math.max(0, Math.abs(pa.x - pt.x) * FIELD_WIDTH_M - (sa.w + st.w) / 2);
    const dy = Math.max(0, Math.abs(pa.y - pt.y) * FIELD_DEPTH_M - (sa.d + st.d) / 2);
    start = Math.hypot(dx, dy);
  }
  return Math.max(0, start - (unitMps(a.defId) + unitMps(t.defId)) * (RULES.tickMs / 1000) * tick);
};

export const damageMultiplierAgainst = (attacker: ArmyStack, target: ArmyStack): number => {
  const targetDef = UNIT_DEFINITIONS[target.defId];
  let mult = 1;
  if (targetDef.special === UnitSpecial.EVASION) mult *= 1 - (RULES.evasionByUnit[target.defId] ?? RULES.evasion);
  if (isUnitFlying(target.defId) && isGroundMelee(attacker)) mult *= RULES.flyingVsMelee;
  const itemHp = itemBonus(target).hp;
  if (itemHp > 0) mult *= targetDef.baseStats.hp / (targetDef.baseStats.hp + itemHp);
  return mult;
};

export const effectiveDefense = (target: ArmyStack, baseDefense: number, initialHp: number): number => {
  const isLastStand = UNIT_DEFINITIONS[target.defId].special === UnitSpecial.LAST_STAND;
  if (isLastStand && initialHp > 0 && target.totalHp / initialHp < RULES.lastStandThreshold) {
    return baseDefense * RULES.lastStandDefenseMult;
  }
  return baseDefense;
};

/**
 * The rout rule. Called only when a side's morale has hit 0: a living LEADER holds the line, otherwise the side breaks.
 * Undead lose morale at half the rate (see moraleWeight), so an undead host practically never gets here.
 */
export const shouldRout = (army: ArmyStack[]): boolean => {
  const alive = living(army);
  if (totalCount(alive) === 0) return false;
  return !alive.some(s => UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER);
};

/** Morale a side loses in one tick, from its losses weighted by kind (undead half). */
export const moraleLoss = (lostWeighted: number, destroyedWeighted: number, initialUnits: number, leaderAlive: boolean): number => {
  const loss = (lostWeighted / Math.max(1, initialUnits)) * RULES.moraleLossScale + destroyedWeighted * RULES.moraleStackDestroyed;
  return leaderAlive ? loss * RULES.leaderMoraleShield : loss;
};

export const resolveBattle = (input: ResolveInput): BattleTimeline => {
  const rng = createRng(input.seed);
  const maxTicks = input.maxTicks ?? RULES.maxTicks;
  const sizes = footprints(input.player, input.enemy);
  const armies: Record<Team, ArmyStack[]> = { PLAYER: cloneArmy(input.player), ENEMY: cloneArmy(input.enemy) };
  const initialHp = new Map<string, number>();
  [...armies.PLAYER, ...armies.ENEMY].forEach(s => initialHp.set(s.uid, s.totalHp));
  const initialUnits: Record<Team, number> = { PLAYER: totalCount(armies.PLAYER), ENEMY: totalCount(armies.ENEMY) };
  const morale: Record<Team, number> = { PLAYER: 100, ENEMY: 100 };

  const frames: TimelineFrame[] = [{
    tick: 0,
    player: snapshot(armies.PLAYER),
    enemy: snapshot(armies.ENEMY),
    engagements: [],
    morale: { ...morale },
    log: [],
  }];
  let winner: Team | 'NONE' = 'NONE';
  let reason: BattleEndReason = 'STALEMATE';

  for (let tick = 1; tick <= maxTicks; tick++) {
    const log: CombatLogEntry[] = [];
    const engagements: Engagement[] = [];
    const lost: Record<Team, number> = { PLAYER: 0, ENEMY: 0 };
    const destroyed: Record<Team, number> = { PLAYER: 0, ENEMY: 0 };

    // Initiative: speed + a fractional roll to break ties fairly.
    const order = SIDES.flatMap(side => living(armies[side]).map(stack => ({
      stack,
      side,
      initiative: calculateStackStats(stack, armies[side]).effectiveSpeed + rng(),
    })));
    order.sort((a, b) => b.initiative - a.initiative);

    for (const { stack: attacker, side } of order) {
      if (attacker.count <= 0) continue;
      const foeSide = foe(side);
      const reachM = reachOf(attacker.defId) * FIELD_DEPTH_M;
      const inReach = armies[foeSide].filter(t => t.count > 0 && gapAt(attacker, t, input.positions, sizes, tick) <= reachM);
      if (inReach.length === 0) {
        // Still closing in: record where we're heading so the canvas marches the right way.
        const heading = likelyTarget(attacker, side, armies[foeSide], input.positions);
        if (heading) engagements.push({ attackerUid: attacker.uid, targetUid: heading.uid, damage: 0, kills: 0 });
        continue;
      }
      const target = pickTarget(attacker, side, inReach, input.positions, rng);
      if (!target) continue;

      const atk = calculateStackStats(attacker, armies[side]);
      const defStats = calculateStackStats(target, armies[foeSide]);
      const defense = effectiveDefense(target, defStats.defense, initialHp.get(target.uid) ?? target.totalHp);
      const jitter = 1 - RULES.damageJitter / 2 + rng() * RULES.damageJitter;
      // Fractional HP on purpose: small stacks still chip away inside short ticks.
      const damage =
        (atk.effectiveDamage * jitter * damageMultiplierAgainst(attacker, target) *
          (getUnitRole(attacker.defId) === 'MELEE' ? RULES.tickDamageScale : RULES.rangedDamageScale)) /
        (1 + defense / RULES.defenseDivisor);

      const before = target.count;
      target.totalHp = Math.max(0, target.totalHp - damage);
      target.count = Math.ceil(target.totalHp / unitHp(target));
      const kills = before - target.count;
      lost[foeSide] += kills * moraleWeight(target.defId);
      engagements.push({ attackerUid: attacker.uid, targetUid: target.uid, damage, kills });

      if (before > 0 && target.count === 0) {
        destroyed[foeSide] += moraleWeight(target.defId);
        log.push({
          tick,
          type: 'death',
          message: side === 'PLAYER'
            ? `Your ${unitName(attacker)} destroyed the enemy ${unitName(target)}.`
            : `Enemy ${unitName(attacker)} destroyed your ${unitName(target)}.`,
        });
      }

      if (UNIT_DEFINITIONS[attacker.defId].special === UnitSpecial.LIFESTEAL && damage > 0) {
        const cap = attacker.count * unitHp(attacker);
        attacker.totalHp = Math.min(cap, attacker.totalHp + damage * RULES.lifestealRatio);
      }
    }

    // End of tick: regeneration (heals wounded, never revives).
    SIDES.forEach(side => living(armies[side]).forEach(s => {
      if (UNIT_DEFINITIONS[s.defId].special !== UnitSpecial.REGENERATION) return;
      const cap = s.count * unitHp(s);
      s.totalHp = Math.min(cap, s.totalHp + cap * RULES.regenPerTick);
    }));

    // Morale.
    SIDES.forEach(side => {
      const leaderAlive = living(armies[side]).some(s => UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER);
      morale[side] = Math.max(0, morale[side] - moraleLoss(lost[side], destroyed[side], initialUnits[side], leaderAlive));
    });

    const playerAlive = living(armies.PLAYER).length > 0;
    const enemyAlive = living(armies.ENEMY).length > 0;
    let ended = false;

    if (!playerAlive || !enemyAlive) {
      winner = playerAlive ? 'PLAYER' : enemyAlive ? 'ENEMY' : 'NONE';
      reason = 'ANNIHILATED';
      ended = true;
    } else {
      // Enemy checked first: if both break on the same tick, the defender breaks first.
      const routing = (['ENEMY', 'PLAYER'] as Team[]).find(side => morale[side] <= 0 && shouldRout(armies[side]));
      if (routing) {
        living(armies[routing]).forEach(s => {
          s.count -= Math.floor(s.count * RULES.routPursuitLoss);
          s.totalHp = Math.min(s.totalHp, s.count * unitHp(s));
        });
        winner = foe(routing);
        reason = 'ROUTED';
        ended = true;
        log.push({
          tick,
          type: 'info',
          message: routing === 'ENEMY' ? 'The enemy line breaks — they flee into the night!' : 'Your living soldiers break and flee!',
        });
      }
    }

    if (!ended && tick === maxTicks) {
      log.push({ tick, type: 'info', message: 'Dawn approaches. Neither host yields — you withdraw.' });
    }

    frames.push({
      tick,
      player: snapshot(armies.PLAYER),
      enemy: snapshot(armies.ENEMY),
      engagements,
      morale: { ...morale },
      log,
    });
    if (ended) break;
  }

  return {
    seed: input.seed, frames, winner, reason,
    finalPlayer: finalizeArmy(armies.PLAYER, input.player, winner === 'PLAYER'),
    finalEnemy: finalizeArmy(armies.ENEMY, input.enemy, winner === 'ENEMY'),
  };
};

/** What walks home: cannibals regain some of their dead after a win, a SURVIVOR stack always keeps one. Mutates `army`. */
export const finalizeArmy = (army: ArmyStack[], original: ArmyStack[], won: boolean): ArmyStack[] =>
  army.flatMap(s => {
    const special = UNIT_DEFINITIONS[s.defId].special;
    const initialCount = original.find(o => o.uid === s.uid)?.count ?? s.count;
    if (won && special === UnitSpecial.CANNIBALIZE) {
      const regained = Math.floor((initialCount - s.count) * RULES.cannibalizeRecovery);
      s.count += regained;
      s.totalHp += regained * unitHp(s);
    }
    if (s.count <= 0 && special === UnitSpecial.SURVIVOR) {
      s.count = 1;
      s.totalHp = unitHp(s);
    }
    s.totalHp = Math.round(s.totalHp);
    return s.count > 0 ? [s] : [];
  });
