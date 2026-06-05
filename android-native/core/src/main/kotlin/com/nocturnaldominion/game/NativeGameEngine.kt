package com.nocturnaldominion.game

import com.badlogic.gdx.Gdx
import com.badlogic.gdx.Preferences
import com.nocturnaldominion.domain.ActiveBuilding
import com.nocturnaldominion.domain.ActiveResearch
import com.nocturnaldominion.domain.ArmyStack
import com.nocturnaldominion.domain.BuildingCatalog
import com.nocturnaldominion.domain.NativeGameState
import com.nocturnaldominion.domain.NativeGameStateFactory
import com.nocturnaldominion.domain.RecruitmentOrder
import com.nocturnaldominion.domain.ResourceType
import com.nocturnaldominion.domain.TechCatalog
import com.nocturnaldominion.domain.UnitCatalog
import com.nocturnaldominion.domain.UnitTier
import kotlin.math.min
import kotlin.random.Random

class NativeGameEngine(
    private val preferences: Preferences = Gdx.app.getPreferences("nocturnal_dominion_native")
) {
    var state: NativeGameState = loadState()
        private set

    fun tick(deltaSeconds: Float) {
        state.buildings.forEach { building ->
            val def = BuildingCatalog.definitions[building.defId] ?: return@forEach
            if (building.paused) return@forEach

            val slaveBonus = 1f + building.slaves * 0.02f
            val efficiency = building.efficiency * building.level * slaveBonus

            var canRun = true
            def.inputs.forEach { (resource, amount) ->
                if ((state.resources[resource] ?: 0f) < amount * deltaSeconds) {
                    canRun = false
                }
            }
            if (!canRun) return@forEach

            def.inputs.forEach { (resource, amount) ->
                state.resources[resource] = (state.resources[resource] ?: 0f) - amount * deltaSeconds
            }
            def.outputs.forEach { (resource, amount) ->
                state.resources[resource] = (state.resources[resource] ?: 0f) + amount * efficiency * deltaSeconds
            }
        }

        completeResearchIfReady()
        completeRecruitmentIfReady()
    }

    fun startResearch(techId: String): String {
        val tech = TechCatalog.definitions.firstOrNull { it.id == techId } ?: return "Unknown tech"
        if (state.activeResearch != null) return "Research already in progress"
        if (state.researchedTechs.contains(techId)) return "Already researched"
        val missingReq = tech.requires.firstOrNull { !state.researchedTechs.contains(it) }
        if (missingReq != null) return "Missing ${TechCatalog.definitions.first { it.id == missingReq }.name}"
        if (!hasResources(tech.cost)) return "Not enough resources"
        spendResources(tech.cost)
        state.activeResearch = ActiveResearch(techId, System.currentTimeMillis() + tech.researchTimeSeconds * 1000L)
        state.logs.add(0, "Research started: ${tech.name}")
        saveState()
        return "Research started"
    }

    fun recruit(defId: String): String {
        val def = UnitCatalog.units[defId] ?: return "Unknown unit"
        if (def.requiredTech != null && !state.researchedTechs.contains(def.requiredTech)) return "Requires ${def.requiredTech}"
        if (def.requiredBuilding != null && state.buildings.none { it.defId == def.requiredBuilding && !it.paused }) return "Requires ${def.requiredBuilding}"
        if (def.tier == UnitTier.HERO && heroCount() >= heroCap()) return "Hero cap reached"
        if (!hasResources(def.cost)) return "Not enough resources"
        spendResources(def.cost)
        val count = def.summonBatchSize
        state.recruitmentQueue.add(
            RecruitmentOrder(
                id = randomId(),
                defId = defId,
                count = count,
                finishAtMillis = System.currentTimeMillis() + def.recruitTimeSeconds * 1000L
            )
        )
        state.logs.add(0, "Recruitment started: ${def.name} x$count")
        saveState()
        return "Recruitment started"
    }

    fun build(defId: String): String {
        val def = BuildingCatalog.definitions[defId] ?: return "Unknown building"
        if (def.requiredTech != null && !state.researchedTechs.contains(def.requiredTech)) return "Requires ${def.requiredTech}"
        if (!hasResources(def.baseCost)) return "Not enough resources"
        spendResources(def.baseCost)
        state.buildings.add(
            ActiveBuilding(
                uid = randomId(),
                defId = defId,
                customName = def.name
            )
        )
        state.logs.add(0, "Constructed ${def.name}")
        saveState()
        return "Construction complete"
    }

    fun assignSlaves(buildingUid: String, delta: Int): String {
        val index = state.buildings.indexOfFirst { it.uid == buildingUid }
        if (index == -1) return "Building not found"
        val building = state.buildings[index]
        val def = BuildingCatalog.definitions[building.defId] ?: return "Building not found"
        val currentIdle = (state.resources[ResourceType.SLAVES] ?: 0f).toInt()
        val desired = (building.slaves + delta).coerceIn(0, def.maxSlavesBase)
        val needed = desired - building.slaves
        if (needed > currentIdle) return "Not enough idle slaves"
        state.resources[ResourceType.SLAVES] = (state.resources[ResourceType.SLAVES] ?: 0f) - needed
        state.buildings[index] = building.copy(slaves = desired)
        saveState()
        return "Slave assignment updated"
    }

    fun saveState() {
        preferences.putString("playerName", state.playerName)
        ResourceType.entries.forEach { resource ->
            preferences.putFloat("res_${resource.name}", state.resources[resource] ?: 0f)
        }
        preferences.putString("researched", state.researchedTechs.joinToString(","))
        preferences.putString("logs", state.logs.take(20).joinToString("\n"))
        preferences.putString(
            "buildings",
            state.buildings.joinToString("|") { "${it.uid};${it.defId};${it.customName};${it.level};${it.slaves};${it.efficiency};${it.paused}" }
        )
        preferences.putString(
            "army",
            state.army.joinToString("|") { "${it.uid};${it.defId};${it.count};${it.totalHp}" }
        )
        preferences.putString(
            "queue",
            state.recruitmentQueue.joinToString("|") { "${it.id};${it.defId};${it.count};${it.finishAtMillis}" }
        )
        val activeResearch = state.activeResearch
        preferences.putString("activeResearch", activeResearch?.let { "${it.techId};${it.finishAtMillis}" } ?: "")
        preferences.flush()
    }

    private fun loadState(): NativeGameState {
        if (!preferences.contains("playerName")) return NativeGameStateFactory.initialState()
        val initial = NativeGameStateFactory.initialState()
        ResourceType.entries.forEach { resource ->
            initial.resources[resource] = preferences.getFloat("res_${resource.name}", initial.resources[resource] ?: 0f)
        }
        initial.researchedTechs.clear()
        preferences.getString("researched", "dark_covenant")
            .split(',')
            .filter { it.isNotBlank() }
            .forEach(initial.researchedTechs::add)
        initial.logs.clear()
        preferences.getString("logs", "")
            .split('\n')
            .filter { it.isNotBlank() }
            .forEach(initial.logs::add)

        val storedBuildings = preferences.getString("buildings", "")
        if (storedBuildings.isNotBlank()) {
            initial.buildings.clear()
            storedBuildings.split('|').filter { it.isNotBlank() }.forEach { row ->
                val parts = row.split(';')
                if (parts.size >= 7) {
                    initial.buildings.add(
                        ActiveBuilding(
                            uid = parts[0],
                            defId = parts[1],
                            customName = parts[2],
                            level = parts[3].toInt(),
                            slaves = parts[4].toInt(),
                            efficiency = parts[5].toFloat(),
                            paused = parts[6].toBoolean()
                        )
                    )
                }
            }
        }

        val storedArmy = preferences.getString("army", "")
        if (storedArmy.isNotBlank()) {
            initial.army.clear()
            storedArmy.split('|').filter { it.isNotBlank() }.forEach { row ->
                val parts = row.split(';')
                if (parts.size >= 4) {
                    initial.army.add(
                        ArmyStack(
                            uid = parts[0],
                            defId = parts[1],
                            count = parts[2].toInt(),
                            totalHp = parts[3].toFloat()
                        )
                    )
                }
            }
        }

        initial.recruitmentQueue.clear()
        preferences.getString("queue", "")
            .split('|')
            .filter { it.isNotBlank() }
            .forEach { row ->
                val parts = row.split(';')
                if (parts.size >= 4) {
                    initial.recruitmentQueue.add(
                        RecruitmentOrder(parts[0], parts[1], parts[2].toInt(), parts[3].toLong())
                    )
                }
            }
        val researchRaw = preferences.getString("activeResearch", "")
        if (researchRaw.isNotBlank()) {
            val parts = researchRaw.split(';')
            if (parts.size >= 2) initial.activeResearch = ActiveResearch(parts[0], parts[1].toLong())
        }
        return initial
    }

    private fun completeResearchIfReady() {
        val active = state.activeResearch ?: return
        if (System.currentTimeMillis() < active.finishAtMillis) return
        val tech = TechCatalog.definitions.firstOrNull { it.id == active.techId }
        if (tech != null) {
            state.researchedTechs.add(tech.id)
            state.logs.add(0, "Research completed: ${tech.name}")
        }
        state.activeResearch = null
        saveState()
    }

    private fun completeRecruitmentIfReady() {
        val now = System.currentTimeMillis()
        val ready = state.recruitmentQueue.filter { it.finishAtMillis <= now }
        if (ready.isEmpty()) return
        ready.forEach { order ->
            val existing = state.army.firstOrNull { it.defId == order.defId }
            val unitDef = UnitCatalog.units[order.defId] ?: return@forEach
            if (existing != null) {
                val index = state.army.indexOf(existing)
                state.army[index] = existing.copy(
                    count = existing.count + order.count,
                    totalHp = existing.totalHp + order.count * unitDef.baseStats.hp
                )
            } else {
                state.army.add(
                    ArmyStack(
                        uid = randomId(),
                        defId = order.defId,
                        count = order.count,
                        totalHp = order.count * unitDef.baseStats.hp
                    )
                )
            }
            state.logs.add(0, "Recruitment completed: ${unitDef.name} x${order.count}")
        }
        state.recruitmentQueue.removeAll(ready.toSet())
        saveState()
    }

    private fun hasResources(cost: Map<ResourceType, Int>): Boolean {
        return cost.all { (resource, amount) -> (state.resources[resource] ?: 0f) >= amount }
    }

    private fun spendResources(cost: Map<ResourceType, Int>) {
        cost.forEach { (resource, amount) ->
            state.resources[resource] = (state.resources[resource] ?: 0f) - amount
        }
    }

    private fun heroCap(): Int {
        return 1 + state.buildings.count { it.defId == "hall_of_lords" } + state.buildings.count { it.defId == "dark_citadel" }
    }

    private fun heroCount(): Int {
        return state.army.filter { (UnitCatalog.units[it.defId]?.tier == UnitTier.HERO) }.sumOf { it.count }
    }

    private fun randomId(): String = Random.nextInt(100000, 999999).toString()
}
