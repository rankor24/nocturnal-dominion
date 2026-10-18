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
  /** Dots per rank (frontage). Fixed: losses thin the block from the back, the front keeps its width. */
  files: number;
  /** px between neighbouring dots. */
  gap: number;
  /** px per battle-ms, same closing speed the resolver uses. */
  speed: number;
  /** px. Ranged/magic stop and shoot inside this distance. */
  range: number;
  /** 0..1, how tightly dots hold their slot. Mobs straggle, knights stay crisp. */
  discipline: number;
  /** Living dots. */
  live: number;
  state: FormationState;
  volleyCooldown: number;
}

const TURN_RATE = 0.003;   // radians per battle-ms, for a narrow block
/** A line can swing this far from straight ahead while it fights. Routing blocks turn freely. */
const MAX_SWING = 0.35;
const CONTACT_SLOTS = 1.5; // melee lines stop this many dot-gaps apart

export const widthOf = (f: Formation): number => f.files * f.gap;
export const depthOf = (f: Formation): number => Math.max(1, Math.ceil(f.live / f.files)) * f.gap;

/** World position of a slot. Right-hand vector is (-fy, fx); ranks extend behind the front. */
export const slotPosition = (f: Formation, slot: number, out: { x: number; y: number }) => {
  const lateral = ((slot % f.files) - (f.files - 1) / 2) * f.gap;
  const back = Math.floor(slot / f.files) * f.gap;
  out.x = f.x - f.fy * lateral - f.fx * back;
  out.y = f.y + f.fx * lateral - f.fy * back;
};

const turnToward = (f: Formation, tx: number, ty: number, ms: number, free = false) => {
  const current = Math.atan2(f.fy, f.fx);
  let delta = Math.atan2(ty, tx) - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  // A long line pivots slowly: the wider the block, the longer it takes to swing round.
  const maxTurn = TURN_RATE * ms * Math.min(1, 160 / Math.max(160, widthOf(f)));
  let angle = current + Math.max(-maxTurn, Math.min(maxTurn, delta));
  if (!free) {
    const straight = f.team === 'PLAYER' ? -Math.PI / 2 : Math.PI / 2;
    let off = angle - straight;
    while (off > Math.PI) off -= Math.PI * 2;
    while (off < -Math.PI) off += Math.PI * 2;
    angle = straight + Math.max(-MAX_SWING, Math.min(MAX_SWING, off));
  }
  f.fx = Math.cos(angle);
  f.fy = Math.sin(angle);
};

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
    if (nearAlong > -f.gap && nearAlong < f.gap * CONTACT_SLOTS && Math.abs(lateral) < (widthOf(f) + widthOf(o)) / 2) {
      return true;
    }
  }
  return false;
};

/** Friendly ground blocks that overlap slide apart sideways, so a second line flows around the first. */
const separateFriendly = (formations: Formation[]) => {
  for (let i = 0; i < formations.length; i++) {
    const a = formations[i];
    if (a.live <= 0 || a.isFlying) continue;
    for (let j = i + 1; j < formations.length; j++) {
      const b = formations[j];
      if (b.live <= 0 || b.isFlying || b.team !== a.team) continue;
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

export const stepFormations = (formations: Formation[], engaged: Int32Array, routingTeam: Team | null, ms: number) => {
  if (ms <= 0) return;
  for (const f of formations) {
    if (f.live <= 0) continue;

    if (f.team === routingTeam) {
      f.state = 'ROUTING';
      turnToward(f, 0, f.team === 'PLAYER' ? 1 : -1, ms, true);
      f.x += f.fx * f.speed * 1.3 * ms;
      f.y += f.fy * f.speed * 1.3 * ms;
      continue;
    }

    const ti = engaged[f.index];
    const target = ti >= 0 ? formations[ti] : null;
    if (!target || target.live <= 0) {
      f.state = 'HOLDING';
      continue;
    }

    const dx = target.x - f.x;
    const dy = target.y - f.y;
    const dist = Math.hypot(dx, dy) || 1;
    turnToward(f, dx / dist, dy / dist, ms);

    const isShooter = f.role !== 'MELEE';
    const stopAt = isShooter ? f.range : f.gap * CONTACT_SLOTS;
    if (dist <= stopAt) {
      f.state = isShooter ? 'HOLDING' : 'ENGAGED';
      continue;
    }

    const step = Math.min(dist - stopAt, f.speed * ms);
    const nx = f.x + (dx / dist) * step;
    const ny = f.y + (dy / dist) * step;
    if (blockedAt(f, nx, ny, formations, ti)) {
      f.state = 'ENGAGED';
      continue;
    }
    f.x = nx;
    f.y = ny;
    f.state = 'ADVANCING';
  }
  separateFriendly(formations);
};
