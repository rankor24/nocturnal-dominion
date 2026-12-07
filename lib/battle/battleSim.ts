import type { ArmyStack } from '../../types';
import { BattleEffects, createEffects, impactBlood, impactDust, projectilePosition, SHELL } from './effects';
import { drainKills, killDot, occupiedSlotNear, queueStackLosses, StackVisual, StackVisualIndex } from './deaths';
import { Formation, slotAt, slotPosition, stepFormations } from './formations';
import { Crowd } from './crowd';
import { emitVolleys, FIRE_STATS, type FireEnv, KILLS_PER_ARROW, KILLS_PER_SHELL } from './simulation';
import { MOTION } from './motion';
import { SpawnInput, spawnParticles } from './spawn';
import type { BattleParticle, Engagement, Team } from './types';
import { FX_V2 } from './fxLook';
import { FIELD_DEPTH_M } from './movement';
import { stepShow } from './show/direct';
import { createShow } from './show/state';
import { touches } from './spells';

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
  /** Real shooting (`?fire=real`): the field's scale and each regiment's speed over the ground, for aiming. */
  private readonly fire: FireEnv = { ground: null, mpp: 1, vel: new Float32Array(0) };
  private lastAt = new Float32Array(0);

  /** `maxProjectiles`: room for arrows in the air to start with (the quality tier's effect budget). It grows when
   *  more fly: there is no limit. */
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
    this.fire.mpp = input.mPerPx ?? FIELD_DEPTH_M / input.height;
    this.fire.vel = new Float32Array(spawned.formations.length * 2);
    this.lastAt = Float32Array.from(spawned.formations.flatMap(f => [f.x, f.y]));
    this.crowd.configure(input.width, input.height, spawned.formations, spawned.particles.length);
    this.pending.clear();
    this.fx = createEffects(maxProjectiles);
    if (FX_V2) this.fx.show = createShow(input.mPerPx ?? FIELD_DEPTH_M / input.height, input.width);
  }

  /** Which block each block is engaged with (-1: none). */
  get engagedTargets(): Int32Array {
    return this.engaged;
  }

  /**
   * Where dot `i` stands now. In a mass free walk (the huge battles) the soldier records keep the starting places, so
   * the crowd is asked: an effect drawn from the records appears where the army stood when the battle began.
   */
  readonly posOf = (i: number, out: { x: number; y: number }) => {
    const flow = this.crowd.flow;
    if (this.crowd.mode === 'flow' && 'posOf' in flow) flow.posOf(i, out);
    else { out.x = this.particles[i].x; out.y = this.particles[i].y; }
  };

  /**
   * Show deaths the rules already owe a block, where a spell hits it. Kills no one the rules have not.
   * Returns where each man stood.
   */
  private releaseUnder(uid: string, hit: (x: number, y: number) => boolean, max: number, onDeath: (victim: BattleParticle) => void): { x: number; y: number }[] {
    const f = this.formations.find(x => x.uid === uid);
    const owed = Math.min(max, this.pending.get(uid) ?? 0);
    if (!f || owed <= 0) return [];
    const v = this.visuals[f.index];
    const found: { i: number; x: number; y: number }[] = [];
    const at = { x: 0, y: 0 };
    for (let s = 0; s < v.slotOwner.length && found.length < owed; s++) {
      const i = v.slotOwner[s];
      if (i < 0) continue;
      this.posOf(i, at);
      if (hit(at.x, at.y)) found.push({ i, x: at.x, y: at.y });
    }
    const out = found.map(m => {
      killDot(this.particles, v, f, this.particles[m.i].slot, onDeath);
      return { x: m.x, y: m.y };
    });
    this.pending.set(uid, (this.pending.get(uid) ?? 0) - out.length);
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
    // The kill queue holds back what the arrows in the air will deliver. Real shooting puts about ten arrows in the
    // air for every man the rules kill, and many miss, so there one arrow holds back one death; the rest fall at once.
    const held = MOTION.realFire ? 1 : KILLS_PER_ARROW;
    for (let i = 0; i < this.reserved.length; i++) this.reserved[i] = this.inbound[i] * held;
    // A spell's dead first, so the front line does not take them.
    const show = this.fx.show;
    if (show && show.falls.length) {
      for (const f of show.falls) {
        const at = this.releaseUnder(f.uid, (x, y) => touches(f.cast.spell, f.cast, f.bite, x, y), f.n, onDeath);
        for (const p of at) if (f.cast.hits.length < 80) f.cast.hits.push({ x: p.x, y: p.y, at: f.cast.t });
      }
      show.falls.length = 0;
    }
    let t0 = performance.now();
    drainKills(this.particles, this.stacks, this.formations, this.pending, this.meleeHit, this.reserved, killShare, onDeath);
    this.stepArrows(ms, onDeath);
    if (FX_V2) stepShow(this, ms);
    let t1 = performance.now(); t.kills += t1 - t0; t0 = t1;
    if (this.driveFormations) stepFormations(this.formations, this.engaged, routingTeam, ms);
    t1 = performance.now(); t.forms += t1 - t0; t0 = t1;
    this.crowd.step(this.particles, this.formations, ms, this.visuals);
    t1 = performance.now(); t.dots += t1 - t0; t0 = t1;
    const flow = this.crowd.flow;
    emitVolleys(this.formations, this.particles, this.visuals, this.engaged, this.fx, this.inbound, ms, 'posOf' in flow && this.crowd.mode === 'flow' ? flow.posOf : undefined, MOTION.realFire ? this.aim(ms) : null);
    t.volleys += performance.now() - t0;
  }

  /**
   * Real shooting: the ground as it is now and how fast each regiment is moving, smoothed over about a third of a
   * second (the rules move a block in 100 ms jumps, the picture steps every frame).
   */
  private aim(ms: number): FireEnv {
    const { vel } = this.fire;
    if (ms <= 0) return this.fire;
    const k = Math.min(1, ms / 300);
    for (const f of this.formations) {
      const j = f.index * 2;
      vel[j] += ((f.x - this.lastAt[j]) / ms - vel[j]) * k;
      vel[j + 1] += ((f.y - this.lastAt[j + 1]) / ms - vel[j + 1]) * k;
      this.lastAt[j] = f.x;
      this.lastAt[j + 1] = f.y;
    }
    this.fire.ground = this.crowd.nav?.g ?? null;
    return this.fire;
  }

  /** Fly every arrow along its arc toward the block it was aimed at; the ones that land kill. */
  private stepArrows(ms: number, onDeath: (victim: BattleParticle) => void) {
    const pool = this.fx.arrows;
    if (ms <= 0 || pool.n === 0) return;
    // Men stand where their slots are, except in the free walk: only there can a shot be matched to the man it meets.
    const bySlot = this.crowd.mode !== 'flow';
    for (let i = pool.n - 1; i >= 0; i--) {
      if (pool.loose[i]) {
        // A shot on its real path: it goes where it was loosed, whatever its target does meanwhile.
        const t0 = pool.t[i];
        const t1 = Math.min(pool.stop[i], t0 + pool.rate[i] * ms);
        pool.t[i] = t1;
        if (bySlot && t1 > pool.low[i] && this.strikesMan(i, Math.max(t0, pool.low[i]), t1, onDeath)) { pool.remove(i); continue; }
        if (t1 < pool.stop[i]) continue;
        this.comeDown(i, bySlot, onDeath);
        pool.remove(i);
        continue;
      }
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

  /**
   * Real shooting: between points `ta` and `tb` of its path the shot is low enough to hit a standing man. If it
   * passes over a place in its target block where a man stands, it strikes there (and is spent).
   */
  private strikesMan(i: number, ta: number, tb: number, onDeath: (victim: BattleParticle) => void): boolean {
    const pool = this.fx.arrows;
    const ti = pool.target[i];
    const f = this.formations[ti];
    const v = this.visuals[ti];
    if (v.alive <= 0) return false;
    const dx = pool.ex[i] - pool.sx[i], dy = pool.ey[i] - pool.sy[i];
    const n = Math.min(64, Math.max(1, Math.ceil((Math.hypot(dx, dy) * (tb - ta)) / (Math.min(f.gap, f.gapY) * 0.7))));
    for (let s = 1; s <= n; s++) {
      const t = ta + ((tb - ta) * s) / n;
      const x = pool.sx[i] + dx * t, y = pool.sy[i] + dy * t;
      const slot = slotAt(f, x, y);
      if (slot < 0 || slot >= v.slotOwner.length || v.slotOwner[slot] < 0) continue;
      pool.t[i] = t;
      FIRE_STATS.met++;
      this.land(i, onDeath, slot, x, y);
      return true;
    }
    return false;
  }

  /** Real shooting: the shot ends without having met a man: in the ground, or in a wall or roof. */
  private comeDown(i: number, bySlot: boolean, onDeath: (victim: BattleParticle) => void) {
    const pool = this.fx.arrows;
    const t = pool.t[i];
    const x = pool.sx[i] + (pool.ex[i] - pool.sx[i]) * t, y = pool.sy[i] + (pool.ey[i] - pool.sy[i]) * t;
    // Free walk: nobody stands on a slot, so a shot that reaches its mark still takes the man it was aimed at.
    if (!bySlot && pool.loose[i] === 1) { this.land(i, onDeath, pool.slot[i], x, y); return; }
    const ti = pool.target[i];
    this.inbound[ti] = Math.max(0, this.inbound[ti] - 1);
    if (pool.loose[i] === 2) FIRE_STATS.wall++; else FIRE_STATS.ground++;
    if (pool.kind[i] === SHELL) {
      this.fx.explosions.push({ x, y, radius: 5, maxRadius: 28, color: '#ea580c', life: 1, type: 'CLOUD' });
      this.fx.shake += 1.2;
    }
    this.fx.gore.add(x, y, (Math.random() - 0.5) * 0.6, -0.3, impactDust());
  }

  /**
   * A shot arrives on its target block. Old arrows: at the man it followed. Real shooting: at the place (`at`, `x`,
   * `y`) where it met a man.
   */
  private land(i: number, onDeath: (victim: BattleParticle) => void, at = -1, x = 0, y = 0) {
    const pool = this.fx.arrows;
    const ti = pool.target[i];
    this.inbound[ti] = Math.max(0, this.inbound[ti] - 1);
    const f = this.formations[ti];
    const v = this.visuals[ti];
    const shell = pool.kind[i] === SHELL;
    const owed = this.pending.get(f.uid) ?? 0;
    if (at >= 0) { point.x = x; point.y = y; } else projectilePosition(pool, i, 1, point);
    const centre = at >= 0 ? at : pool.slot[i];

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
      // The first to fall is the man the shot met; any more fall round him.
      const aimed = k === 0 && at >= 0 ? at : centre + Math.round((Math.random() - 0.5) * 4) + Math.round((Math.random() - 0.5) * 2) * f.files;
      const slot = occupiedSlotNear(v, f.files, aimed);
      if (slot < 0) break;
      killDot(this.particles, v, f, slot, onDeath);
      done++;
    }
    this.pending.set(f.uid, owed - done);
    if (pool.loose[i]) FIRE_STATS.killed += done;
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
