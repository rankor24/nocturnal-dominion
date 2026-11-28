

import { ArmyStack, ITEM_DEFINITIONS, UNIT_DEFINITIONS, UnitSpecial } from "../types";
import { fightingMen, RULES } from "./battle/rules";
import { getUnitRole } from "./battle/roles";

export interface StackStats {
  effectiveDamage: number;
  effectiveHp: number;
  effectiveSpeed: number;
  defense: number;
  activeSynergies: string[];
}

/** Flat per-unit bonuses from equipped items (heroes are the only holders today). */
export const itemBonus = (stack: ArmyStack) => {
  const bonus = { damage: 0, defense: 0, hp: 0, speed: 0 };
  for (const itemId of stack.equippedItems ?? []) {
    const stats = ITEM_DEFINITIONS[itemId]?.stats;
    if (!stats) continue;
    bonus.damage += stats.damage ?? 0;
    bonus.defense += stats.defense ?? 0;
    bonus.hp += stats.hp ?? 0;
    bonus.speed += stats.speed ?? 0;
  }
  return bonus;
};

/**
 * Calculates the power and effective stats of a stack,
 * considering diminishing returns for large swarms and synergies.
 */
export const calculateStackStats = (stack: ArmyStack, allStacks: ArmyStack[]): StackStats => {
  const def = UNIT_DEFINITIONS[stack.defId];
  if (!def) return { effectiveDamage: 0, effectiveHp: 0, effectiveSpeed: 0, defense: 0, activeSynergies: [] };

  const activeSynergies: string[] = [];
  let damageMod = 1.0;
  let defenseMod = 1.0;
  let speedMod = 1.0;
  let effectiveHpMod = 1.0;

  // --- SPECIAL ABILITIES ---
  if (def.special === UnitSpecial.EVASION) {
      // Evasion acts as a multiplier to Effective HP (dodge 33% = 1.5x EHP approx)
      effectiveHpMod += 0.5;
      activeSynergies.push("Evasion (50%)");
  }
  
  if (def.special === UnitSpecial.FLYING) {
      // Flying units are hard to hit and fast
      effectiveHpMod += 0.2;
      speedMod += 0.2;
      activeSynergies.push("Flying");
  }
  
  if (def.special === UnitSpecial.REGENERATION) {
      // Regeneration implies staying power (half a percent a second in battle, RULES.regenPerTick)
      effectiveHpMod += 0.15;
      activeSynergies.push("Regen");
  }

  if (def.special === UnitSpecial.LIFESTEAL) {
      // Lifesteal implies sustainability (a fifth of the damage dealt comes back, RULES.lifestealRatio)
      effectiveHpMod += 0.2;
      activeSynergies.push("Lifesteal");
  }

  if (def.special === UnitSpecial.SURVIVOR) {
      defenseMod += 2.0;
      activeSynergies.push("Undying");
  }

  if (def.special === UnitSpecial.LAST_STAND) {
      // Applied by the resolver only below RULES.lastStandThreshold HP.
      activeSynergies.push("Last Stand");
  }

  if (def.special === UnitSpecial.SWARM_TACTICS) {
      // A stack the player cut into pieces for a battle (uid "<stack>#<n>") still swarms as one host.
      const base = stack.uid.split('#')[0];
      const hostCount = allStacks.reduce((a, s) => a + (s.uid.split('#')[0] === base ? Math.max(0, s.count) : 0), 0) || stack.count;
      const swarmBonus = Math.min(RULES.swarmBonusCap, Math.floor(hostCount / RULES.swarmBonusPer) * RULES.swarmBonusStep);
      if (swarmBonus > 0) {
          damageMod += swarmBonus;
          activeSynergies.push(`Swarm Tactics (+${Math.round(swarmBonus * 100)}%)`);
      }
  }

  if (def.special === UnitSpecial.LEADER) {
      damageMod += 1.0; // Heroes hit hard
      effectiveHpMod += 2.0;
      activeSynergies.push("Dark Lord");
  }

  // --- SYNERGY CHECKS ---
  
  // 1. Bone Shield: Skeletons protect Dragons/Liches
  if (def.id.includes('dragon') || def.id.includes('lich')) {
    const hasSkeletons = allStacks.some(s => s.defId.includes('skeleton') && s.count > 50);
    if (hasSkeletons) {
      defenseMod += 0.3; // +30% Defense
      activeSynergies.push("Bone Shield");
    }
  }

  // 2. Necrotic Frenzy: Liches enrage Zombies/Ghouls
  if (def.id.includes('zombie') || def.id.includes('hulk')) {
    const hasLiches = allStacks.some(s => s.defId.includes('lich') && s.count > 0);
    if (hasLiches) {
      speedMod += 0.2;
      damageMod += 0.20;
      activeSynergies.push("Necrotic Frenzy");
    }
  }

  // 3. Night Cover: Spectres/Bats distract for Vampires
  if (def.id.includes('knight') || def.id.includes('lord')) {
    const hasCover = allStacks.some(s => (s.defId === 'bat_swarm' || s.defId === 'spectre' || s.defId === 'banshee') && s.count > 10);
    if (hasCover) {
        defenseMod += 0.20;
        activeSynergies.push("Night Cover");
    }
  }
  
  // 4. Hero Buff (Leader)
  const hasHero = allStacks.some(s => UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER);
  if (hasHero && def.special !== UnitSpecial.LEADER) {
      damageMod += 0.15;
      defenseMod += 0.15;
      activeSynergies.push("Lord's Command");
  }

  // --- FORMATION FRONTAGE (Total War-style) ---
  // A melee regiment fights only at its face: the front ranks of its block.
  // Huge stacks get a wider front, not proportionally more fighters. Ranged and magic shoot with every rank.
  const effectiveCountForDamage = getUnitRole(def.id) === 'MELEE' ? fightingMen(stack.count) : stack.count;

  // --- FINAL CALCULATIONS ---
  const items = itemBonus(stack);

  const effectiveDamage = (def.baseStats.damage + items.damage) * effectiveCountForDamage * damageMod;
  const effectiveHp = stack.totalHp * effectiveHpMod + items.hp * stack.count;
  const effectiveSpeed = (def.baseStats.speed + items.speed) * speedMod;
  const totalDefense = (def.baseStats.defense + items.defense) * defenseMod;

  return {
    effectiveDamage,
    effectiveHp,
    effectiveSpeed,
    defense: totalDefense,
    activeSynergies
  };
};

/**
 * An army's fighting strength, shown as "Str". In a fight damage and staying power multiply (you need both to win:
 * a host that hits twice as hard but dies twice as fast is no stronger), so strength = sqrt(damage per second x
 * hit points that armour stretches), with damage at the live battle's own rates (lib/battle/live.ts): melee from the
 * regiment's fighting front, shooters and casters at their slower rate, weighted up because they fire through the
 * whole approach and from behind a screen (RULES.rangedPowerWeight, magicPowerWeight, calibrated with
 * `npm run battle:matchups`). Two armies of equal strength should be close to an even fight.
 */
export const calculateArmyPower = (army: ArmyStack[]): number => {
    let dps = 0;
    let ehp = 0;
    for (const stack of army) {
        if (stack.count <= 0) continue;
        const stats = calculateStackStats(stack, army);
        const role = getUnitRole(stack.defId);
        const rate = role === 'MELEE' ? RULES.meleePerSecond
            : role === 'MAGIC' ? RULES.magicPerSecond * RULES.magicPowerWeight
            : RULES.rangedPerSecond * RULES.rangedPowerWeight;
        dps += stats.effectiveDamage * rate;
        ehp += stats.effectiveHp * (1 + stats.defense / RULES.defenseDivisor);
    }
    return Math.floor(Math.sqrt(dps * ehp));
};

export const getStackHealthPercentage = (stack: ArmyStack): number => {
    const def = UNIT_DEFINITIONS[stack.defId];
    if (!def) return 0;
    const maxHp = def.baseStats.hp * stack.count;
    if (maxHp === 0) return 0;
    return Math.min(100, (stack.totalHp / maxHp) * 100);
};