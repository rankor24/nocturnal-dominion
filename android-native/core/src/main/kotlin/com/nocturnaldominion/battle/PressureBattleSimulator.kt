package com.nocturnaldominion.battle

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

class PressureBattleSimulator(
    private var width: Float,
    private var height: Float,
    private val gridSize: Float = 50f
) {
    private val sameSidePressure = 0.55f
    private val crossSidePressure = 0.035f
    private val maxNeighborChecks = 18
    private val contestedGap = 28f
    private val contactDepth = 42f
    private val flankReach = 2
    private val frontSearchColumns = 3

    fun resize(width: Float, height: Float) {
        this.width = width
        this.height = height
    }

    fun step(particles: MutableList<BattleParticle>, delta: Float) {
        val active = particles.filterNot { it.dead }
        if (active.isEmpty()) return

        val grid = HashMap<Pair<Int, Int>, MutableList<BattleParticle>>()
        val pressure = HashMap<Pair<Int, Int>, PressureCell>()
        val playerFrontByColumn = HashMap<Int, Float>()
        val enemyFrontByColumn = HashMap<Int, Float>()

        active.forEach { particle ->
            val key = gridKey(particle.x, particle.y)
            grid.getOrPut(key) { mutableListOf() }.add(particle)
            val cell = pressure.getOrPut(key) { PressureCell() }

            if (particle.side == BattleSide.PLAYER) {
                playerFrontByColumn[key.first] = min(playerFrontByColumn[key.first] ?: height, particle.y)
                cell.player += 1
                cell.playerVx += particle.vx
                cell.playerVy += particle.vy
            } else {
                enemyFrontByColumn[key.first] = max(enemyFrontByColumn[key.first] ?: 0f, particle.y)
                cell.enemy += 1
                cell.enemyVx += particle.vx
                cell.enemyVy += particle.vy
            }
        }

        pressure.values.forEach { cell ->
            if (cell.player > 0) {
                cell.playerVx /= cell.player
                cell.playerVy /= cell.player
            }
            if (cell.enemy > 0) {
                cell.enemyVx /= cell.enemy
                cell.enemyVy /= cell.enemy
            }
        }

        active.forEach { particle ->
            val key = gridKey(particle.x, particle.y)
            val ownCell = pressure[key] ?: return@forEach
            val front = frontStateForColumn(
                side = particle.side,
                column = key.first,
                playerFrontByColumn = playerFrontByColumn,
                enemyFrontByColumn = enemyFrontByColumn
            )

            applyFieldMotion(
                particle = particle,
                key = key,
                ownCell = ownCell,
                pressure = pressure,
                front = front,
                delta = delta
            )
            applySeparation(particle, grid[key].orEmpty())
            applyMovementBounds(particle, delta)
        }
    }

    private fun applyFieldMotion(
        particle: BattleParticle,
        key: Pair<Int, Int>,
        ownCell: PressureCell,
        pressure: Map<Pair<Int, Int>, PressureCell>,
        front: FrontState,
        delta: Float
    ) {
        val forwardDir = if (particle.side == BattleSide.PLAYER) -1f else 1f
        val gx = key.first
        val gy = key.second

        val friendlyCount = if (particle.side == BattleSide.PLAYER) ownCell.player else ownCell.enemy
        val enemyCount = if (particle.side == BattleSide.PLAYER) ownCell.enemy else ownCell.player
        val frontCell = pressure[gx to gy + forwardDir.toInt()]
        val rearCell = pressure[gx to gy - forwardDir.toInt()]
        val frontEnemy = if (particle.side == BattleSide.PLAYER) frontCell?.enemy ?: 0 else frontCell?.player ?: 0
        val rearFriendly = if (particle.side == BattleSide.PLAYER) rearCell?.player ?: 0 else rearCell?.enemy ?: 0

        val columnPullX = ((front.targetX - particle.x) / gridSize).coerceIn(-1.5f, 1.5f)
        val columnPullY = ((front.targetY - particle.y) / gridSize).coerceIn(-2.0f, 2.0f)

        val localPressure = min(3f, (friendlyCount + rearFriendly * 0.75f) / max(1f, frontEnemy + enemyCount * 0.35f))
        val resistance = min(2.4f, (frontEnemy + enemyCount * 0.5f) / max(1f, friendlyCount.toFloat()))
        val breakthrough = max(0f, localPressure - resistance)
        val flankBias = flankBiasForColumn(particle.side, gx, gy, pressure)

        when (front.phase) {
            FrontPhase.OPEN_GAP -> {
                val marchStrength = 0.050f + front.gapRatio * 0.040f
                particle.vy += (columnPullY * particle.speedFactor * 0.50f + forwardDir * marchStrength) * delta
                particle.vx += (columnPullX * particle.speedFactor * 0.35f + flankBias * particle.speedFactor * 0.18f) * delta
            }
            FrontPhase.CONTESTED -> {
                val compression = (1f - front.gapRatio).coerceIn(0f, 1f)
                val contactPush = 0.020f + localPressure * 0.010f
                particle.vy += forwardDir * contactPush * delta
                particle.vy -= forwardDir * resistance * 0.016f * delta
                particle.vx += flankBias * particle.speedFactor * (0.22f + compression * 0.20f) * delta
                particle.vx += columnPullX * particle.speedFactor * 0.12f * delta

                if (particle.role != CombatRole.MELEE && front.distance < particle.range) {
                    particle.vy -= forwardDir * particle.speedFactor * 0.10f * delta
                }
            }
            FrontPhase.BREAKTHROUGH -> {
                particle.vy += forwardDir * (0.030f + breakthrough * 0.020f) * delta
                particle.vx += (columnPullX * particle.speedFactor * 0.25f + flankBias * particle.speedFactor * 0.25f) * delta
            }
        }

        val cohesionFlowX = if (particle.side == BattleSide.PLAYER) ownCell.playerVx else ownCell.enemyVx
        val cohesionFlowY = if (particle.side == BattleSide.PLAYER) ownCell.playerVy else ownCell.enemyVy
        particle.vx += (cohesionFlowX - particle.vx) * 0.015f * delta
        particle.vy += (cohesionFlowY - particle.vy) * 0.015f * delta
    }

    private fun flankBiasForColumn(
        side: BattleSide,
        gx: Int,
        gy: Int,
        pressure: Map<Pair<Int, Int>, PressureCell>
    ): Float {
        var bias = 0f
        for (offset in 1..flankReach) {
            val left = pressure[gx - offset to gy]
            val right = pressure[gx + offset to gy]
            val leftEnemy = if (side == BattleSide.PLAYER) left?.enemy ?: 0 else left?.player ?: 0
            val rightEnemy = if (side == BattleSide.PLAYER) right?.enemy ?: 0 else right?.player ?: 0
            val leftFriendly = if (side == BattleSide.PLAYER) left?.player ?: 0 else left?.enemy ?: 0
            val rightFriendly = if (side == BattleSide.PLAYER) right?.player ?: 0 else right?.enemy ?: 0
            bias += ((leftEnemy - rightEnemy) + (rightFriendly - leftFriendly)) * (0.05f / offset.toFloat())
        }
        return bias.coerceIn(-1.25f, 1.25f)
    }

    private fun applySeparation(particle: BattleParticle, neighbors: List<BattleParticle>) {
        var checked = 0
        neighbors.forEach { other ->
            if (other === particle || particle.flying != other.flying) return@forEach
            if (checked >= maxNeighborChecks) return@forEach
            checked += 1

            val dx = particle.x - other.x
            val dy = particle.y - other.y
            val distSq = dx * dx + dy * dy
            val sameSide = particle.side == other.side
            val minSep = if (sameSide) {
                particle.radius + other.radius + 1.2f
            } else {
                (particle.radius + other.radius) * 0.40f
            }

            if (distSq in 0.001f..(minSep * minSep)) {
                val dist = sqrt(distSq)
                val force = (minSep - dist) * if (sameSide) sameSidePressure else crossSidePressure
                particle.vx += (dx / dist) * force
                particle.vy += (dy / dist) * force
            }
        }
    }

    private fun applyMovementBounds(particle: BattleParticle, delta: Float) {
        val margin = 12f
        val edgePush = 0.08f * delta

        if (particle.x < margin) particle.vx += (margin - particle.x) * edgePush
        if (particle.x > width - margin) particle.vx -= (particle.x - (width - margin)) * edgePush
        if (particle.y < margin) particle.vy += (margin - particle.y) * edgePush
        if (particle.y > height - margin) particle.vy -= (particle.y - (height - margin)) * edgePush

        particle.vx *= 0.90f
        particle.vy *= 0.90f
        clampVelocity(particle)
        particle.x = (particle.x + particle.vx * delta).coerceIn(margin, width - margin)
        particle.y = (particle.y + particle.vy * delta).coerceIn(margin, height - margin)
    }

    private fun clampVelocity(particle: BattleParticle) {
        val speedSq = particle.vx * particle.vx + particle.vy * particle.vy
        val maxVel = max(2f, particle.speedFactor * 15f)
        if (speedSq <= maxVel * maxVel) return

        val speed = sqrt(speedSq)
        particle.vx = particle.vx / speed * maxVel
        particle.vy = particle.vy / speed * maxVel
    }

    private fun frontStateForColumn(
        side: BattleSide,
        column: Int,
        playerFrontByColumn: Map<Int, Float>,
        enemyFrontByColumn: Map<Int, Float>
    ): FrontState {
        var targetColumn = column
        var playerFront = playerFrontByColumn[column]
        var enemyFront = enemyFrontByColumn[column]

        if (playerFront == null || enemyFront == null) {
            for (offset in 1..frontSearchColumns) {
                val left = column - offset
                val right = column + offset
                if (playerFront == null) playerFront = playerFrontByColumn[left] ?: playerFrontByColumn[right]
                if (enemyFront == null) enemyFront = enemyFrontByColumn[left] ?: enemyFrontByColumn[right]
                if (playerFront != null || enemyFront != null) {
                    targetColumn = if (playerFrontByColumn.containsKey(left) || enemyFrontByColumn.containsKey(left)) left else right
                }
                if (playerFront != null && enemyFront != null) break
            }
        }

        val fallbackPlayerFront = height * 0.72f
        val fallbackEnemyFront = height * 0.28f
        val pFront = playerFront ?: fallbackPlayerFront
        val eFront = enemyFront ?: fallbackEnemyFront
        val gap = pFront - eFront
        val phase = when {
            gap > contestedGap -> FrontPhase.OPEN_GAP
            gap > -contactDepth -> FrontPhase.CONTESTED
            else -> FrontPhase.BREAKTHROUGH
        }
        val targetY = if (side == BattleSide.PLAYER) eFront else pFront
        val gapRatio = (abs(gap) / max(contestedGap, contactDepth).toFloat()).coerceIn(0f, 1f)
        return FrontState(
            phase = phase,
            targetX = targetColumn * gridSize + gridSize * 0.5f,
            targetY = targetY,
            distance = gap,
            gapRatio = gapRatio
        )
    }

    private fun gridKey(x: Float, y: Float): Pair<Int, Int> {
        return (x / gridSize).toInt() to (y / gridSize).toInt()
    }
}

private enum class FrontPhase {
    OPEN_GAP,
    CONTESTED,
    BREAKTHROUGH
}

private data class FrontState(
    val phase: FrontPhase,
    val targetX: Float,
    val targetY: Float,
    val distance: Float,
    val gapRatio: Float
)
