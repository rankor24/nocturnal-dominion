import type { ArmyStack } from '../../types';
import { BattleEffects, createEffects } from './effects';
import { drainKills, queueStackLosses, StackVisual, StackVisualIndex } from './deaths';
import { Formation, stepFormations } from './formations';
import { emitVolleys, stepDots } from './simulation';
import { SpawnInput, spawnParticles } from './spawn';
import type { BattleParticle, Engagement, Team } from './types';

/** Milliseconds spent per simulation stage since the last `resetTiming()`. */
export interface SimTiming {
  kills: number;
  forms: number;
  dots: number;
  volleys: number;
}

/**
 * Everything that makes up the picture of one battle, minus drawing:
 * regiments, dots, the kill queue and the effects. The canvas and the stress runner
 * drive the same object, so what gets measured headless is what the screen runs.
 */
export class BattleSim {
  particles: BattleParticle[] = [];
  formations: Formation[] = [];
  stacks: StackVisualIndex = new Map();
  visuals: StackVisual[] = [];
  fx: BattleEffects = createEffects();
  readonly timing: SimTiming = { kills: 0, forms: 0, dots: 0, volleys: 0 };

  private pending = new Map<string, number>();
  private engaged = new Int32Array(0);
  private meleeHit = new Uint8Array(0);

  spawn(input: SpawnInput) {
    const spawned = spawnParticles(input);
    this.particles = spawned.particles;
    this.formations = spawned.formations;
    this.stacks = spawned.stacks;
    this.visuals = spawned.visuals;
    this.engaged = new Int32Array(spawned.formations.length).fill(-1);
    this.meleeHit = new Uint8Array(spawned.formations.length);
    this.pending.clear();
    this.fx = createEffects();
  }

  /** Top up the kill queue so the dots on screen match the resolver's counts. */
  queueLosses(playerArmy: ArmyStack[], enemyArmy: ArmyStack[]) {
    queueStackLosses(playerArmy, 'PLAYER', this.stacks, this.pending);
    queueStackLosses(enemyArmy, 'ENEMY', this.stacks, this.pending);
  }

  /** Which regiment marches on which, and who is taking melee hits this playback step. */
  setEngagements(engagements: Engagement[]) {
    this.engaged.fill(-1);
    this.meleeHit.fill(0);
    for (const e of engagements) {
      const a = this.stacks.get(e.attackerUid);
      const t = this.stacks.get(e.targetUid);
      if (!a || !t) continue;
      this.engaged[a.stackIndex] = t.stackIndex;
      if (e.kills > 0 && this.formations[a.stackIndex]?.role === 'MELEE') this.meleeHit[t.stackIndex] = 1;
    }
  }

  /**
   * One simulation step of `ms` battle-milliseconds. `killShare` is the share of each
   * stack's queued casualties to show this step (1 = all of them now).
   */
  step(ms: number, killShare: number, routingTeam: Team | null, onDeath: (victim: BattleParticle) => void) {
    const t = this.timing;
    let t0 = performance.now();
    drainKills(this.particles, this.stacks, this.formations, this.pending, this.meleeHit, killShare, onDeath);
    let t1 = performance.now(); t.kills += t1 - t0; t0 = t1;
    stepFormations(this.formations, this.engaged, routingTeam, ms);
    t1 = performance.now(); t.forms += t1 - t0; t0 = t1;
    stepDots(this.particles, this.formations, ms);
    t1 = performance.now(); t.dots += t1 - t0; t0 = t1;
    emitVolleys(this.formations, this.particles, this.visuals, this.engaged, this.fx, ms);
    t.volleys += performance.now() - t0;
  }

  resetTiming() {
    this.timing.kills = this.timing.forms = this.timing.dots = this.timing.volleys = 0;
  }

  aliveCount(): number {
    let alive = 0;
    for (let i = 0; i < this.visuals.length; i++) alive += this.visuals[i].alive;
    return alive;
  }
}
