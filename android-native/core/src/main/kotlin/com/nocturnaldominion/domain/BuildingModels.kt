package com.nocturnaldominion.domain

data class BuildingDef(
    val id: String,
    val name: String,
    val chain: String,
    val baseCost: Map<ResourceType, Int> = emptyMap(),
    val outputs: Map<ResourceType, Float> = emptyMap(),
    val inputs: Map<ResourceType, Float> = emptyMap(),
    val description: String,
    val requiredTech: String? = null,
    val maxSlavesBase: Int = 0
)

data class ActiveBuilding(
    val uid: String,
    val defId: String,
    val customName: String,
    val level: Int = 1,
    val slaves: Int = 0,
    val efficiency: Float = 1f,
    val paused: Boolean = false
)

object BuildingCatalog {
    val definitions: Map<String, BuildingDef> = listOf(
        BuildingDef(
            id = "dark_citadel",
            name = "Black Citadel",
            chain = "Citadel",
            baseCost = mapOf(ResourceType.BLOOD to 5000, ResourceType.OBSIDIAN to 1000),
            outputs = mapOf(
                ResourceType.BLOOD to 20f,
                ResourceType.INFLUENCE to 10f
            ),
            description = "The seat of your power. Expand your borders to claim more territory.",
            maxSlavesBase = 2000
        ),
        BuildingDef(
            id = "blood_font",
            name = "Blood Font",
            chain = "Survival",
            baseCost = mapOf(ResourceType.INFLUENCE to 500),
            outputs = mapOf(ResourceType.BLOOD to 20f),
            description = "Generates passive blood from the land.",
            maxSlavesBase = 500
        ),
        BuildingDef(
            id = "human_pen",
            name = "Human Pen",
            chain = "Survival",
            baseCost = mapOf(ResourceType.BLOOD to 1000, ResourceType.INFLUENCE to 200),
            inputs = mapOf(ResourceType.BLOOD to 10f),
            outputs = mapOf(ResourceType.SLAVES to 1f),
            description = "Break captives into obedient labor.",
            maxSlavesBase = 500
        ),
        BuildingDef(
            id = "feeding_pit",
            name = "Feeding Pit",
            chain = "Survival",
            baseCost = mapOf(ResourceType.BLOOD to 2500),
            inputs = mapOf(ResourceType.BLOOD to 20f),
            outputs = mapOf(ResourceType.SOULS to 10f),
            description = "Extract souls from the living.",
            maxSlavesBase = 250
        ),
        BuildingDef(
            id = "bone_carver",
            name = "Bone Carver",
            chain = "Military",
            baseCost = mapOf(ResourceType.BONE to 2500, ResourceType.IRON to 400),
            inputs = mapOf(ResourceType.BONE to 20f),
            outputs = mapOf(ResourceType.DARK_WEAPONS to 0.5f),
            description = "Turns bone stockpiles into weapons.",
            requiredTech = "skeletal_mastery",
            maxSlavesBase = 200
        ),
        BuildingDef(
            id = "graveyard",
            name = "Graveyard",
            chain = "Military",
            baseCost = mapOf(ResourceType.BONE to 1500, ResourceType.INFLUENCE to 300),
            outputs = mapOf(ResourceType.BONE to 18f),
            description = "Harvests bones from the dead and forgotten.",
            maxSlavesBase = 400
        ),
        BuildingDef(
            id = "shadow_market",
            name = "Shadow Market",
            chain = "Construction",
            baseCost = mapOf(ResourceType.INFLUENCE to 2500, ResourceType.BLOOD to 1500),
            inputs = mapOf(ResourceType.INFLUENCE to 5f),
            outputs = mapOf(ResourceType.GOLD to 10f),
            description = "A hub for illicit trade and mercenaries.",
            requiredTech = "mercenary_contracts",
            maxSlavesBase = 500
        ),
        BuildingDef(
            id = "hall_of_lords",
            name = "Hall of Lords",
            chain = "Military",
            baseCost = mapOf(ResourceType.REFINED_OBSIDIAN to 1500, ResourceType.VOID_CRYSTALS to 100),
            inputs = mapOf(ResourceType.INFLUENCE to 50f),
            outputs = emptyMap(),
            description = "Seat of power for minor lords. Adds hero capacity.",
            requiredTech = "dark_court",
            maxSlavesBase = 500
        )
    ).associateBy { it.id }
}
