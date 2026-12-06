import type { ArmyStack } from '../../types';
import type { Formation } from './formations';
import type { BattleParticle, Team } from './types';

export interface StackVisual {
  team: Team;
  stackIndex: number;
  /** slotOwner[slot] = particle index, or -1 for an empty slot. */
  slotOwner: Int32Array;
  alive: number;
  total: number;
  initialCount: number;
}

export type StackVisualIndex = Map<string, StackVisual>;

/** Work out how many more dots each stack of `team` must lose to match `army`. */
export const queueStackLosses = (army: ArmyStack[], team: Team, index: StackVisualIndex, pending: Map<string, number>) => {
  const counts = new Map(army.map(s => [s.uid, s.count] as const));
  index.forEach((v, uid) => {
    if (v.team !== team || v.initialCount <= 0) return;
    const count = Math.max(0, counts.get(uid) ?? 0);
    let targetDead = Math.round(v.total * (1 - Math.min(1, count / v.initialCount)));
    if (count > 0) targetDead = Math.min(targetDead, v.total - 1); // a living stack keeps ≥1 dot
    pending.set(uid, Math.max(0, targetDead - (v.total - v.alive)));
  });
};

/** A random living dot. Holes collect at the back, so the occupied slots sit at the front. */
export const randomLiveDot = (v: StackVisual, files: number): number => {
  if (v.alive <= 0) return -1;
  const span = Math.min(v.slotOwner.length, v.alive + files);
  for (let t = 0; t < 8; t++) {
    const owner = v.slotOwner[Math.floor(Math.random() * span)];
    if (owner >= 0) return owner;
  }
  for (let s = 0; s < v.slotOwner.length; s++) if (v.slotOwner[s] >= 0) return v.slotOwner[s];
  return -1;
};

/** Front-most occupied slot of a random file. */
const frontSlot = (v: StackVisual, files: number): number => {
  for (let t = 0; t < 4; t++) {
    const file = Math.floor(Math.random() * files);
    for (let s = file; s < v.slotOwner.length; s += files) if (v.slotOwner[s] >= 0) return s;
  }
  return -1;
};

/** The dot behind steps into the gap; the hole walks to the back of the column. */
const closeRanks = (particles: BattleParticle[], v: StackVisual, files: number, slot: number) => {
  let s = slot;
  for (let behind = s + files; behind < v.slotOwner.length; behind += files) {
    const owner = v.slotOwner[behind];
    if (owner < 0) break;
    v.slotOwner[s] = owner;
    particles[owner].slot = s;
    v.slotOwner[behind] = -1;
    s = behind;
  }
};

/** Told of every dot killed here (the mass free walk, lib/battle/swarm.ts, keeps its own list of the living). */
export const deathWatch: { on: ((particleIndex: number) => void) | null } = { on: null };

/** Remove the dot in `slot` and close the ranks behind it. */
export const killDot = (particles: BattleParticle[], v: StackVisual, f: Formation, slot: number, onDeath: (victim: BattleParticle) => void) => {
  const victim = particles[v.slotOwner[slot]];
  v.slotOwner[slot] = -1;
  victim.dead = true;
  deathWatch.on?.(victim.id);
  // He drops about where he stood (a little off his mark, so the fallen do not lie along a ruled line).
  victim.x += (Math.random() - 0.5) * f.gap * 0.7;
  victim.y += (Math.random() - 0.5) * f.gap * 0.7;
  v.alive--;
  onDeath(victim);
  closeRanks(particles, v, f.files, slot);
  f.live = v.alive;
};

/**
 * The occupied slot closest to `slot` in the same file. Holes collect at the back of each file,
 * so an empty target slot means the man it was aimed at is gone: take the one in front of it.
 */
export const occupiedSlotNear = (v: StackVisual, files: number, slot: number): number => {
  const len = v.slotOwner.length;
  let s = Math.min(Math.max(0, slot), len - 1);
  while (s >= 0 && v.slotOwner[s] < 0) s -= files;
  if (s >= 0) return s;
  for (let t = 0; t < len; t++) if (v.slotOwner[t] >= 0) return t;
  return -1;
};

/**
 * Kill `share` of each stack's pending dots this frame (at least one).
 * `reserved[stackIndex]` is how many casualties of that stack are already owed to arrows still
 * in the air: they are left for the arrows to deliver where they land.
 */
export const drainKills = (
  particles: BattleParticle[],
  index: StackVisualIndex,
  formations: Formation[],
  pending: Map<string, number>,
  meleeHit: Uint8Array,
  reserved: Int32Array | null,
  share: number,
  onDeath: (victim: BattleParticle) => void,
) => {
  pending.forEach((count, uid) => {
    if (count <= 0) return;
    const v = index.get(uid);
    if (!v) return;
    const f = formations[v.stackIndex];
    const owed = reserved && !meleeHit[v.stackIndex] ? Math.max(0, count - reserved[v.stackIndex]) : count;
    if (owed <= 0) return;
    const now = Math.min(owed, Math.max(1, Math.ceil(owed * share)));
    let done = 0;
    for (let k = 0; k < now && v.alive > 0; k++) {
      // Melee eats the front rank; unaimed deaths (spells, fallback) land anywhere in the block.
      let slot = meleeHit[v.stackIndex] ? frontSlot(v, f.files) : -1;
      if (slot < 0) {
        const owner = randomLiveDot(v, f.files);
        if (owner < 0) break;
        slot = particles[owner].slot;
      }
      killDot(particles, v, f, slot, onDeath);
      done++;
    }
    pending.set(uid, count - done);
  });
};
