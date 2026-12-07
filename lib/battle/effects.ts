import type { PixelLayer } from './pixelLayer';
import { packColor } from './color';
import type { BattleParticle, Beam, BreathParticle, Explosion } from './types';
import { FX_V2 } from './fxLook';
import { type Tongue, updateAndDrawEffectsV2 } from './fxV2';
import { SPECIAL_CASTS } from './show/defs';
import type { ShowState } from './show/state';

export const ARROW = 0;
export const BOLT = 1;
export const SHELL = 2;
export type ProjectileKind = typeof ARROW | typeof BOLT | typeof SHELL;

/** px per battle-ms and arc height as a share of the flight distance. */
const FLIGHT: Record<ProjectileKind, { speed: number; arc: number }> = {
  [ARROW]: { speed: 0.42, arc: 0.22 },
  [BOLT]: { speed: 0.7, arc: 0.07 },
  [SHELL]: { speed: 0.3, arc: 0.34 },
};
const MAX_ARC_PX = 140;
const MIN_FLIGHT_MS = 260;

/**
 * Arrows, bolts and shells as parallel typed arrays: no object per projectile, no trail array,
 * nothing for the garbage collector. A projectile is bound to a slot of the *target* regiment,
 * so it follows that block as it moves and lands on the man it was aimed at.
 *
 * No limit on how many fly at once (Boris, 2026-12-07: "remove the arrow limit"): the arrays double when full.
 * `cap` is only the room there is right now.
 */
export class ProjectilePool {
  cap: number;
  n = 0;
  sx: Float32Array;
  sy: Float32Array;
  ex: Float32Array;
  ey: Float32Array;
  t: Float32Array;
  rate: Float32Array;
  arc: Float32Array;
  target: Int32Array;
  slot: Int32Array;
  kind: Uint8Array;
  team: Uint8Array;
  /** 1 = drawn as a cursed blood bolt (new look only). */
  skin: Uint8Array;
  /** Real flight (`?fire=real`): how far along its path (0..1) the shot gets; below 1 it ends in a wall or a roof. */
  stop: Float32Array;
  /** Real flight: 1 = flies on until it meets the ground, 2 = ends in a building. 0 = follows its target block (the old arrows). */
  loose: Uint8Array;
  /** Real flight: from this point of its path on it is low enough to strike a standing man. */
  low: Float32Array;

  constructor(cap: number) {
    cap = Math.max(16, cap);
    this.cap = cap;
    this.sx = new Float32Array(cap); this.sy = new Float32Array(cap);
    this.ex = new Float32Array(cap); this.ey = new Float32Array(cap);
    this.t = new Float32Array(cap); this.rate = new Float32Array(cap); this.arc = new Float32Array(cap);
    this.target = new Int32Array(cap); this.slot = new Int32Array(cap);
    this.kind = new Uint8Array(cap); this.team = new Uint8Array(cap);
    this.skin = new Uint8Array(cap);
    this.stop = new Float32Array(cap); this.loose = new Uint8Array(cap); this.low = new Float32Array(cap);
  }

  /** Double the room, keeping every projectile in flight. */
  private grow() {
    const cap = this.cap * 2;
    const f32 = (a: Float32Array) => { const b = new Float32Array(cap); b.set(a); return b; };
    const i32 = (a: Int32Array) => { const b = new Int32Array(cap); b.set(a); return b; };
    const u8 = (a: Uint8Array) => { const b = new Uint8Array(cap); b.set(a); return b; };
    this.sx = f32(this.sx); this.sy = f32(this.sy); this.ex = f32(this.ex); this.ey = f32(this.ey);
    this.t = f32(this.t); this.rate = f32(this.rate); this.arc = f32(this.arc); this.stop = f32(this.stop); this.low = f32(this.low);
    this.target = i32(this.target); this.slot = i32(this.slot);
    this.kind = u8(this.kind); this.team = u8(this.team); this.skin = u8(this.skin); this.loose = u8(this.loose);
    this.cap = cap;
  }

  /** An old-style shot: a fixed arc that follows its target block. Returns its index. */
  add(kind: ProjectileKind, team: 0 | 1, sx: number, sy: number, ex: number, ey: number, target: number, slot: number): number {
    const dist = Math.hypot(ex - sx, ey - sy);
    const f = FLIGHT[kind];
    return this.put(kind, team, sx, sy, ex, ey, target, slot, 1 / Math.max(MIN_FLIGHT_MS, dist / f.speed), Math.min(MAX_ARC_PX, dist * f.arc), 1, 0, 1);
  }

  /**
   * A shot on its real path (lib/battle/ballistics.ts). It is back at the height it left the bow at (ex, ey) after
   * `flightMs`, having peaked `arcPx` above that, and flies on, sinking, to `stop` of that stretch (above 1: the
   * ground a little further on; `wall`: a building). From `low` on it can strike a man. Returns its index.
   */
  addLoose(kind: ProjectileKind, team: 0 | 1, sx: number, sy: number, ex: number, ey: number, target: number, slot: number, flightMs: number, arcPx: number, stop: number, low: number, wall: boolean): number {
    return this.put(kind, team, sx, sy, ex, ey, target, slot, 1 / Math.max(1, flightMs), arcPx, stop, wall ? 2 : 1, low);
  }

  private put(kind: ProjectileKind, team: 0 | 1, sx: number, sy: number, ex: number, ey: number, target: number, slot: number, rate: number, arc: number, stop: number, loose: number, low: number): number {
    if (this.n >= this.cap) this.grow();
    const i = this.n++;
    this.sx[i] = sx; this.sy[i] = sy; this.ex[i] = ex; this.ey[i] = ey;
    this.t[i] = 0;
    this.rate[i] = rate;
    this.arc[i] = arc;
    this.target[i] = target; this.slot[i] = slot;
    this.kind[i] = kind; this.team[i] = team;
    this.skin[i] = 0;
    this.stop[i] = stop; this.loose[i] = loose; this.low[i] = low;
    return i;
  }

  /** Remove projectile `i` by moving the last one into its place. Call with i descending while iterating. */
  remove(i: number) {
    const last = --this.n;
    if (i === last) return;
    this.sx[i] = this.sx[last]; this.sy[i] = this.sy[last];
    this.ex[i] = this.ex[last]; this.ey[i] = this.ey[last];
    this.t[i] = this.t[last]; this.rate[i] = this.rate[last]; this.arc[i] = this.arc[last];
    this.target[i] = this.target[last]; this.slot[i] = this.slot[last];
    this.kind[i] = this.kind[last]; this.team[i] = this.team[last];
    this.skin[i] = this.skin[last];
    this.stop[i] = this.stop[last]; this.loose[i] = this.loose[last]; this.low[i] = this.low[last];
  }
}

/** Blood specks and dust: a fixed ring of typed arrays, written into the dot layer as single pixels. */
export class GoreRing {
  readonly cap: number;
  private head = 0;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly life: Float32Array;
  readonly color: Uint32Array;

  constructor(cap: number) {
    this.cap = cap;
    this.x = new Float32Array(cap); this.y = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap);
    this.life = new Float32Array(cap); this.color = new Uint32Array(cap);
  }

  add(x: number, y: number, vx: number, vy: number, color: number) {
    const i = this.head;
    this.head = (this.head + 1) % this.cap;
    this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.life[i] = 1; this.color[i] = color;
  }

  /** Advance and write the live specks into `layer`. */
  updateAndPlot(layer: PixelLayer, timeScale: number) {
    const decay = 0.02 * timeScale;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.x[i] += this.vx[i] * timeScale;
      this.y[i] += this.vy[i] * timeScale;
      this.life[i] -= decay;
      if (this.life[i] > 0) layer.plot(this.x[i], this.y[i], 1, this.color[i]);
    }
  }
}

export interface BattleEffects {
  arrows: ProjectilePool;
  gore: GoreRing;
  beams: Beam[];
  explosions: Explosion[];
  breath: BreathParticle[];
  /** Dragon breath tongues for the `fx=v2` look; only filled when that switch is on. */
  tongues?: Tongue[];
  /** Unit strokes and hero spells (lib/battle/show); only with the new look. */
  show?: ShowState;
  shake: number;
}

export const createEffects = (maxProjectiles = 700): BattleEffects => ({
  arrows: new ProjectilePool(maxProjectiles),
  gore: new GoreRing(Math.max(2000, maxProjectiles * 8)),
  beams: [], explosions: [], breath: [], shake: 0,
});

const hasLife = (e: { life: number }) => e.life > 0;

/** Remove dead entries without allocating a new array; keep only the newest `max`. */
export const compactInPlace = <T>(items: T[], keep: (item: T) => boolean, max: number) => {
  let w = 0;
  for (let r = 0; r < items.length; r++) {
    const item = items[r];
    if (keep(item)) items[w++] = item;
  }
  items.length = w;
  if (items.length > max) items.splice(0, items.length - max);
};

const GORE_RED = packColor('#7f1d1d');
const DUST = packColor('#9ca3af');
export const impactDust = () => DUST;
export const impactBlood = () => GORE_RED;

/** The visual of one magic cast, dragon breath or seraph strike. Arrows and shells go through the pool. */
export const emitAttack = (fx: BattleEffects, p: BattleParticle, tx: number, ty: number, dist: number) => {
  // 'dracolich' does not contain 'dragon', so in the old look it fires the lich beam; the new look gives it its breath.
  if (p.defId.includes('dragon') || (FX_V2 && p.defId === 'dracolich')) {
    const angle = Math.atan2(ty - p.y, tx - p.x);
    const breathColor = p.defId.includes('dracolich') ? '#7e22ce' : '#84cc16';
    fx.shake += 1.5;
    if (FX_V2) (fx.tongues ??= []).push({ x: p.x, y: p.y, tx, ty, life: 1, voidy: p.defId.includes('dracolich'), fly: p.isFlying });
    for (let i = 0; i < 12; i++) {
      const spread = (Math.random() - 0.5) * 0.5;
      const speed = 3 + Math.random() * 2;
      fx.breath.push({
        x: p.x, y: p.y,
        vx: Math.cos(angle + spread) * speed,
        vy: Math.sin(angle + spread) * speed,
        life: 1.0, maxLife: 1.0, color: breathColor, size: 3 + Math.random() * 4,
      });
    }
  } else if (p.defId.includes('seraphim') && dist < 30) {
    fx.shake += 2;
    fx.explosions.push({ x: (p.x + tx) / 2, y: (p.y + ty) / 2, radius: 5, maxRadius: 40, color: '#fbbf24', life: 1.0, type: 'FLASH' });
  } else if (p.role === 'MAGIC' && fx.show && SPECIAL_CASTS[p.defId]) {
    const kind = SPECIAL_CASTS[p.defId];
    if (fx.show.acts.length < 90) fx.show.acts.push({ kind, x: p.x, y: p.y, tx, ty, col: '#ffffff', m: 3, t: 0, life: kind === 'smite' ? 0.7 : 0.65, fly: p.isFlying, seed: Math.floor(Math.abs(tx * 7 + ty * 13)) % 997 });
  } else if (p.role === 'MAGIC') {
    fx.beams.push({ x1: p.x, y1: p.y, x2: tx, y2: ty, color: p.team === 'PLAYER' ? '#a855f7' : '#fbbf24', life: 1.0, width: 1.5 });
    fx.explosions.push({ x: tx, y: ty, radius: 2, maxRadius: 15, color: p.team === 'PLAYER' ? '#d8b4fe' : '#fcd34d', life: 1.0, type: 'RING' });
  }
};

const ARROW_COLORS: [string, string] = ['#f4efe4', '#ffd98a'];

/** Where `pool` projectile `i` is right now (writes into `out`). Shared by drawing and the landing check. */
export const projectilePosition = (pool: ProjectilePool, i: number, t: number, out: { x: number; y: number }) => {
  out.x = pool.sx[i] + (pool.ex[i] - pool.sx[i]) * t;
  out.y = pool.sy[i] + (pool.ey[i] - pool.sy[i]) * t - pool.arc[i] * 4 * t * (1 - t);
};

const pos = { x: 0, y: 0 };
const tail = { x: 0, y: 0 };

/** Draw arrows as short bright strokes along their arc, one path per team. Shells are dark balls. */
const drawProjectiles = (ctx: CanvasRenderingContext2D, pool: ProjectilePool) => {
  if (pool.n === 0) return;
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  for (let team = 0; team < 2; team++) {
    ctx.strokeStyle = ARROW_COLORS[team];
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    for (let i = 0; i < pool.n; i++) {
      if (pool.team[i] !== team || pool.kind[i] === SHELL) continue;
      const t = pool.t[i];
      projectilePosition(pool, i, t, pos);
      projectilePosition(pool, i, Math.max(0, t - (pool.kind[i] === BOLT ? 0.05 : 0.07)), tail);
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(pos.x, pos.y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#1f2937';
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== SHELL) continue;
    projectilePosition(pool, i, pool.t[i], pos);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
};

/** Advance and draw the object effects, then draw the projectiles. Gore is plotted separately into the dot layer. */
export const updateAndDrawEffects = (ctx: CanvasRenderingContext2D, fx: BattleEffects, timeScale: number, maxEffects: number) => {
  if (FX_V2) { updateAndDrawEffectsV2(ctx, fx, timeScale, maxEffects); return; }
  for (const b of fx.breath) {
    b.x += b.vx * timeScale;
    b.y += b.vy * timeScale;
    b.life -= 0.04 * timeScale;
    b.size += 0.1 * timeScale;
    ctx.globalAlpha = Math.max(0, b.life * 0.6);
    ctx.fillStyle = b.color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.breath, hasLife, maxEffects);

  for (const ex of fx.explosions) {
    ex.life -= 0.05 * timeScale;
    ex.radius = ex.maxRadius * (1 - ex.life);
    ctx.globalAlpha = Math.max(0, ex.life);
    ctx.beginPath();
    ctx.arc(ex.x, ex.y, Math.max(0, ex.radius), 0, Math.PI * 2);
    if (ex.type === 'RING') {
      ctx.strokeStyle = ex.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = ex.color;
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.explosions, hasLife, maxEffects);

  drawProjectiles(ctx, fx.arrows);

  for (const beam of fx.beams) {
    beam.life -= 0.05 * timeScale;
    ctx.beginPath();
    ctx.moveTo(beam.x1, beam.y1);
    ctx.lineTo(beam.x2, beam.y2);
    ctx.strokeStyle = beam.color;
    ctx.lineWidth = Math.max(0, beam.width * beam.life);
    ctx.globalAlpha = Math.max(0, beam.life);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.beams, hasLife, maxEffects);
};

export const effectCount = (fx: BattleEffects) => fx.arrows.n + fx.beams.length + fx.explosions.length + fx.breath.length;
