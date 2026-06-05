package com.nocturnaldominion.battle

enum class BattleSide {
    PLAYER,
    ENEMY
}

enum class CombatRole {
    MELEE,
    RANGED,
    MAGIC
}

data class BattleParticle(
    val id: Int,
    val stackId: String,
    val defId: String,
    val side: BattleSide,
    var x: Float,
    var y: Float,
    val homeX: Float,
    val homeY: Float,
    var vx: Float = 0f,
    var vy: Float = 0f,
    val radius: Float,
    val role: CombatRole,
    val flying: Boolean,
    val range: Float = 20f,
    var cooldown: Float = 0f,
    val maxCooldown: Float = 120f,
    val speedFactor: Float,
    val maxSpeed: Float,
    var dead: Boolean = false
)

data class PressureCell(
    var player: Int = 0,
    var enemy: Int = 0,
    var playerVx: Float = 0f,
    var playerVy: Float = 0f,
    var enemyVx: Float = 0f,
    var enemyVy: Float = 0f
)
