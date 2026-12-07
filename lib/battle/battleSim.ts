import type { ArmyStack } from '../../types';
import { BattleEffects, createEffects, impactBlood, impactDust, projectilePosition, SHELL } from './effects';
import { drainKills, killDot, occupiedSlotNear, queueStackLosses, StackVisual, StackVisualIndex } from './deaths';
import { Formation, slotPosition, stepFormations } from './formations';
import { Crowd } from './crowd';
import { emitVolleys, KILLS_PER_ARROW, KILLS_PER_SHELL } from './simulation';
import { SpawnInput, spawnParticles } from './spawn';
import type { BattleParticle, Engagement, Team } from './types';
import { FX_V2 } from './fxLook';
import { FIELD_DEPTH_M } from './movement';
import { stepShow } from './show/direct';
import { createShow } from './show/state';

/** Milliseconds spent per simulation stage since the last `resetTiming()`. */
export interface SimTiming {
  kills: number;
  forms: number;
  dots: number;
  volleys: number;
}

const point = { x: 0, y: 0 };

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
  /** Every soldier's own movement: fights one on one at the contact line, sways on the march. */
  readonly crowd = new Crowd();
  /**
   * Off when a LiveBattle (lib/battle/live.ts) moves the regiments in its own fixed ticks, so the fight does not
   * depend on the frame rate. Turned back on after it ends, so a routed host can run.
   */
  driveFormations = true;

  private pending = new Map<string, number>();
  private engaged = new Int32Array(0);
  private meleeHit = new Uint8Array(0);
  /** Arrows in the air per target regiment. */
  private inbound = new Int32Array(0);
  private reserved = new Int32Array(0);
  private held = { ti: -1, n: 0 };

  /** `maxProjectiles` caps arrows in the air (the quality tier's effect budget). */
  spawn(input: SpawnInput, maxProjectiles = 700) {
    const spawned = spawnParticles(input);
    this.particles = spawned.particles;
    this.formations = spawned.formations;
    this.stacks = spawned.stacks;
    this.visuals = spawned.visuals;
    this.engaged = new Int32Array(spawned.formations.length).fill(-1);
    this.meleeHit = new Uint8Array(spawned.formations.length);
    this.inbound = new Int32Array(spawned.formations.length);
    this.reserved = new Int32Array(spawned.formations.length);
    this.crowd.configure(input.width, input.height, spawned.formations, spawned.particles.length);
    this.pending.clear();
    this.fx = createEffects(maxProjectiles);
    if (FX_V2) this.fx.show = createShow(input.mPerPx ?? FIELD_DEPTH_M / input.height, input.width);
    this.held = { ti: -1, n: 0 };
  }

  /** Which block each block is engaged with (-1: none). */
  get engagedTargets(): Int32Array {
    return this.engaged;
  }

  /** Deaths the rules have decided for a block that the picture has not shown yet. */
  owedBy(uid: string): number {
    return this.pending.get(uid) ?? 0;
  }

  /** A spell on its way: keep some of the target block's owed deaths back for it, as arrows in the air do. */
  holdDeaths(ti: number, n: number) {
    this.held = { ti, n };
  }

  /**
   * Show deaths the rules already owe, where something lands. Kills no one the rules have not.
   * Returns where each man stood.
   */
  releaseNear(team: Team, hit: (x: number, y: number) => boolean, max: number, onDeath: (victim: BattleParticle) => void): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    for (const f of this.formations) {
      if (f.team !== team || out.length >= max) continue;
      let owed = this.pending.get(f.uid) ?? 0;
      if (owed <= 0) continue;
      const v = this.visuals[f.index];
      const found: number[] = [];
      for (let s = 0; s < v.slotOwner.length && found.length < max - out.length && found.length < owed; s++) {
        const i = v.slotOwner[s];
        if (i >= 0 && hit(this.particles[i].x, this.particles[i].y)) found.push(i);
      }
      for (const i of found) {
        const d = this.particles[i];
        out.push({ x: d.x, y: d.y });
        killDot(this.particles, v, f, d.slot, onDeath);
        owed--;
      }
      this.pending.set(f.uid, owed);
    }
    return out;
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

  /** Release everything still owed, now. Used when the fight is over so no dot outlives the result. */
  flushKills(onDeath: (victim: BattleParticle) => void) {
    this.reserved.fill(0);
    drainKills(this.particles, this.stacks, this.formations, this.pending, this.meleeHit, null, 1, onDeath);
  }

  /**
   * One simulation step of `ms` battle-milliseconds. `killShare` is the share of each
   * stack's queued casualties to show this step (1 = all of them now).
   */
  step(ms: number, killShare: number, routingTeam: Team | null, onDeath: (victim: BattleParticle) => void) {
    const t = this.timing;
    for (let i = 0; i < this.reserved.length; i++) this.reserved[i] = this.inbound[i] * KILLS_PER_ARROW;
    // A spell on its way: set some of the target's owed deaths aside (melee blocks ignore `reserved`), give them back below.
    const aimed = this.held.ti >= 0 ? this.formations[this.held.ti] : undefined;
    const kept = aimed ? Math.min(this.held.n, this.pending.get(aimed.uid) ?? 0) : 0;
    if (aimed && kept > 0) this.pending.set(aimed.uid, this.pending.get(aimed.uid)! - kept);
    let t0 = performance.now();
    drainKills(this.particles, this.stacks, this.formations, this.pending, this.meleeHit, this.reserved, killShare, onDeath);
    this.stepArrows(ms, onDeath);
    if (aimed && kept > 0) this.pending.set(aimed.uid, (this.pending.get(aimed.uid) ?? 0) + kept);
    if (FX_V2) stepShow(this, ms, onDeath);
    let t1 = performance.now(); t.kills += t1 - t0; t0 = t1;
    if (this.driveFormations) stepFormations(this.formations, this.engaged, routingTeam, ms);
    t1 = performance.now(); t.forms += t1 - t0; t0 = t1;
    this.crowd.step(this.particles, this.formations, ms, this.visuals);
    t1 = performance.now(); t.dots += t1 - t0; t0 = t1;
    const flow = this.crowd.flow;
    emitVolleys(this.formations, this.particles, this.visuals, this.engaged, this.fx, this.inbound, ms, 'posOf' in flow && this.crowd.mode === 'flow' ? flow.posOf : undefined);
    t.volleys += performance.now() - t0;
  }

  /** Fly every arrow along its arc toward the block it was aimed at; the ones that land kill. */
  private stepArrows(ms: number, onDeath: (victim: BattleParticle) => void) {
    const pool = this.fx.arrows;
    if (ms <= 0 || pool.n === 0) return;
    for (let i = pool.n - 1; i >= 0; i--) {
      const target = this.formations[pool.target[i]];
      // Aim at the same place in the block, wherever the block has marched to.
      slotPosition(target, pool.slot[i], point);
      pool.ex[i] = point.x;
      pool.ey[i] = point.y;
      pool.t[i] += pool.rate[i] * ms;
      if (pool.t[i] < 1) continue;
      this.land(i, onDeath);
      pool.remove(i);
    }
  }

  private land(i: number, onDeath: (victim: BattleParticle) => void) {
    const pool = this.fx.arrows;
    const ti = pool.target[i];
    this.inbound[ti] = Math.max(0, this.inbound[ti] - 1);
    const f = this.formations[ti];
    const v = this.visuals[ti];
    const shell = pool.kind[i] === SHELL;
    const owed = this.pending.get(f.uid) ?? 0;
    projectilePosition(pool, i, 1, point);

    if (shell) {
      this.fx.explosions.push({ x: point.x, y: point.y, radius: 5, maxRadius: 28, color: '#ea580c', life: 1, type: 'CLOUD' });
      this.fx.shake += 1.2;
    }
    if (owed <= 0 || v.alive <= 0) {
      this.fx.gore.add(point.x, point.y, (Math.random() - 0.5) * 0.6, -0.3, impactDust());
      return;
    }

    // Spread what is owed over the arrows still in the air, so every arrow that lands is seen to kill.
    const cap = shell ? KILLS_PER_SHELL : KILLS_PER_ARROW;
    const kills = Math.min(owed, v.alive, Math.min(cap, Math.ceil(owed / (this.inbound[ti] + 1))));
    let done = 0;
    for (let k = 0; k < kills; k++) {
      const aimed = pool.slot[i] + Math.round((Math.random() - 0.5) * 4) + Math.round((Math.random() - 0.5) * 2) * f.files;
      const slot = occupiedSlotNear(v, f.files, aimed);
      if (slot < 0) break;
      killDot(this.particles, v, f, slot, onDeath);
      done++;
    }
    this.pending.set(f.uid, owed - done);
    if (done > 0) {
      this.fx.gore.add(point.x, point.y, (Math.random() - 0.5) * 0.8, -0.4, impactBlood());
    }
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
