package com.nocturnaldominion.domain

enum class UnitTier {
    SWARM,
    TANK,
    SUPPORT,
    ELITE,
    CASTER,
    GOD,
    HERO
}

enum class UnitKind {
    UNDEAD,
    HUMAN,
    MERCENARY
}

enum class UnitSpecial {
    NONE,
    LIFESTEAL,
    FLYING,
    NECROMANCY,
    DRAGON_FEAR,
    CANNIBALIZE,
    SWARM_TACTICS,
    EVASION,
    REGENERATION,
    LAST_STAND,
    SURVIVOR,
    LEADER
}

data class UnitStats(
    val damage: Float,
    val hp: Float,
    val speed: Float,
    val defense: Float
)

data class UnitDef(
    val id: String,
    val name: String,
    val tier: UnitTier,
    val kind: UnitKind,
    val baseStats: UnitStats,
    val special: UnitSpecial = UnitSpecial.NONE,
    val cost: Map<ResourceType, Int> = emptyMap(),
    val summonBatchSize: Int = 1,
    val recruitTimeSeconds: Int = 5,
    val requiredTech: String? = null,
    val requiredBuilding: String? = null,
    val upgradedFrom: String? = null,
    val upgradeCost: Map<ResourceType, Int> = emptyMap()
)

data class ArmyStack(
    val uid: String,
    val defId: String,
    val count: Int,
    val totalHp: Float,
    val upgrades: List<String> = emptyList(),
    val equippedItems: List<String> = emptyList()
)

object UnitCatalog {
    val units: Map<String, UnitDef> = listOf(
        UnitDef(
            id = "zombie",
            name = "Rotting Zombie",
            tier = UnitTier.TANK,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 2f, hp = 18f, speed = 2f, defense = 2f),
            cost = mapOf(ResourceType.SOULS to 20, ResourceType.BLOOD to 20),
            summonBatchSize = 100,
            recruitTimeSeconds = 4
        ),
        UnitDef(
            id = "rotting_hulk",
            name = "Rotting Hulk",
            tier = UnitTier.TANK,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 6f, hp = 45f, speed = 3f, defense = 8f),
            special = UnitSpecial.CANNIBALIZE,
            requiredTech = "flesh_weaving",
            upgradedFrom = "zombie",
            upgradeCost = mapOf(ResourceType.BLOOD to 50)
        ),
        UnitDef(
            id = "skeleton_warrior",
            name = "Skeleton Warrior",
            tier = UnitTier.SWARM,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 4f, hp = 8f, speed = 5f, defense = 3f),
            special = UnitSpecial.SWARM_TACTICS,
            cost = mapOf(ResourceType.BONE to 50),
            summonBatchSize = 200,
            recruitTimeSeconds = 5,
            requiredTech = "skeletal_mastery"
        ),
        UnitDef(
            id = "skeleton_archer",
            name = "Skeleton Archer",
            tier = UnitTier.SWARM,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 3f, hp = 6f, speed = 5f, defense = 1f),
            cost = mapOf(ResourceType.BONE to 80),
            summonBatchSize = 100,
            recruitTimeSeconds = 5,
            requiredTech = "skeletal_archery"
        ),
        UnitDef(
            id = "skeleton_champion",
            name = "Skeleton Champion",
            tier = UnitTier.SWARM,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 12f, hp = 20f, speed = 6f, defense = 10f),
            special = UnitSpecial.SWARM_TACTICS,
            requiredTech = "dark_steel_forging",
            upgradedFrom = "skeleton_warrior",
            upgradeCost = mapOf(ResourceType.DARK_ARMOR to 10)
        ),
        UnitDef(
            id = "spectre",
            name = "Wailing Spectre",
            tier = UnitTier.SUPPORT,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 8f, hp = 15f, speed = 8f, defense = 0f),
            special = UnitSpecial.EVASION,
            cost = mapOf(ResourceType.SOULS to 150, ResourceType.ESSENCE to 10),
            summonBatchSize = 5,
            recruitTimeSeconds = 30,
            requiredTech = "ethereal_binding"
        ),
        UnitDef(
            id = "banshee",
            name = "Banshee",
            tier = UnitTier.SUPPORT,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 15f, hp = 25f, speed = 9f, defense = 0f),
            special = UnitSpecial.EVASION,
            requiredTech = "screaming_void",
            upgradedFrom = "spectre",
            upgradeCost = mapOf(ResourceType.ESSENCE to 20)
        ),
        UnitDef(
            id = "blood_knight",
            name = "Blood Knight",
            tier = UnitTier.ELITE,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 25f, hp = 90f, speed = 7f, defense = 10f),
            special = UnitSpecial.LIFESTEAL,
            cost = mapOf(ResourceType.BLOOD to 1000, ResourceType.IRON to 200, ResourceType.DARK_ARMOR to 50),
            recruitTimeSeconds = 60,
            requiredTech = "sanguine_aristocracy",
            requiredBuilding = "dueling_grounds"
        ),
        UnitDef(
            id = "vampire_marksman",
            name = "Vampire Marksman",
            tier = UnitTier.ELITE,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 35f, hp = 70f, speed = 7f, defense = 8f),
            special = UnitSpecial.LIFESTEAL,
            cost = mapOf(ResourceType.BLOOD to 800, ResourceType.DARK_WEAPONS to 20),
            summonBatchSize = 2,
            recruitTimeSeconds = 45,
            requiredTech = "blood_ballistics",
            requiredBuilding = "sanguine_fletcher"
        ),
        UnitDef(
            id = "sanguine_lord",
            name = "Sanguine Lord",
            tier = UnitTier.ELITE,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 50f, hp = 200f, speed = 8f, defense = 20f),
            special = UnitSpecial.LIFESTEAL,
            requiredTech = "eternal_thirst",
            upgradedFrom = "blood_knight",
            upgradeCost = mapOf(ResourceType.BLOOD to 2000)
        ),
        UnitDef(
            id = "lich",
            name = "Arch Lich",
            tier = UnitTier.CASTER,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 40f, hp = 50f, speed = 5f, defense = 5f),
            special = UnitSpecial.REGENERATION,
            cost = mapOf(ResourceType.CONCENTRATED_ESSENCE to 20, ResourceType.BONE to 1000),
            recruitTimeSeconds = 120,
            requiredTech = "phylactery_crafting",
            requiredBuilding = "cursed_library"
        ),
        UnitDef(
            id = "ancient_lich",
            name = "Ancient Lich",
            tier = UnitTier.CASTER,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 90f, hp = 100f, speed = 6f, defense = 10f),
            special = UnitSpecial.SURVIVOR,
            requiredTech = "phylactery_mastery",
            upgradedFrom = "lich",
            upgradeCost = mapOf(ResourceType.CONCENTRATED_ESSENCE to 50)
        ),
        UnitDef(
            id = "bone_dragon",
            name = "Bone Dragon",
            tier = UnitTier.GOD,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 300f, hp = 1500f, speed = 9f, defense = 30f),
            special = UnitSpecial.LAST_STAND,
            cost = mapOf(ResourceType.VOID_CRYSTALS to 150, ResourceType.CONCENTRATED_ESSENCE to 300, ResourceType.BONE to 20000),
            recruitTimeSeconds = 600,
            requiredTech = "draconic_resurrection"
        ),
        UnitDef(
            id = "dracolich",
            name = "Dracolich",
            tier = UnitTier.GOD,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 800f, hp = 5000f, speed = 10f, defense = 50f),
            special = UnitSpecial.SURVIVOR,
            requiredTech = "draconic_ascension",
            upgradedFrom = "bone_dragon",
            upgradeCost = mapOf(ResourceType.VOID_CRYSTALS to 200)
        ),
        UnitDef(
            id = "vampire_lord_hero",
            name = "Minor Lord",
            tier = UnitTier.HERO,
            kind = UnitKind.UNDEAD,
            baseStats = UnitStats(damage = 100f, hp = 1000f, speed = 8f, defense = 30f),
            special = UnitSpecial.LEADER,
            cost = mapOf(ResourceType.INFLUENCE to 5000, ResourceType.BLOOD to 20000),
            recruitTimeSeconds = 300,
            requiredTech = "noble_lineage"
        ),
        UnitDef(
            id = "peasant_militia",
            name = "Peasant Militia",
            tier = UnitTier.SWARM,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 2f, hp = 6f, speed = 4f, defense = 0f)
        ),
        UnitDef(
            id = "town_guard",
            name = "Town Guard",
            tier = UnitTier.TANK,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 5f, hp = 20f, speed = 4f, defense = 5f)
        ),
        UnitDef(
            id = "crossbowman",
            name = "Crossbowman",
            tier = UnitTier.SWARM,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 8f, hp = 12f, speed = 4f, defense = 2f)
        ),
        UnitDef(
            id = "battle_priest",
            name = "Battle Priest",
            tier = UnitTier.SUPPORT,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 5f, hp = 25f, speed = 5f, defense = 5f),
            special = UnitSpecial.REGENERATION
        ),
        UnitDef(
            id = "crusader",
            name = "Holy Crusader",
            tier = UnitTier.ELITE,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 20f, hp = 80f, speed = 6f, defense = 15f)
        ),
        UnitDef(
            id = "inquisitor",
            name = "Inquisitor",
            tier = UnitTier.ELITE,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 25f, hp = 40f, speed = 6f, defense = 5f)
        ),
        UnitDef(
            id = "witch_hunter",
            name = "Witch Hunter",
            tier = UnitTier.CASTER,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 45f, hp = 60f, speed = 7f, defense = 10f)
        ),
        UnitDef(
            id = "bombard_cannon",
            name = "Bombard Cannon",
            tier = UnitTier.CASTER,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 80f, hp = 40f, speed = 1f, defense = 0f)
        ),
        UnitDef(
            id = "vampire_hunter",
            name = "Legendary Hunter",
            tier = UnitTier.HERO,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 40f, hp = 150f, speed = 9f, defense = 15f),
            special = UnitSpecial.EVASION
        ),
        UnitDef(
            id = "seraphim",
            name = "Seraphim",
            tier = UnitTier.GOD,
            kind = UnitKind.HUMAN,
            baseStats = UnitStats(damage = 120f, hp = 1000f, speed = 9f, defense = 30f),
            special = UnitSpecial.FLYING
        ),
        UnitDef(
            id = "sellsword",
            name = "Sellsword Veteran",
            tier = UnitTier.TANK,
            kind = UnitKind.MERCENARY,
            baseStats = UnitStats(damage = 8f, hp = 35f, speed = 5f, defense = 6f),
            cost = mapOf(ResourceType.GOLD to 500),
            summonBatchSize = 10,
            recruitTimeSeconds = 5,
            requiredTech = "mercenary_contracts"
        ),
        UnitDef(
            id = "heavy_arbalest",
            name = "Heavy Arbalest",
            tier = UnitTier.ELITE,
            kind = UnitKind.MERCENARY,
            baseStats = UnitStats(damage = 20f, hp = 20f, speed = 3f, defense = 4f),
            cost = mapOf(ResourceType.GOLD to 1000, ResourceType.IRON to 50),
            summonBatchSize = 5,
            recruitTimeSeconds = 10,
            requiredTech = "mercenary_contracts"
        ),
        UnitDef(
            id = "cultist_warlock",
            name = "Cultist Warlock",
            tier = UnitTier.CASTER,
            kind = UnitKind.MERCENARY,
            baseStats = UnitStats(damage = 30f, hp = 40f, speed = 6f, defense = 2f),
            special = UnitSpecial.LIFESTEAL,
            cost = mapOf(ResourceType.GOLD to 2000, ResourceType.SOULS to 100),
            recruitTimeSeconds = 30,
            requiredTech = "mercenary_contracts"
        )
    ).associateBy { it.id }
}
