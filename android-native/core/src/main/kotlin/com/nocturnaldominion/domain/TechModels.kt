package com.nocturnaldominion.domain

data class TechDef(
    val id: String,
    val name: String,
    val description: String,
    val cost: Map<ResourceType, Int> = emptyMap(),
    val researchTimeSeconds: Int = 60,
    val requires: List<String> = emptyList()
)

object TechCatalog {
    val definitions: List<TechDef> = listOf(
        TechDef(
            id = "dark_covenant",
            name = "Dark Covenant",
            description = "The first pact with the shadows. Unlocks your rise.",
            cost = mapOf(ResourceType.BLOOD to 500),
            researchTimeSeconds = 10
        ),
        TechDef(
            id = "basic_logistics",
            name = "Basic Logistics",
            description = "Organize resource storage and transport.",
            cost = mapOf(ResourceType.BONE to 200, ResourceType.BLOOD to 500),
            researchTimeSeconds = 30,
            requires = listOf("dark_covenant")
        ),
        TechDef(
            id = "skeletal_mastery",
            name = "Skeletal Mastery",
            description = "Raise disciplined skeleton ranks.",
            cost = mapOf(ResourceType.BONE to 1000, ResourceType.BLOOD to 500),
            researchTimeSeconds = 45,
            requires = listOf("dark_covenant")
        ),
        TechDef(
            id = "blood_sorcery",
            name = "Blood Sorcery",
            description = "Harness blood as fuel for darker rituals.",
            cost = mapOf(ResourceType.BLOOD to 2000, ResourceType.SOULS to 100),
            researchTimeSeconds = 30,
            requires = listOf("dark_covenant")
        ),
        TechDef(
            id = "ethereal_binding",
            name = "Ethereal Binding",
            description = "Bind spirits into war-ready spectral forms.",
            cost = mapOf(ResourceType.ESSENCE to 500, ResourceType.SOULS to 1000),
            researchTimeSeconds = 120,
            requires = listOf("blood_sorcery")
        ),
        TechDef(
            id = "phylactery_crafting",
            name = "Phylactery Crafting",
            description = "Prepare the path toward lichdom.",
            cost = mapOf(ResourceType.SOULS to 1000, ResourceType.OBSIDIAN to 1000),
            researchTimeSeconds = 150,
            requires = listOf("ethereal_binding")
        ),
        TechDef(
            id = "mercenary_contracts",
            name = "Mercenary Contracts",
            description = "Hire human scum for gold. Unlocks Shadow Market.",
            cost = mapOf(ResourceType.INFLUENCE to 2500, ResourceType.BLOOD to 5000),
            researchTimeSeconds = 90,
            requires = listOf("dark_covenant")
        ),
        TechDef(
            id = "dark_court",
            name = "The Dark Court",
            description = "Establish a hierarchy of lords.",
            cost = mapOf(ResourceType.INFLUENCE to 20000, ResourceType.BLOOD to 50000),
            researchTimeSeconds = 600,
            requires = listOf("ethereal_binding")
        )
    )
}
