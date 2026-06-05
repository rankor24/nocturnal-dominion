package com.nocturnaldominion.battle

import com.nocturnaldominion.domain.ArmyStack
import com.nocturnaldominion.domain.UnitCatalog
import com.nocturnaldominion.domain.UnitDef
import com.nocturnaldominion.domain.UnitSpecial
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.pow
import kotlin.random.Random

enum class EnemyFaction {
    PEASANT_VILLAGES,
    CHURCH_INQUISITION,
    MERCHANT_GUILD,
    VAMPIRE_HUNTERS
}

enum class TerritoryTier {
    OUTPOST,
    ESTABLISHED,
    STRONGHOLD,
    DOMINION
}

data class StackBattleStats(
    val effectiveDamage: Float,
    val effectiveHp: Float,
    val effectiveSpeed: Float,
    val defense: Float,
    val activeSynergies: List<String>
)

data class BattleScenario(
    val name: String,
    val playerArmy: List<ArmyStack>,
    val enemyArmy: List<ArmyStack>,
    val enemyFaction: EnemyFaction,
    val territoryTier: TerritoryTier
)

object BattleScenarioFactory {
    fun defaultScenario(): BattleScenario {
        return BattleScenario(
            name = "Village Breakthrough",
            playerArmy = listOf(
                stack("zombie-main", "zombie", 180_000),
                stack("skeleton-line", "skeleton_warrior", 55_000),
                stack("lich-support", "lich", 320),
                stack("blood-knights", "blood_knight", 8_250),
                stack("vampire-lord", "vampire_lord_hero", 1)
            ),
            enemyArmy = generateEnemyGarrison(EnemyFaction.PEASANT_VILLAGES, TerritoryTier.STRONGHOLD, Random(42)),
            enemyFaction = EnemyFaction.PEASANT_VILLAGES,
            territoryTier = TerritoryTier.STRONGHOLD
        )
    }

    fun generateEnemyGarrison(faction: EnemyFaction, tier: TerritoryTier, rng: Random): List<ArmyStack> {
        val stacks = mutableListOf<ArmyStack>()
        val baseMultiplier = when (tier) {
            TerritoryTier.OUTPOST -> 2f
            TerritoryTier.ESTABLISHED -> 50f
            TerritoryTier.STRONGHOLD -> 500f
            TerritoryTier.DOMINION -> 2_000f
        }
        val scale = baseMultiplier * (0.8f + rng.nextFloat() * 0.4f)

        fun addStack(defId: String, baseRatio: Float) {
            val count = floor(baseRatio * scale).toInt()
            if (count <= 0) return
            val unit = UnitCatalog.units[defId] ?: return
            stacks += stack("${faction.name.lowercase()}-$defId-${stacks.size}", defId, count, unit)
        }

        when (faction) {
            EnemyFaction.PEASANT_VILLAGES -> {
                addStack("peasant_militia", 100f)
                if (tier >= TerritoryTier.ESTABLISHED) addStack("town_guard", 40f)
                if (tier >= TerritoryTier.STRONGHOLD) addStack("battle_priest", 10f)
            }
            EnemyFaction.CHURCH_INQUISITION -> {
                addStack("crusader", 25f)
                addStack("battle_priest", 15f)
                addStack("crossbowman", 50f)
                if (tier >= TerritoryTier.STRONGHOLD) addStack("inquisitor", 10f)
                if (tier >= TerritoryTier.STRONGHOLD) addStack("witch_hunter", 5f)
                if (tier >= TerritoryTier.DOMINION) {
                    addStack("witch_hunter", 15f)
                    addStack("seraphim", 0.1f)
                }
            }
            EnemyFaction.MERCHANT_GUILD -> {
                addStack("town_guard", 80f)
                addStack("crossbowman", 60f)
                if (tier >= TerritoryTier.STRONGHOLD) addStack("crusader", 10f)
                if (tier >= TerritoryTier.DOMINION) addStack("bombard_cannon", 2f)
            }
            EnemyFaction.VAMPIRE_HUNTERS -> {
                addStack("witch_hunter", 10f)
                addStack("crossbowman", 80f)
                addStack("inquisitor", 30f)
                if (tier >= TerritoryTier.STRONGHOLD) addStack("witch_hunter", 20f)
                if (tier >= TerritoryTier.DOMINION) {
                    addStack("vampire_hunter", 1f)
                    addStack("seraphim", 0.1f)
                }
            }
        }

        return stacks
    }

    fun calculateStackStats(stack: ArmyStack, allStacks: List<ArmyStack>): StackBattleStats {
        val def = UnitCatalog.units[stack.defId] ?: return StackBattleStats(0f, 0f, 0f, 0f, emptyList())
        val activeSynergies = mutableListOf<String>()
        var damageMod = 1f
        var defenseMod = 1f
        var speedMod = 1f
        var effectiveHpMod = 1f

        when (def.special) {
            UnitSpecial.EVASION -> {
                effectiveHpMod += 0.5f
                activeSynergies += "Evasion"
            }
            UnitSpecial.FLYING -> {
                effectiveHpMod += 0.2f
                speedMod += 0.2f
                activeSynergies += "Flying"
            }
            UnitSpecial.REGENERATION -> {
                effectiveHpMod += 0.3f
                activeSynergies += "Regen"
            }
            UnitSpecial.LIFESTEAL -> {
                effectiveHpMod += 0.4f
                activeSynergies += "Lifesteal"
            }
            UnitSpecial.LAST_STAND, UnitSpecial.SURVIVOR -> {
                defenseMod += 2f
                activeSynergies += "Undying"
            }
            UnitSpecial.LEADER -> {
                damageMod += 1f
                effectiveHpMod += 2f
                activeSynergies += "Dark Lord"
            }
            else -> Unit
        }

        if (def.id.contains("dragon") || def.id.contains("lich")) {
            val hasSkeletons = allStacks.any { it.defId.contains("skeleton") && it.count > 50 }
            if (hasSkeletons) {
                defenseMod += 0.3f
                activeSynergies += "Bone Shield"
            }
        }

        if (def.id.contains("zombie") || def.id.contains("hulk")) {
            val hasLiches = allStacks.any { it.defId.contains("lich") && it.count > 0 }
            if (hasLiches) {
                speedMod += 0.2f
                damageMod += 0.2f
                activeSynergies += "Necrotic Frenzy"
            }
        }

        if (def.id.contains("knight") || def.id.contains("lord")) {
            val hasCover = allStacks.any {
                (it.defId == "bat_swarm" || it.defId == "spectre" || it.defId == "banshee") && it.count > 10
            }
            if (hasCover) {
                defenseMod += 0.2f
                activeSynergies += "Night Cover"
            }
        }

        val hasHero = allStacks.any { (UnitCatalog.units[it.defId]?.special ?: UnitSpecial.NONE) == UnitSpecial.LEADER }
        if (hasHero && def.special != UnitSpecial.LEADER) {
            damageMod += 0.15f
            defenseMod += 0.15f
            activeSynergies += "Lord's Command"
        }

        val swarmCap = 1_000
        val effectiveCount = if (stack.count > swarmCap) {
            val excess = (stack.count - swarmCap).toFloat()
            swarmCap + excess.pow(0.8f)
        } else {
            stack.count.toFloat()
        }

        return StackBattleStats(
            effectiveDamage = def.baseStats.damage * effectiveCount * damageMod,
            effectiveHp = stack.totalHp * effectiveHpMod,
            effectiveSpeed = def.baseStats.speed * speedMod,
            defense = def.baseStats.defense * defenseMod,
            activeSynergies = activeSynergies
        )
    }

    private fun stack(uid: String, defId: String, count: Int, def: UnitDef = requireNotNull(UnitCatalog.units[defId])): ArmyStack {
        return ArmyStack(
            uid = uid,
            defId = defId,
            count = count,
            totalHp = def.baseStats.hp * count
        )
    }
}
