package com.nocturnaldominion.domain

data class NativeGameState(
    val playerName: String,
    val resources: MutableMap<ResourceType, Float>,
    val buildings: MutableList<ActiveBuilding>,
    val army: MutableList<ArmyStack>,
    val researchedTechs: MutableSet<String>,
    val recruitmentQueue: MutableList<RecruitmentOrder>,
    var activeResearch: ActiveResearch? = null,
    val logs: MutableList<String>,
    var selectedTab: GameTab = GameTab.LAIR
)

data class RecruitmentOrder(
    val id: String,
    val defId: String,
    val count: Int,
    val finishAtMillis: Long
)

data class ActiveResearch(
    val techId: String,
    val finishAtMillis: Long
)

enum class GameTab(val label: String) {
    LAIR("Lair"),
    TECH("Tech"),
    ARMY("Army"),
    COURT("Court"),
    MAP("Map"),
    BATTLE("Battle")
}

object NativeGameStateFactory {
    fun initialState(): NativeGameState {
        return NativeGameState(
            playerName = "Boris the Night Architect",
            resources = linkedMapOf(
                ResourceType.BLOOD to 2000f,
                ResourceType.SOULS to 100f,
                ResourceType.BONE to 500f,
                ResourceType.OBSIDIAN to 500f,
                ResourceType.IRON to 0f,
                ResourceType.ESSENCE to 0f,
                ResourceType.VOID_CRYSTALS to 0f,
                ResourceType.INFLUENCE to 1000f,
                ResourceType.DARK_WEAPONS to 0f,
                ResourceType.DARK_ARMOR to 0f,
                ResourceType.SLAVES to 0f,
                ResourceType.REFINED_OBSIDIAN to 0f,
                ResourceType.CONCENTRATED_ESSENCE to 0f,
                ResourceType.GOLD to 0f
            ),
            buildings = mutableListOf(
                ActiveBuilding("citadel-1", "dark_citadel", "Black Citadel", slaves = 250),
                ActiveBuilding("font-1", "blood_font", "Central Blood Font", slaves = 80),
                ActiveBuilding("graveyard-1", "graveyard", "Graveyard North", slaves = 120),
                ActiveBuilding("pen-1", "human_pen", "Lower Pens", slaves = 30),
                ActiveBuilding("pit-1", "feeding_pit", "Feeding Pit Alpha", slaves = 20)
            ),
            army = mutableListOf(
                ArmyStack("stack-z-1", "zombie", 120000, 120000f * 18f),
                ArmyStack("stack-s-1", "skeleton_warrior", 80000, 80000f * 8f),
                ArmyStack("stack-a-1", "skeleton_archer", 18000, 18000f * 6f),
                ArmyStack("stack-bk-1", "blood_knight", 3200, 3200f * 90f),
                ArmyStack("stack-li-1", "lich", 120, 120f * 50f),
                ArmyStack("stack-h-1", "vampire_lord_hero", 1, 1000f)
            ),
            researchedTechs = mutableSetOf("dark_covenant"),
            recruitmentQueue = mutableListOf(),
            logs = mutableListOf("The Black Citadel stirs.")
        )
    }
}
