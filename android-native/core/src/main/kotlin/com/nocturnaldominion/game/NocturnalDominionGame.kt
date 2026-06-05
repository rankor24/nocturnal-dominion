package com.nocturnaldominion.game

import com.badlogic.gdx.ApplicationAdapter
import com.badlogic.gdx.Gdx
import com.badlogic.gdx.InputAdapter
import com.badlogic.gdx.graphics.g2d.GlyphLayout
import com.badlogic.gdx.graphics.Pixmap
import com.badlogic.gdx.graphics.Color
import com.badlogic.gdx.graphics.GL20
import com.badlogic.gdx.graphics.OrthographicCamera
import com.badlogic.gdx.graphics.g2d.BitmapFont
import com.badlogic.gdx.graphics.g2d.SpriteBatch
import com.badlogic.gdx.graphics.Texture
import com.badlogic.gdx.math.Rectangle
import com.nocturnaldominion.battle.BattleParticle
import com.nocturnaldominion.battle.BattleScenario
import com.nocturnaldominion.battle.BattleScenarioFactory
import com.nocturnaldominion.battle.BattleSide
import com.nocturnaldominion.battle.CombatRole
import com.nocturnaldominion.battle.PressureBattleSimulator
import com.nocturnaldominion.domain.ActiveBuilding
import com.nocturnaldominion.domain.ArmyStack
import com.nocturnaldominion.domain.BuildingCatalog
import com.nocturnaldominion.domain.GameTab
import com.nocturnaldominion.domain.ResourceType
import com.nocturnaldominion.domain.TechCatalog
import com.nocturnaldominion.domain.UnitCatalog
import com.nocturnaldominion.domain.UnitSpecial
import kotlin.random.Random

private enum class BattleDetailPreset(
    val label: String,
    val maxVisiblePerSide: Int,
    val unitScale: Int
) {
    LOW("Low", maxVisiblePerSide = 700, unitScale = 400),
    MEDIUM("Medium", maxVisiblePerSide = 1600, unitScale = 150),
    HIGH("High", maxVisiblePerSide = 3000, unitScale = 80),
    ULTRA("Ultra", maxVisiblePerSide = 5000, unitScale = 50),
    EXTREME("Extreme", maxVisiblePerSide = 9300, unitScale = 20),
    S25_STRESS("S25 Stress", maxVisiblePerSide = 12000, unitScale = 15),
    MAX_24K("24K Max", maxVisiblePerSide = 12000, unitScale = 12)
}

class NocturnalDominionGame : ApplicationAdapter() {
    private lateinit var batch: SpriteBatch
    private lateinit var font: BitmapFont
    private lateinit var smallFont: BitmapFont
    private lateinit var particleTexture: Texture
    private lateinit var camera: OrthographicCamera
    private lateinit var simulator: PressureBattleSimulator
    private lateinit var pixelTexture: Texture
    private val layout = GlyphLayout()
    private val particles = mutableListOf<BattleParticle>()
    private var detailPreset = BattleDetailPreset.MEDIUM
    private var elapsed = 0f
    private var fpsAccumulated = 0f
    private var fpsSamples = 0
    private var minFps = Float.MAX_VALUE
    private var maxFps = 0f
    private var scenario: BattleScenario = BattleScenarioFactory.defaultScenario()
    private lateinit var engine: NativeGameEngine
    private val tabBounds = mutableMapOf<GameTab, Rectangle>()
    private val actionBounds = mutableMapOf<String, Rectangle>()

    override fun create() {
        batch = SpriteBatch()
        font = BitmapFont().apply {
            color = Color(0.78f, 0.78f, 0.78f, 1f)
            data.setScale(2.2f)
        }
        smallFont = BitmapFont().apply {
            color = Color(0.86f, 0.84f, 0.84f, 1f)
            data.setScale(1.4f)
        }
        particleTexture = createParticleTexture()
        pixelTexture = createPixelTexture()
        camera = OrthographicCamera()
        engine = NativeGameEngine()
        simulator = PressureBattleSimulator(width = Gdx.graphics.width.toFloat(), height = Gdx.graphics.height.toFloat())
        Gdx.input.inputProcessor = object : InputAdapter() {
            override fun touchDown(screenX: Int, screenY: Int, pointer: Int, button: Int): Boolean {
                handleTouch(screenX.toFloat(), Gdx.graphics.height - screenY.toFloat())
                return true
            }
        }
        resize(Gdx.graphics.width, Gdx.graphics.height)
        seedBattle()
    }

    override fun render() {
        val deltaTime = Gdx.graphics.deltaTime
        engine.tick(deltaTime)
        if (engine.state.selectedTab == GameTab.BATTLE) {
            val delta = (deltaTime * 60f).coerceIn(0.25f, 2.5f)
            elapsed += deltaTime
            trackFps()
            simulator.step(particles, delta)
        }

        Gdx.gl.glClearColor(0.015f, 0.012f, 0.012f, 1f)
        Gdx.gl.glClear(GL20.GL_COLOR_BUFFER_BIT)

        batch.projectionMatrix = camera.combined
        batch.begin()
        actionBounds.clear()
        drawTopBar()
        drawTabs()
        when (engine.state.selectedTab) {
            GameTab.LAIR -> drawLairTab()
            GameTab.TECH -> drawTechTab()
            GameTab.ARMY -> drawArmyTab()
            GameTab.COURT -> drawCourtTab()
            GameTab.MAP -> drawMapTab()
            GameTab.BATTLE -> drawBattleTab()
        }
        batch.end()
    }

    override fun resize(width: Int, height: Int) {
        if (!::camera.isInitialized || !::simulator.isInitialized) return
        val worldWidth = width.toFloat()
        val worldHeight = height.toFloat()
        camera.setToOrtho(false, worldWidth, worldHeight)
        camera.update()
        simulator.resize(worldWidth, worldHeight)

        if (particles.isNotEmpty()) {
            particles.clear()
            seedBattle()
        }
    }

    override fun dispose() {
        batch.dispose()
        font.dispose()
        smallFont.dispose()
        particleTexture.dispose()
        pixelTexture.dispose()
    }

    private fun seedBattle() {
        val rng = Random(42)
        var id = 0
        particles.clear()
        seedArmySide(scenario.playerArmy, BattleSide.PLAYER, rng, id).also { id = it }
        seedArmySide(scenario.enemyArmy, BattleSide.ENEMY, rng, id)
    }

    private fun seedArmySide(army: List<ArmyStack>, side: BattleSide, rng: Random, startId: Int): Int {
        val sideTotal = army.sumOf { it.count }.coerceAtLeast(1)
        val visualScale = if (sideTotal > detailPreset.maxVisiblePerSide) {
            detailPreset.maxVisiblePerSide.toFloat() / sideTotal.toFloat()
        } else {
            1f
        }

        var id = startId
        army.forEachIndexed { index, stack ->
            val def = UnitCatalog.units[stack.defId] ?: return@forEachIndexed
            val stats = BattleScenarioFactory.calculateStackStats(stack, army)
            val visualCount = kotlin.math.ceil(stack.count * visualScale).toInt().coerceAtLeast(1)
            val laneX = formationX(index, army.size, side, rng)
            val laneY = formationY(side, def, rng)
            repeat(visualCount) {
                val x = laneX + rng.nextFloat() * 120f - 60f
                val y = laneY + rng.nextFloat() * stackDepth(def, visualCount) - stackDepth(def, visualCount) / 2f
                particles += BattleParticle(
                    id = id++,
                    stackId = stack.uid,
                    defId = stack.defId,
                    side = side,
                    x = x.coerceIn(24f, Gdx.graphics.width - 24f),
                    y = y.coerceIn(24f, Gdx.graphics.height - 24f),
                    homeX = x.coerceIn(24f, Gdx.graphics.width - 24f),
                    homeY = y.coerceIn(24f, Gdx.graphics.height - 24f),
                    radius = radiusFor(def),
                    role = roleFor(def.id),
                    flying = def.special == UnitSpecial.FLYING || def.id.contains("dragon") || def.id == "spectre" || def.id == "banshee",
                    range = rangeFor(def.id),
                    cooldown = rng.nextFloat() * 100f,
                    maxCooldown = 100f + rng.nextFloat() * 50f,
                    speedFactor = speedFactorFor(stats.effectiveSpeed),
                    maxSpeed = maxSpeedFor(stats.effectiveSpeed, def)
                )
            }
        }
        return id
    }

    private fun cycleDetailPreset() {
        val presets = BattleDetailPreset.entries
        detailPreset = presets[(detailPreset.ordinal + 1) % presets.size]
        particles.clear()
        elapsed = 0f
        fpsAccumulated = 0f
        fpsSamples = 0
        minFps = Float.MAX_VALUE
        maxFps = 0f
        seedBattle()
    }

    private fun handleTouch(screenX: Float, screenY: Float) {
        val hitTab = tabBounds.entries.firstOrNull { it.value.contains(screenX, screenY) }?.key
        if (hitTab != null) {
            engine.state.selectedTab = hitTab
            engine.saveState()
            if (hitTab == GameTab.BATTLE && particles.isEmpty()) {
                seedBattle()
            }
            return
        }

        val hitAction = actionBounds.entries.firstOrNull { it.value.contains(screenX, screenY) }?.key
        if (hitAction != null) {
            handleAction(hitAction)
            return
        }

        if (engine.state.selectedTab == GameTab.BATTLE) {
            cycleDetailPreset()
        }
    }

    private fun drawTopBar() {
        fillRect(0f, Gdx.graphics.height - 116f, Gdx.graphics.width.toFloat(), 116f, Color(0.08f, 0.05f, 0.06f, 1f))
        font.draw(batch, "Nocturnal Dominion // Android Native", 28f, Gdx.graphics.height - 24f)
        smallFont.draw(batch, engine.state.playerName, 28f, Gdx.graphics.height - 58f)
        smallFont.draw(batch, "Real app relocation in progress. Battle is now one tab, not the whole app.", 28f, Gdx.graphics.height - 86f)

        val trackedResources = listOf(
            ResourceType.BLOOD,
            ResourceType.SOULS,
            ResourceType.BONE,
            ResourceType.INFLUENCE,
            ResourceType.SLAVES,
            ResourceType.GOLD
        )
        trackedResources.forEachIndexed { index, resource ->
            val x = 620f + index * 205f
            val y = Gdx.graphics.height - 38f
            smallFont.draw(batch, "${resource.name.pretty()}: ${(engine.state.resources[resource] ?: 0f).toInt().toLocale()}", x, y)
        }
    }

    private fun drawTabs() {
        tabBounds.clear()
        val tabs = GameTab.entries
        val startX = 24f
        val topY = Gdx.graphics.height - 164f
        val width = 180f
        val height = 46f
        tabs.forEachIndexed { index, tab ->
            val x = startX + index * (width + 12f)
            val active = engine.state.selectedTab == tab
            fillRect(x, topY, width, height, if (active) Color(0.34f, 0.06f, 0.1f, 1f) else Color(0.12f, 0.1f, 0.11f, 1f))
            smallFont.draw(batch, tab.label.uppercase(), x + 20f, topY + 30f)
            tabBounds[tab] = Rectangle(x, topY, width, height)
        }
    }

    private fun drawLairTab() {
        drawPanelTitle("Lair")
        smallFont.draw(batch, "Your economy, core structures, and passive power sit here.", 40f, Gdx.graphics.height - 222f)
        val buildings = engine.state.buildings
        buildings.forEachIndexed { index, building ->
            drawBuildingCard(building, index)
        }
        val buildable = listOf("blood_font", "graveyard", "shadow_market")
        buildable.forEachIndexed { index, defId ->
            val def = BuildingCatalog.definitions[defId] ?: return@forEachIndexed
            drawActionButton("build:$defId", "Build ${def.name}", 1100f, Gdx.graphics.height - 250f - index * 60f, 340f, 42f)
        }
    }

    private fun drawBuildingCard(building: ActiveBuilding, index: Int) {
        val def = BuildingCatalog.definitions[building.defId] ?: return
        val column = index % 2
        val row = index / 2
        val x = 40f + column * 760f
        val y = Gdx.graphics.height - 310f - row * 170f
        fillRect(x, y, 700f, 136f, Color(0.08f, 0.08f, 0.09f, 0.96f))
        font.draw(batch, def.name, x + 18f, y + 108f)
        smallFont.draw(batch, "${def.chain}  |  Level ${building.level}  |  Slaves ${building.slaves}", x + 18f, y + 76f)
        val ioLine = buildString {
            if (def.outputs.isNotEmpty()) append("Output: ${def.outputs.entries.joinToString { "${it.key.name.pretty()} ${it.value.toCleanFloat()}/s" }}")
            if (def.inputs.isNotEmpty()) {
                if (isNotEmpty()) append("   ")
                append("Input: ${def.inputs.entries.joinToString { "${it.key.name.pretty()} ${it.value.toCleanFloat()}/s" }}")
            }
        }
        smallFont.draw(batch, ioLine, x + 18f, y + 46f)
        smallFont.draw(batch, def.description, x + 18f, y + 20f)
    }

    private fun drawTechTab() {
        drawPanelTitle("Tech")
        val activeResearch = engine.state.activeResearch
        smallFont.draw(batch, if (activeResearch != null) "Researching ${activeResearch.techId.pretty()}..." else "Tap a tech row button to begin research.", 40f, Gdx.graphics.height - 222f)
        TechCatalog.definitions.forEachIndexed { index, tech ->
            val x = 40f
            val y = Gdx.graphics.height - 290f - index * 92f
            val unlocked = engine.state.researchedTechs.contains(tech.id)
            fillRect(x, y, 1460f, 74f, if (unlocked) Color(0.08f, 0.15f, 0.1f, 0.95f) else Color(0.08f, 0.08f, 0.09f, 0.95f))
            font.draw(batch, tech.name, x + 16f, y + 54f)
            smallFont.draw(batch, tech.description, x + 16f, y + 28f)
            smallFont.draw(batch, if (unlocked) "Unlocked" else "Requires: ${tech.requires.joinToString().ifBlank { "none" }}", x + 840f, y + 46f)
            if (!unlocked) {
                drawActionButton("research:${tech.id}", "Research", x + 1260f, y + 18f, 160f, 34f)
            }
        }
    }

    private fun drawArmyTab() {
        drawPanelTitle("Army")
        val totalArmy = engine.state.army.sumOf { it.count }
        val heroCap = 4
        smallFont.draw(batch, "Fielded force: ${totalArmy.toLocale()} units  |  Hero cap: $heroCap", 40f, Gdx.graphics.height - 222f)
        engine.state.army.forEachIndexed { index, stack ->
            val def = UnitCatalog.units[stack.defId] ?: return@forEachIndexed
            val x = 40f
            val y = Gdx.graphics.height - 290f - index * 82f
            fillRect(x, y, 1460f, 64f, Color(0.08f, 0.08f, 0.09f, 0.96f))
            font.draw(batch, def.name, x + 16f, y + 48f)
            smallFont.draw(batch, "${def.tier.name.pretty()}  |  ${def.kind.name.pretty()}  |  Damage ${def.baseStats.damage.toInt()}  HP ${def.baseStats.hp.toInt()}  Def ${def.baseStats.defense.toInt()}  Speed ${def.baseStats.speed.toInt()}", x + 16f, y + 24f)
            smallFont.draw(batch, stack.count.toLocale(), x + 1260f, y + 40f)
        }
        val recruitables = listOf("zombie", "skeleton_warrior", "spectre", "sellsword")
        recruitables.forEachIndexed { index, defId ->
            val def = UnitCatalog.units[defId] ?: return@forEachIndexed
            drawActionButton("recruit:$defId", "Recruit ${def.name}", 1040f, Gdx.graphics.height - 250f - index * 50f, 420f, 36f)
        }
        if (engine.state.recruitmentQueue.isNotEmpty()) {
            smallFont.draw(batch, "Queue: ${engine.state.recruitmentQueue.joinToString { "${it.defId.pretty()} x${it.count}" }}", 40f, 42f)
        }
    }

    private fun drawCourtTab() {
        drawPanelTitle("Court")
        fillRect(40f, Gdx.graphics.height - 430f, 1460f, 220f, Color(0.08f, 0.08f, 0.09f, 0.96f))
        font.draw(batch, "Political shell", 58f, Gdx.graphics.height - 252f)
        smallFont.draw(batch, "Next real port here is factionStore: relations, intrigue actions, vampire houses, and tribute logic.", 58f, Gdx.graphics.height - 292f)
        smallFont.draw(batch, "Current logs already prove native actions are happening below.", 58f, Gdx.graphics.height - 332f)
        engine.state.logs.take(4).forEachIndexed { index, line ->
            smallFont.draw(batch, "• $line", 78f, Gdx.graphics.height - 376f - index * 26f)
        }
    }

    private fun drawMapTab() {
        drawPanelTitle("Map")
        fillRect(40f, Gdx.graphics.height - 520f, 1460f, 320f, Color(0.05f, 0.07f, 0.08f, 0.96f))
        font.draw(batch, "Territory layer", 58f, Gdx.graphics.height - 252f)
        smallFont.draw(batch, "The next direct port is territoryStore: claim radius, scouting, ownership, and battle entry from sites.", 58f, Gdx.graphics.height - 292f)
        smallFont.draw(batch, "For now this screen is reserved space for the offline native world layer.", 58f, Gdx.graphics.height - 332f)
    }

    private fun drawBattleTab() {
        particles.forEach { particle ->
            batch.color = when (particle.side) {
                BattleSide.PLAYER -> Color(0.75f, 0.05f, 0.08f, 1f)
                BattleSide.ENEMY -> Color(0.72f, 0.72f, 0.78f, 1f)
            }
            val size = particle.radius * 2f
            batch.draw(particleTexture, particle.x - particle.radius, particle.y - particle.radius, size, size)
        }
        batch.color = Color.WHITE
        drawPanelTitle("Battle")
        smallFont.draw(batch, "Scenario: ${scenario.name}  |  Detail: ${detailPreset.label}  |  Particles: ${particles.size}", 40f, Gdx.graphics.height - 222f)
        smallFont.draw(batch, "FPS ${Gdx.graphics.framesPerSecond}  Avg ${averageFps().toDisplay()}  Min ${minMeasuredFps().toDisplay()}  Max ${maxFps.toDisplay()}", 40f, Gdx.graphics.height - 252f)
        smallFont.draw(batch, "Simulated army ${estimatedRealArmy().toLocale()}  |  1 dot ~= ${detailPreset.unitScale} units  |  Tap empty battle area to cycle detail", 40f, Gdx.graphics.height - 282f)
    }

    private fun drawPanelTitle(title: String) {
        font.draw(batch, title, 40f, Gdx.graphics.height - 186f)
    }

    private fun drawActionButton(key: String, label: String, x: Float, y: Float, width: Float, height: Float) {
        fillRect(x, y, width, height, Color(0.24f, 0.05f, 0.08f, 0.95f))
        smallFont.draw(batch, label, x + 12f, y + height - 12f)
        actionBounds[key] = Rectangle(x, y, width, height)
    }

    private fun handleAction(key: String) {
        val parts = key.split(':', limit = 2)
        val message = when (parts.firstOrNull()) {
            "build" -> engine.build(parts[1])
            "research" -> engine.startResearch(parts[1])
            "recruit" -> engine.recruit(parts[1])
            else -> null
        }
        if (message != null) {
            engine.state.logs.add(0, message)
            engine.saveState()
        }
    }

    private fun fillRect(x: Float, y: Float, width: Float, height: Float, color: Color) {
        batch.color = color
        batch.draw(pixelTexture, x, y, width, height)
        batch.color = Color.WHITE
    }

    private fun trackFps() {
        val fps = Gdx.graphics.framesPerSecond.toFloat()
        if (fps <= 0f) return
        fpsAccumulated += fps
        fpsSamples += 1
        if (fps < minFps) minFps = fps
        if (fps > maxFps) maxFps = fps
    }

    private fun averageFps(): Float {
        return if (fpsSamples == 0) 0f else fpsAccumulated / fpsSamples
    }

    private fun minMeasuredFps(): Float {
        return if (minFps == Float.MAX_VALUE) 0f else minFps
    }

    private fun estimatedRealArmy(): Int {
        return scenario.playerArmy.sumOf { it.count } + scenario.enemyArmy.sumOf { it.count }
    }

    private fun Int.toLocale(): String {
        return "%,d".format(this)
    }

    private fun Float.toDisplay(): String {
        return "%.1f".format(this)
    }

    private fun createParticleTexture(): Texture {
        val pixmap = Pixmap(8, 8, Pixmap.Format.RGBA8888)
        pixmap.setColor(Color.WHITE)
        pixmap.fillCircle(4, 4, 4)
        val texture = Texture(pixmap)
        pixmap.dispose()
        return texture
    }

    private fun createPixelTexture(): Texture {
        val pixmap = Pixmap(1, 1, Pixmap.Format.RGBA8888)
        pixmap.setColor(Color.WHITE)
        pixmap.fill()
        val texture = Texture(pixmap)
        pixmap.dispose()
        return texture
    }

    private fun roleFor(defId: String): CombatRole {
        val rangedIds = listOf("crossbowman", "heavy_arbalest", "bombard_cannon", "vampire_hunter", "skeleton_archer", "marksman")
        val magicIds = listOf("lich", "ancient_lich", "cultist_warlock", "battle_priest", "witch_hunter", "seraphim")
        return when {
            rangedIds.any { defId.contains(it) } -> CombatRole.RANGED
            magicIds.any { defId.contains(it) } -> CombatRole.MAGIC
            else -> CombatRole.MELEE
        }
    }

    private fun radiusFor(def: com.nocturnaldominion.domain.UnitDef): Float {
        return when {
            def.baseStats.hp >= 900f -> 3.2f
            def.baseStats.hp >= 120f -> 2.5f
            def.tier == com.nocturnaldominion.domain.UnitTier.ELITE -> 2.1f
            else -> 1.7f
        }
    }

    private fun rangeFor(defId: String): Float {
        return when {
            defId.contains("dragon") -> 180f
            roleFor(defId) == CombatRole.RANGED -> 300f
            roleFor(defId) == CombatRole.MAGIC -> 250f
            else -> 20f
        }
    }

    private fun speedFactorFor(effectiveSpeed: Float): Float {
        return (effectiveSpeed * 0.0105f).coerceIn(0.026f, 0.095f)
    }

    private fun maxSpeedFor(effectiveSpeed: Float, def: com.nocturnaldominion.domain.UnitDef): Float {
        val base = 0.65f + effectiveSpeed * 0.18f
        val heavyPenalty = if (def.baseStats.hp >= 120f) 0.22f else 0f
        return (base - heavyPenalty).coerceIn(1.0f, 2.6f)
    }

    private fun formationX(index: Int, size: Int, side: BattleSide, rng: Random): Float {
        val normalized = if (size <= 1) 0.5f else index.toFloat() / (size - 1).toFloat()
        val base = Gdx.graphics.width * (0.12f + normalized * 0.76f)
        val nudge = if (side == BattleSide.PLAYER) rng.nextFloat() * 12f else rng.nextFloat() * 16f
        return base + nudge - 8f
    }

    private fun formationY(side: BattleSide, def: com.nocturnaldominion.domain.UnitDef, rng: Random): Float {
        val frontBias = when {
            def.baseStats.hp >= 120f -> 0.03f
            roleFor(def.id) == CombatRole.MAGIC -> -0.04f
            roleFor(def.id) == CombatRole.RANGED -> -0.06f
            else -> 0f
        }
        val band = if (side == BattleSide.PLAYER) 0.72f + frontBias else 0.28f - frontBias
        return Gdx.graphics.height * band + (rng.nextFloat() * 24f - 12f)
    }

    private fun stackDepth(def: com.nocturnaldominion.domain.UnitDef, visualCount: Int): Float {
        val base = when (roleFor(def.id)) {
            CombatRole.MELEE -> 96f
            CombatRole.RANGED -> 72f
            CombatRole.MAGIC -> 60f
        }
        val densityBonus = (visualCount / 180f).coerceAtMost(42f)
        return base + densityBonus
    }

    private fun readableName(stack: ArmyStack): String {
        val name = UnitCatalog.units[stack.defId]?.name ?: stack.defId
        return "$name x${stack.count.toLocale()}"
    }

    private fun String.pretty(): String {
        return lowercase().split('_').joinToString(" ") { it.replaceFirstChar(Char::titlecase) }
    }

    private fun Float.toCleanFloat(): String {
        return if (this % 1f == 0f) toInt().toString() else "%.1f".format(this)
    }
}
