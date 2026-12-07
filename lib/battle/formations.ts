import type { Nav } from './nav';
import { RULES } from './rules';
import { MOTION } from './motion';
import type { CombatRole, Team } from './types';

export type FormationState = 'ADVANCING' | 'HOLDING' | 'ENGAGED' | 'ROUTING';

export interface Formation {
  uid: string;
  index: number;
  team: Team;
  defId: string;
  role: CombatRole;
  isFlying: boolean;
  /** Front-centre of the block, px. */
  x: number;
  y: number;
  /** Unit vector the block faces. */
  fx: number;
  fy: number;
  /** Dots per rank (frontage). Losses thin the block from the back, the front keeps its width; on real ground a
   *  regiment squeezes into a narrower column to pass a street and widens again in the open (`baseFiles`). */
  files: number;
  /** The frontage it deployed with. */
  baseFiles: number;
  /** px between neighbouring dots across the front (gap0 x kx). */
  gap: number;
  /** px between ranks of dots, front to back (gapY0 x ky). The same as `gap` for a block of the old fixed size. */
  gapY: number;
  /** Dot spacing in standing order. */
  gap0: number;
  gapY0: number;
  /** How far the spacing is squeezed now (1 = standing order), and the tightest it may go (shoulder to shoulder). */
  kx: number;
  ky: number;
  kxMin: number;
  kyMin: number;
  /** A piece at its real size (lib/battle/host.ts): its ground comes from its men, not from its dots. */
  real: boolean;
  /** One real man's standing spacing in px (0 for a block of the old fixed size). */
  acrossPx: number;
  deepPx: number;
  /** Real pieces only: px per battle-ms this piece may swing its front round (its flanks walk at most at its pace). */
  turnRate: number;
  /** Real pieces only: this piece has broken and runs (its own morale, lib/battle/live.ts). */
  routing: boolean;
  /** px per battle-ms, same closing speed the resolver uses. */
  speed: number;
  /** px. Ranged/magic stop and shoot inside this distance. */
  range: number;
  /** 0..1, how tightly dots hold their slot. Mobs straggle, knights stay crisp. */
  discipline: number;
  /** Living dots. */
  live: number;
  state: FormationState;
  /** px still to close before this block touches the one it fights (0 = in contact, Infinity = no target). */
  contact: number;
  /** px between two melee lines in contact (fixed on the ground, the same at every quality setting). */
  contactPx: number;
  /** px. Ground melee runs the last RULES.chargeDistanceM metres. */
  chargePx: number;
  volleyCooldown: number;
  /** Real shooting (`?fire=real`, lib/battle/simulation.ts): shots this block's archers owe, and ms since it last shot. */
  fireDebt?: number;
  fireIdle?: number;
  /** Real shooting, set by the rules (lib/battle/live.ts): in range, but buildings hide the target. It walks on. */
  noFire?: boolean;
}


export const widthOf = (f: Formation): number => f.files * f.gap;
export const depthOf = (f: Formation): number => Math.max(1, Math.ceil(f.live / f.files)) * f.gapY;

/** World position of a slot. Right-hand vector is (-fy, fx); ranks extend behind the front. */
export const slotPosition = (f: Formation, slot: number, out: { x: number; y: number }) => {
  const lateral = ((slot % f.files) - (f.files - 1) / 2) * f.gap;
  const back = Math.floor(slot / f.files) * f.gapY;
  out.x = f.x - f.fy * lateral - f.fx * back;
  out.y = f.y + f.fx * lateral - f.fy * back;
};

/** The slot whose place (x, y) falls on, or -1 when the point is off the block's front or sides (it may be past the
 *  last rank: the caller checks that a man stands there). The reverse of `slotPosition`. */
export const slotAt = (f: Formation, x: number, y: number): number => {
  const dx = x - f.x, dy = y - f.y;
  const file = Math.round((-dx * f.fy + dy * f.fx) / f.gap + (f.files - 1) / 2);
  const rank = Math.round(-(dx * f.fx + dy * f.fy) / f.gapY);
  return file < 0 || file >= f.files || rank < 0 ? -1 : rank * f.files + file;
};

/*
 * No block ever turns. A regiment is a crowd, not a plank that pivots on its middle: whatever sits at the end of a
 * rotating plank would have to sprint to keep its place. Fighting blocks slide toward the enemy facing the same way
 * (lib/battle/crowd.ts adapts the soldiers at the contact line), and a routing block simply backs away in a straight
 * line while its soldiers break and run on their own.
 */

/** Would `f` with its front at (x, y) run into a ground enemy block other than `skip`? */
const blockedAt = (f: Formation, x: number, y: number, formations: Formation[], skip: number): boolean => {
  if (f.isFlying) return false;
  for (const o of formations) {
    if (o.team === f.team || o.index === skip || o.live <= 0 || o.isFlying || o.state === 'ROUTING') continue;
    const dx = o.x - x;
    const dy = o.y - y;
    const along = dx * f.fx + dy * f.fy;
    const alongBack = along - (o.fx * f.fx + o.fy * f.fy) * depthOf(o);
    const nearAlong = Math.min(along, alongBack);
    const lateral = -dx * f.fy + dy * f.fx;
    if (nearAlong > -f.contactPx && nearAlong < f.contactPx && Math.abs(lateral) < (widthOf(f) + widthOf(o)) / 2) {
      return true;
    }
  }
  return false;
};

/** Friendly ground blocks that overlap slide apart sideways, so a second line flows around the first. */
const separateFriendly = (formations: Formation[]) => {
  for (let i = 0; i < formations.length; i++) {
    const a = formations[i];
    if (a.live <= 0 || a.isFlying || (MOTION.flow && a.real)) continue;
    for (let j = i + 1; j < formations.length; j++) {
      const b = formations[j];
      if (b.live <= 0 || b.isFlying || b.team !== a.team || (MOTION.flow && b.real)) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const along = dx * a.fx + dy * a.fy;
      const lateral = -dx * a.fy + dy * a.fx;
      const overlapLat = (widthOf(a) + widthOf(b)) / 2 - Math.abs(lateral);
      const overlapAlong = (depthOf(a) + depthOf(b)) / 2 + a.gap - Math.abs(along);
      if (overlapLat <= 0 || overlapAlong <= 0) continue;
      const push = overlapLat * 0.1 * (lateral >= 0 ? 1 : -1);
      a.x += a.fy * push; a.y -= a.fx * push;
      b.x -= a.fy * push; b.y += a.fx * push;
    }
  }
};

const way = { x: 0, y: 0 };

/** The ground a block stands on, px (blocks never turn: the front edge is at f.y, the ranks behind it). */
export const groundOf = (f: Formation) => {
  const w = widthOf(f) / 2;
  const back = f.y - f.fy * depthOf(f);
  return { l: f.x - w, r: f.x + w, t: Math.min(f.y, back), b: Math.max(f.y, back) };
};

/**
 * On real ground: narrow the block to pass a gap ahead (and slide it toward the middle of the gap), widen it again
 * where there is room. Moving along its facing the frontage must fit the gap; moving sideways (blocks never turn) its
 * depth must, so it gets wider and shallower instead. A block standing still never narrows (a house in front of a
 * line of archers is no street to file into); it only widens back where its own ground allows.
 */
const fitToGround = (f: Formation, nav: Nav, ux: number, uy: number, moving: boolean) => {
  if (f.real) { fitRealToGround(f, nav, ux, uy, moving); return; }
  const px = -uy, py = ux; // across the way it moves
  const ahead = moving ? nav.g.cell * 2 : 0;
  const cx = f.x + ux * ahead, cy = f.y + uy * ahead;
  const along = Math.abs(ux * f.fx + uy * f.fy) >= Math.abs(-ux * f.fy + uy * f.fx);
  const baseRanks = Math.max(1, Math.ceil(f.live / f.baseFiles));
  const reach = (along ? f.baseFiles * f.gap : baseRanks * f.gap) / 2 + nav.g.cell;
  const { neg, pos } = nav.span(cx, cy, px, py, reach);
  const free = neg + pos;
  let want = f.baseFiles;
  if (!moving) {
    if (f.files === f.baseFiles) return;
    // Standing: a column widens only as far as the ground here allows; a block spread wide settles back to its shape.
    if (f.files < f.baseFiles) want = Math.max(f.files, Math.min(f.baseFiles, Math.floor(free / f.gap)));
  } else if (MOTION.streetFix && !along) {
    // Street fix (trial, lib/battle/motion.ts): moving sideways a block keeps the shape it marched with. Spreading its
    // depth to fit the gap turned a 1,200-man block in a 2 m gap into one rank a kilometre wide.
    want = f.baseFiles;
  } else if (free < reach * 2 - nav.g.cell) {
    // A gap: centre on it and take the shape that fits.
    const off = (pos - neg) / 2;
    f.x += px * off * 0.15;
    f.y += py * off * 0.15;
    const fit = Math.max(1, Math.floor(free / f.gap));
    want = along ? Math.min(f.baseFiles, Math.max(3, fit)) : Math.min(f.live, Math.max(f.baseFiles, Math.ceil(f.live / fit)));
  }
  if (want !== f.files) {
    const delta = want - f.files;
    f.files += Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta) * 0.2));
  }
};

/**
 * Real pieces in a narrow place (Boris 2026-11-28: spacing "dynamic, up to shoulder to shoulder"): the files first close
 * up to shoulder to shoulder (kx down to kxMin), and only a gap narrower than that makes the piece drop files and file
 * through deeper. In the open it eases back to the width the player drew. A piece standing still never narrows further.
 */
const fitRealToGround = (f: Formation, nav: Nav, ux: number, uy: number, moving: boolean) => {
  const along = Math.abs(ux * f.fx + uy * f.fy) >= Math.abs(-ux * f.fy + uy * f.fx);
  if (!along) return; // moving sideways: its depth meets the gap, not its width
  const px = -uy, py = ux;
  const ahead = moving ? nav.g.cell * 2 : 0;
  const full = f.baseFiles * f.gap0; // its front at standing spacing
  const { neg, pos } = nav.span(f.x + ux * ahead, f.y + uy * ahead, px, py, full / 2 + nav.g.cell);
  const free = neg + pos;
  let kx = 1, files = f.baseFiles;
  if (free < full + nav.g.cell) {
    if (moving) {
      const off = (pos - neg) / 2;
      f.x += px * off * 0.15;
      f.y += py * off * 0.15;
    }
    const k = free / full;
    if (k >= f.kxMin) kx = k;
    else { kx = f.kxMin; files = Math.min(f.baseFiles, Math.max(3, Math.floor(free / (f.gap0 * f.kxMin)))); }
    if (!moving) { kx = Math.max(kx, f.kx); files = Math.max(files, f.files); }
  }
  f.kx += (kx - f.kx) * 0.2;
  f.gap = f.gap0 * f.kx;
  if (files !== f.files) f.files += Math.sign(files - f.files) * Math.max(1, Math.round(Math.abs(files - f.files) * 0.2));
};

/**
 * Is a friendly ground piece standing in front of `f` (overlapping at least a third of the narrower front), with its
 * back less than a short distance ahead of f's front after this step? Then f waits behind it instead of walking into it:
 * a second line stays a second line until the first one breaks, dies or moves on. The distance is a quarter of the
 * charge run (RULES.chargeDistanceM), 10 m.
 */
const heldBehind = (f: Formation, formations: Formation[], step: number): boolean => {
  const keep = f.chargePx * 0.25;
  for (const o of formations) {
    if (o === f || o.team !== f.team || o.live <= 0 || o.isFlying || o.routing || o.state === 'ROUTING') continue;
    const dx = o.x - f.x, dy = o.y - f.y;
    const along = dx * f.fx + dy * f.fy;
    if (along <= 0) continue;
    const lateral = Math.abs(-dx * f.fy + dy * f.fx);
    const shared = (widthOf(f) + widthOf(o)) / 2 - lateral;
    if (shared < Math.min(widthOf(f), widthOf(o)) / 3) continue;
    const backAhead = along - depthOf(o) * Math.abs(o.fx * f.fx + o.fy * f.fy);
    if (backAhead - step < keep) return true;
  }
  return false;
};

/** Ranks close up toward the front in the fight and open out again behind it; on open ground files ease back too. */
const breathe = (formations: Formation[], ms: number, nav: Nav | null) => {
  const k = Math.min(1, ms / 2000);
  for (const f of formations) {
    if (!f.real || f.live <= 0 || (MOTION.flow && !f.isFlying)) continue;
    const tight = f.state === 'ENGAGED' || (f.state === 'ADVANCING' && f.contact < f.chargePx * 0.25);
    f.ky += ((tight ? f.kyMin : 1) - f.ky) * k;
    f.gapY = f.gapY0 * f.ky;
    if (!nav && f.kx < 1) { f.kx += (1 - f.kx) * k; f.gap = f.gap0 * f.kx; }
  }
};

/** Turn `f` toward the middle of `target` by at most what its flanks can walk in `ms` (its middle stays put). */
const turnToward = (f: Formation, target: Formation, ms: number) => {
  const back = depthOf(target) / 2;
  const wx = target.x - target.fx * back - f.x;
  const wy = target.y - target.fy * back - f.y;
  const wl = Math.hypot(wx, wy);
  if (wl < 1e-6) return;
  const ang = Math.atan2(f.fx * wy - f.fy * wx, f.fx * wx + f.fy * wy);
  if (Math.abs(ang) < 0.035) return; // within 2 degrees: square enough
  const most = (f.turnRate * ms) / Math.max(1, widthOf(f) / 2);
  const turn = Math.max(-most, Math.min(most, ang));
  const c = Math.cos(turn), s = Math.sin(turn);
  const fx = f.fx * c - f.fy * s;
  const fy = f.fx * s + f.fy * c;
  const n = Math.hypot(fx, fy) || 1;
  f.fx = fx / n;
  f.fy = fy / n;
};

/** `nav`: the battlefield's ground (lib/battle/nav.ts); without it the field is open and blocks march straight. */
export const stepFormations = (formations: Formation[], engaged: Int32Array, routingTeam: Team | null, ms: number, nav: Nav | null = null) => {
  if (ms <= 0) return;
  for (const f of formations) {
    if (f.live <= 0) continue;

    // Free walk (trial, `motion=flow`): a real piece on foot is where its men are (lib/battle/flowCrowd.ts syncBlocks);
    // only whether it runs is decided here, the rest by lib/battle/live.ts.
    if (MOTION.flow && f.real && !f.isFlying) {
      if (f.routing || f.team === routingTeam) { f.state = 'ROUTING'; f.contact = Infinity; }
      continue;
    }

    // A real piece that broke on its own runs straight back the way it came (lib/battle/live.ts, per-piece morale).
    if (f.routing) {
      f.state = 'ROUTING';
      f.contact = Infinity;
      f.x -= f.fx * f.speed * 1.3 * ms;
      f.y -= f.fy * f.speed * 1.3 * ms;
      continue;
    }

    if (f.team === routingTeam) {
      f.state = 'ROUTING';
      f.contact = Infinity;
      f.y += (f.team === 'PLAYER' ? 1 : -1) * f.speed * 1.3 * ms; // straight back, still facing the way it faced
      continue;
    }

    const ti = engaged[f.index];
    const target = ti >= 0 ? formations[ti] : null;
    if (!target || target.live <= 0) {
      f.state = 'HOLDING';
      f.contact = Infinity;
      if (nav && !f.isFlying) fitToGround(f, nav, f.fx, f.fy, false);
      continue;
    }

    const dx = target.x - f.x;
    const dy = target.y - f.y;
    const dist = Math.hypot(dx, dy) || 1;

    // Real pieces swing round to face their foe, as fast as their flanks can walk (a wide line wheels slowly).
    // Locked in melee they keep their facing. Old fixed-size blocks never turn.
    if (f.real && f.state !== 'ENGAGED') turnToward(f, target, ms);

    const isShooter = f.role !== 'MELEE';
    // A shooter stops in range. Real shooting: one whose target is hidden by buildings walks on until it sees it.
    const stopAt = isShooter && !f.noFire ? f.range : f.contactPx;
    f.contact = Math.max(0, dist - stopAt);
    if (dist <= stopAt) {
      f.state = isShooter ? 'HOLDING' : 'ENGAGED';
      if (nav && !f.isFlying) fitToGround(f, nav, f.fx, f.fy, false);
      continue;
    }

    // Straight at the foe, unless buildings or water stand in the way: then down the cheapest route (roads first).
    let ux = dx / dist;
    let uy = dy / dist;
    let pace = 1;
    if (nav && !f.isFlying) {
      if (!nav.clear(f.x, f.y, target.x, target.y, nav.g.cell * 1.5) && nav.waypoint(target.index, f.x, f.y, groundOf(target), way)) {
        const wx = way.x - f.x;
        const wy = way.y - f.y;
        const wl = Math.hypot(wx, wy);
        if (wl > 1e-3) { ux = wx / wl; uy = wy / wl; }
      }
      pace = nav.pace(f.x, f.y);
      fitToGround(f, nav, ux, uy, true);
    }

    // The charge: ground melee breaks into a run for the last stretch, so it spends less time under the arrows.
    const charging = !isShooter && !f.isFlying && dist - stopAt <= f.chargePx;
    const step = Math.min(dist - stopAt, f.speed * pace * (charging ? RULES.chargeSpeedMult : 1) * ms);
    const nx = f.x + ux * step;
    const ny = f.y + uy * step;
    // A real piece placed behind a friendly one keeps its place behind it, and moves up when that piece is gone.
    if (f.real && !f.isFlying && heldBehind(f, formations, step)) {
      f.state = 'HOLDING';
      continue;
    }
    if (blockedAt(f, nx, ny, formations, ti)) {
      f.state = 'ENGAGED';
      continue;
    }
    f.x = nx;
    f.y = ny;
    f.state = 'ADVANCING';
  }
  breathe(formations, ms, nav);
  separateFriendly(formations);
};
