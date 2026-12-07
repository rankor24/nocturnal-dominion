/**
 * Reworked battle effects, flat Canvas 2D (switch: lib/battle/fxLook.ts, `?fx=v2`). Picture only.
 *
 * Ported from the prototype `new-frozen-00e04c8.js` (arrowScene, boltScene, cannonScene/explosion, darkBeamScene,
 * smiteScene, breathScene, flashScene). The prototype is a set of pure functions of time on a big preview where one
 * soldier is about 37 px tall; the game keeps a decaying `life` per effect and draws soldiers a few px tall. So every
 * size here is the prototype's size relative to a soldier (the prototype's `S = soldier / 9`), scaled by the one
 * constant FLAT_SOLDIER_PX, and the prototype's "time since start" comes from `1 - life`.
 *
 * Nothing here calls Math.random(): all variation is a hash of positions, so drawing never disturbs the battle's dice.
 * Module top level touches no document/window (the matchups script bundles this file for node).
 */
import type { BattleEffects, ProjectilePool } from './effects';
import { drawShow } from './show/draw';
import type { Beam, Explosion } from './types';

/** First thing to tune on screen: how tall a soldier is in the flat canvas, in canvas px (prototype: 37 px at 1x). */
export const FLAT_SOLDIER_PX = 8;
const S = FLAT_SOLDIER_PX / 9;
/** Blast size as a share of the prototype's blast at this soldier size (1 = prototype proportions). */
const BLAST_K = 0.8;

const TAU = Math.PI * 2;
const ARROW_KIND = 0;
const BOLT_KIND = 1;
const SHELL_KIND = 2;

// ---------------------------------------------------------------- shared with the map view

/** A dragon's breath: one tongue of fire from the dragon toward the man it aimed at. Filled only with the switch on. */
export interface Tongue {
  x: number; y: number; tx: number; ty: number;
  life: number;
  /** Dracolich (purple-red) rather than bone dragon (red). */
  voidy: boolean;
  /** Dragon is flying (the map view starts the tongue at flying height). */
  fly: boolean;
}

export interface BreathPalette { hot: string; mid: string; deep: string; smoke: string; core: string }
/** Bone dragon: red. Dracolich: purple-red. From the prototype's PLAGUE / VOID (the breath takes the colour of the wings). */
export const PLAGUE: BreathPalette = { hot: '#ff4a2e', mid: '#c4101c', deep: '#5c070c', smoke: '#241214', core: '#ffb38a' };
export const VOID: BreathPalette = { hot: '#ac2486', mid: '#72105c', deep: '#340932', smoke: '#180a19', core: '#000000' };

/** Beam colours are chosen in emitAttack by team: the player's (undead) casters are purple, the enemy's (human) gold. */
export const BEAM_GOLD = '#fbbf24';
export const isGoldBeam = (b: Beam) => b.color === BEAM_GOLD;

/** Per-frame life decay (at timeScale 1). Longer than today's 0.05 so smoke and the scorch can linger. Picture only. */
const DECAY_CLOUD = 0.011;
const DECAY_FLASH = 0.022;
const DECAY_RING = 0.03;
const DECAY_BEAM = 0.045;
const DECAY_TONGUE = 0.014;
/** Prototype seconds that one full life of each effect stands for. */
export const CLOUD_SECONDS = 1.9;
export const FLASH_SECONDS = 1.1;
/** Size of the seraph flash against the prototype (flat view only). */
const FLASH_K = 0.62;
export const RING_SECONDS = 0.6;

export const h1 = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
export const h2 = (a: number, b: number) => h1(a * 57.31 + b * 131.73 + 0.5);
export const cl = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const seg = (t: number, a: number, b: number) => cl((t - a) / (b - a));
export const eo = (x: number) => 1 - (1 - x) ** 3;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** A repeatable per-effect seed from where it is. */
export const seedOf = (x: number, y: number) => Math.floor(Math.abs(x * 7.3 + y * 13.1)) % 997;

const compact = <T extends { life: number }>(items: T[], max: number) => {
  let w = 0;
  for (let r = 0; r < items.length; r++) if (items[r].life > 0) items[w++] = items[r];
  items.length = w;
  if (items.length > max) items.splice(0, items.length - max);
};

/**
 * Age the effects the way the new look wants (both renderers call this instead of their own ageing).
 * The legacy breath particles are still created by emitAttack (so the dice stay identical) but are never drawn: dropped here.
 */
export const advanceEffectsV2 = (fx: BattleEffects, timeScale: number, maxEffects: number) => {
  fx.breath.length = 0;
  for (const e of fx.explosions) {
    e.life -= (e.type === 'CLOUD' ? DECAY_CLOUD : e.type === 'FLASH' ? DECAY_FLASH : DECAY_RING) * timeScale;
  }
  for (const b of fx.beams) b.life -= DECAY_BEAM * timeScale;
  compact(fx.explosions, maxEffects);
  compact(fx.beams, maxEffects);
  const tg = fx.tongues;
  if (tg) {
    for (const t of tg) t.life -= DECAY_TONGUE * timeScale;
    compact(tg, Math.min(maxEffects, 64));
  }
};

// ---------------------------------------------------------------- Canvas 2D helpers

const rgbCache = new Map<string, [number, number, number]>();
const rgbOf = (hex: string) => {
  let c = rgbCache.get(hex);
  if (!c) { const n = parseInt(hex.slice(1), 16); c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; rgbCache.set(hex, c); }
  return c;
};
const rgba = (hex: string, a: number) => { const [r, g, b] = rgbOf(hex); return `rgba(${r},${g},${b},${cl(a)})`; };

const texCache = new Map<string, HTMLCanvasElement>();
/** One soft round blob per colour, drawn once on an offscreen canvas. */
const puff = (col: string) => {
  let c = texCache.get(col);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(0.35, rgba(col, 0.55)); gr.addColorStop(1, rgba(col, 0));
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  texCache.set(col, c);
  return c;
};

/** Soft blob. add = true makes light (brightens what is under it), add = false makes smoke. Restores alpha and blend mode. */
const glow = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, col: string, a: number, add = true) => {
  if (a <= 0.004 || r <= 0.2) return;
  const pa = ctx.globalAlpha;
  ctx.globalAlpha = pa * Math.min(1, a);
  if (add) ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(puff(col), x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = pa;
  if (add) ctx.globalCompositeOperation = 'source-over';
};

const ring = (ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, col: string, a: number, lw: number) => {
  if (a <= 0.004 || rx <= 0.2) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = rgba(col, a);
  ctx.lineWidth = lw;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
};

/** Sparks flung out from a point, one stroked path for the whole burst. */
const sparks = (ctx: CanvasRenderingContext2D, x: number, y: number, dt: number, n: number, spd: number, col: string, life: number, seed: number, grav: number, lw: number, a0 = 0, a1 = TAU) => {
  if (dt < 0 || dt > life) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = rgba(col, 1 - dt / life);
  ctx.lineWidth = lw; ctx.lineCap = 'round';
  ctx.beginPath();
  const d0 = Math.max(0, dt - 0.05);
  for (let i = 0; i < n; i++) {
    const ang = lerp(a0, a1, h2(seed, i)), v = spd * (0.4 + 0.9 * h2(seed + 7, i));
    const ca = Math.cos(ang) * v, sa = Math.sin(ang) * v;
    ctx.moveTo(x + ca * d0, y + sa * d0 + 0.5 * grav * d0 * d0);
    ctx.lineTo(x + ca * dt, y + sa * dt + 0.5 * grav * dt * dt);
  }
  ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
};

// ---------------------------------------------------------------- arrows, bolts and shells

const pos = { x: 0, y: 0 };
let hxA = new Float32Array(0), hyA = hxA, cA = hxA, sA = hxA;

const flightPoint = (pool: ProjectilePool, i: number, t: number, out: { x: number; y: number }) => {
  out.x = pool.sx[i] + (pool.ex[i] - pool.sx[i]) * t;
  out.y = pool.sy[i] + (pool.ey[i] - pool.sy[i]) * t - pool.arc[i] * 4 * t * (1 - t);
};

const SHAFT = ['#d9cdb9', '#c9a35f'];
const HEAD = ['#f4efe4', '#ffd98a'];

/** Head position and heading (along the arc) of every arrow and bolt into scratch arrays; shells are skipped. */
const aimProjectiles = (pool: ProjectilePool) => {
  if (hxA.length < pool.cap) { hxA = new Float32Array(pool.cap); hyA = new Float32Array(pool.cap); cA = new Float32Array(pool.cap); sA = new Float32Array(pool.cap); }
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] === SHELL_KIND) continue;
    const t = pool.t[i];
    flightPoint(pool, i, t, pos);
    const hx = pos.x, hy = pos.y;
    flightPoint(pool, i, Math.max(0, t - 0.03), pos);
    let dx = hx - pos.x, dy = hy - pos.y, L = Math.hypot(dx, dy);
    if (L < 0.01) { dx = pool.ex[i] - pool.sx[i]; dy = pool.ey[i] - pool.sy[i]; L = Math.hypot(dx, dy) || 1; }
    hxA[i] = hx; hyA[i] = hy; cA[i] = dx / L; sA[i] = dy / L;
  }
};

const drawProjectilesV2 = (ctx: CanvasRenderingContext2D, pool: ProjectilePool) => {
  if (pool.n === 0) return;
  aimProjectiles(pool);
  const len = FLAT_SOLDIER_PX * 0.95; // prototype: arrow as long as a soldier is tall
  const blen = FLAT_SOLDIER_PX * 0.75;
  ctx.lineCap = 'round';

  // bolts: a flat, fast streak, light added on the fainter tail
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = 'rgba(203,213,225,0.35)'; ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== BOLT_KIND) continue;
    ctx.moveTo(hxA[i] - cA[i] * blen * 5, hyA[i] - sA[i] * blen * 5);
    ctx.lineTo(hxA[i] - cA[i] * blen, hyA[i] - sA[i] * blen);
  }
  ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== BOLT_KIND || pool.skin[i]) continue;
    ctx.moveTo(hxA[i] - cA[i] * blen, hyA[i] - sA[i] * blen);
    ctx.lineTo(hxA[i], hyA[i]);
  }
  ctx.stroke();
  // vampire marksmen: a blood bolt with a red wake
  for (const [col, w, k] of [['rgba(239,68,68,0.35)', 2.6, 3.5], ['#fca5a5', 1.5, 1]] as const) {
    ctx.strokeStyle = col; ctx.lineWidth = w;
    ctx.beginPath();
    for (let i = 0; i < pool.n; i++) {
      if (!pool.skin[i]) continue;
      ctx.moveTo(hxA[i] - cA[i] * blen * k, hyA[i] - sA[i] * blen * k); ctx.lineTo(hxA[i], hyA[i]);
    }
    ctx.stroke();
  }

  // arrows: speed streak, shaft, fletching, a heavier head, one path per team per layer
  for (let team = 0; team < 2; team++) {
    ctx.strokeStyle = SHAFT[team];
    ctx.globalAlpha = 0.22; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < pool.n; i++) {
      if (pool.team[i] !== team || pool.kind[i] !== ARROW_KIND) continue;
      const c = cA[i], s = sA[i], tx = hxA[i] - c * len, ty = hyA[i] - s * len;
      ctx.moveTo(tx - c * len * 1.3, ty - s * len * 1.3); ctx.lineTo(tx, ty);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.95; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < pool.n; i++) {
      if (pool.team[i] !== team || pool.kind[i] !== ARROW_KIND) continue;
      ctx.moveTo(hxA[i] - cA[i] * len, hyA[i] - sA[i] * len); ctx.lineTo(hxA[i], hyA[i]);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.8; ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let i = 0; i < pool.n; i++) {
      if (pool.team[i] !== team || pool.kind[i] !== ARROW_KIND) continue;
      const c = cA[i], s = sA[i], tx = hxA[i] - c * len, ty = hyA[i] - s * len;
      ctx.moveTo(tx, ty); ctx.lineTo(tx - c * 1.6 + s * 1.3, ty - s * 1.6 - c * 1.3);
      ctx.moveTo(tx, ty); ctx.lineTo(tx - c * 1.6 - s * 1.3, ty - s * 1.6 + c * 1.3);
    }
    ctx.stroke();
    ctx.globalAlpha = 1; ctx.strokeStyle = HEAD[team]; ctx.lineWidth = 1.7;
    ctx.beginPath();
    for (let i = 0; i < pool.n; i++) {
      if (pool.team[i] !== team || pool.kind[i] !== ARROW_KIND) continue;
      ctx.moveTo(hxA[i] - cA[i] * 1.8, hyA[i] - sA[i] * 1.8); ctx.lineTo(hxA[i], hyA[i]);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // shells: shadow on the ground, smoke trail, warm glow, the ball
  let shells = 0;
  for (let i = 0; i < pool.n; i++) if (pool.kind[i] === SHELL_KIND) shells++;
  if (shells === 0) return;
  const trail = shells > 200 ? 3 : shells > 60 ? 4 : 6;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== SHELL_KIND) continue;
    const t = pool.t[i], gx = pool.sx[i] + (pool.ex[i] - pool.sx[i]) * t, gy = pool.sy[i] + (pool.ey[i] - pool.sy[i]) * t + 1;
    ctx.moveTo(gx + 4 * S, gy); ctx.ellipse(gx, gy, 4 * S, 1.3 * S, 0, 0, TAU);
  }
  ctx.fill();
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== SHELL_KIND) continue;
    const t = pool.t[i];
    for (let j = 1; j <= trail; j++) {
      const tt = t - j * 0.02 * (9 / trail) * 0.6;
      if (tt < 0) break;
      flightPoint(pool, i, tt, pos);
      glow(ctx, pos.x, pos.y - j * 0.5, (2 + j * 0.7 * (9 / trail) * 0.6) * S, '#55505a', 0.4 * (1 - j / (trail + 1)), false);
    }
    flightPoint(pool, i, t, pos);
    glow(ctx, pos.x, pos.y, 6.5 * S, '#f97316', 0.45);
  }
  ctx.fillStyle = '#8f8a96'; ctx.strokeStyle = '#1a171c'; ctx.lineWidth = 0.7;
  ctx.beginPath();
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== SHELL_KIND) continue;
    flightPoint(pool, i, pool.t[i], pos);
    ctx.moveTo(pos.x + 2.7 * S, pos.y); ctx.arc(pos.x, pos.y, 2.7 * S, 0, TAU);
  }
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#e6e2ea';
  ctx.beginPath();
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== SHELL_KIND) continue;
    flightPoint(pool, i, pool.t[i], pos);
    ctx.moveTo(pos.x - 0.8 * S + 1.0 * S, pos.y - 0.9 * S); ctx.arc(pos.x - 0.8 * S, pos.y - 0.9 * S, 1.0 * S, 0, TAU);
  }
  ctx.fill();
};

// ---------------------------------------------------------------- blasts

/** The shell's landing: scorched hollow, black smoke that climbs, fire, white flash, shock ring, dust, flung earth. */
const drawBlast = (ctx: CanvasRenderingContext2D, ex: Explosion, lod: number) => {
  const x = ex.x, y = ex.y, sc = (ex.maxRadius / 28) * BLAST_K * S;
  const k = seedOf(x, y), dt = (1 - ex.life) * CLOUD_SECONDS;
  const stay = 1 - seg(dt, 1.2, 1.7), on = seg(dt, 0, 0.1);
  ctx.fillStyle = rgba('#070507', 0.85 * stay * on);
  ctx.beginPath(); ctx.ellipse(x, y + 1, 19 * sc, 5.5 * sc, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = rgba('#3d2a24', 0.9 * stay * on); ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.ellipse(x, y + 1, 22 * sc, 6.5 * sc, 0, Math.PI, TAU); ctx.stroke();
  glow(ctx, x, y, 12 * sc, '#f97316', 0.45 * stay * (1 - seg(dt, 0.2, 1.4)));
  const nSmoke = lod ? 5 : 9, nFire = lod ? 7 : 12, nDust = lod ? 4 : 10, nDebris = lod ? 8 : 18;
  for (let i = 0; i < nSmoke; i++) {
    const b = 0.08 + i * (lod ? 0.1 : 0.06), a = dt - b, life = 1.5 + 0.5 * h2(i, k);
    if (a < 0 || a > life) continue;
    const p = a / life;
    glow(ctx, x + (h2(i, 3) - 0.5) * 26 * sc + p * 8, y - 8 * sc - p * (40 + 26 * h2(i, 6)) * sc, (9 + 14 * p) * sc, '#2c2630', 0.75 * (1 - p), false);
  }
  for (let i = 0; i < nFire; i++) {
    const life = 0.35 + 0.35 * h2(i, k + 1), p = dt / life;
    if (p > 1) continue;
    const ang = -Math.PI * h2(i, 2), d = (6 + 20 * h2(i, 4)) * sc * eo(p);
    glow(ctx, x + Math.cos(ang) * d * 1.3, y + Math.sin(ang) * d - 4 * sc, (7 + 13 * p) * sc, p < 0.3 ? '#ffd27a' : p < 0.65 ? '#f97316' : '#9a3412', 0.95 * (1 - p * p));
  }
  glow(ctx, x, y - 6 * sc, 62 * sc * (0.4 + seg(dt, 0, 0.08)), '#fff6dd', 0.95 * (1 - seg(dt, 0, 0.16)));
  const rp = seg(dt, 0, 0.5);
  ring(ctx, x, y, 78 * sc * eo(rp), 20 * sc * eo(rp), '#ffd9a0', 0.85 * (1 - rp), 2.6 * (1 - rp) * Math.max(0.5, sc) + 0.4);
  for (let i = 0; i < nDust; i++) {
    const dir = i % 2 ? 1 : -1, p = seg(dt, 0, 0.9 + 0.4 * h2(i, 8));
    if (p >= 1) continue;
    glow(ctx, x + dir * (10 + 48 * h2(i, 5)) * sc * eo(p), y - 2 - 5 * p, (5 + 9 * p) * sc, '#4d434a', 0.55 * (1 - p), false);
  }
  // earth and stone thrown up: embers (every third) and dark chips
  ctx.fillStyle = '#0b090c';
  for (let i = 0; i < nDebris; i++) {
    const ang = -Math.PI * (0.12 + 0.76 * h2(i, k + 9)), v = (70 + 130 * h2(i, 11)) * sc, g = 330, tl = -2 * Math.sin(ang) * v / g;
    if (dt > tl) continue;
    const px = x + Math.cos(ang) * v * dt, py = y + Math.sin(ang) * v * dt + 0.5 * g * dt * dt;
    if (i % 3 === 0) glow(ctx, px, py, 2.6 * Math.max(0.6, sc), '#f97316', 0.9);
    else ctx.fillRect(px - 1, py - 1, 1.6 + h2(i, 1) * 1.6, 1.6 + h2(i, 2) * 1.2);
  }
};

/** The magic impact: a flat shock ring, a flash of light and sparks. */
const drawImpactRing = (ctx: CanvasRenderingContext2D, ex: Explosion) => {
  const u = 1 - ex.life, k = seedOf(ex.x, ex.y), sc = ex.maxRadius / 15, dt = u * RING_SECONDS;
  const q = eo(seg(u, 0, 0.7));
  ring(ctx, ex.x, ex.y, 2.2 * ex.maxRadius * q, 1.2 * ex.maxRadius * q, ex.color, 0.9 * (1 - seg(u, 0.05, 0.7)), 1.8);
  glow(ctx, ex.x, ex.y, ex.maxRadius * 1.3, ex.color, 0.8 * (1 - seg(u, 0, 0.3)));
  glow(ctx, ex.x, ex.y, ex.maxRadius * 0.5, '#ffffff', 0.8 * (1 - seg(u, 0, 0.18)));
  sparks(ctx, ex.x, ex.y, dt, 8, 70 * sc, ex.color, 0.4, k, 0, 1.1);
};

/** The seraphim's flash: a white-gold burst, rays and two shock rings. */
const drawFlash = (ctx: CanvasRenderingContext2D, ex: Explosion) => {
  // FLASH_K: at full prototype size the rays and rings reached about 230 px across in the flat view (soldiers are 8 px tall).
  // With 0.62 the glow is about 95 px across and the rays and rings about 140 px (from the constants below; the old look was an 80 px ring).
  const u = 1 - ex.life, k = seedOf(ex.x, ex.y), F = (ex.maxRadius / 40) * S * FLASH_K, dt = u * FLASH_SECONDS;
  const gold = '#fde68a', deep = '#f59e0b';
  glow(ctx, ex.x, ex.y, 85 * F, '#fff7d6', 1 - seg(dt, 0.1, 1.0));
  glow(ctx, ex.x, ex.y, 110 * F, deep, 0.5 * (1 - seg(dt, 0, 0.9)));
  const ra = 1 - seg(dt, 0.1, 0.8), spin = dt * 0.35, grow = eo(seg(dt, 0, 0.25));
  ctx.globalCompositeOperation = 'lighter';
  // Rays fade to nothing at their tips (a flat fill read as a hard-edged pinwheel).
  const rg = ctx.createRadialGradient(ex.x, ex.y, 0, ex.x, ex.y, Math.max(1, 125 * F * grow));
  rg.addColorStop(0, rgba('#fffbe6', 0.85 * ra));
  rg.addColorStop(0.45, rgba('#fff0b8', 0.3 * ra));
  rg.addColorStop(1, rgba('#fff0b8', 0));
  ctx.fillStyle = rg;
  ctx.beginPath();
  for (let i = 0; i < 14; i++) {
    const an = (i / 14) * TAU + spin + (h2(i, k + 5) - 0.5) * 0.25, L = (55 + 70 * h2(i, k)) * F * grow, wd = 0.02 + 0.035 * h2(i, 3);
    ctx.moveTo(ex.x, ex.y);
    ctx.lineTo(ex.x + Math.cos(an - wd) * L, ex.y + Math.sin(an - wd) * L);
    ctx.lineTo(ex.x + Math.cos(an + wd) * L, ex.y + Math.sin(an + wd) * L);
    ctx.closePath();
  }
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  for (let j = 0; j < 2; j++) {
    const q = eo(seg(dt, j * 0.12, 0.55 + j * 0.12));
    ring(ctx, ex.x, ex.y, 130 * F * q, 78 * F * q, gold, 0.95 * (1 - q), (3 - j) * Math.max(0.6, F) * (1 - q) + 0.5);
  }
  sparks(ctx, ex.x, ex.y, dt, 24, 150 * F, gold, 0.7, k, 0, 1.1);
};

// ---------------------------------------------------------------- magic beam

const lightning = (ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, n: number, amp: number, seed: number) => {
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
  ctx.beginPath(); ctx.moveTo(ax, ay);
  for (let i = 1; i < n; i++) {
    const t = i / n, o = (h2(seed, i) - 0.5) * 2 * amp * Math.sin(Math.PI * t);
    ctx.lineTo(ax + dx * t + nx * o, ay + dy * t + ny * o);
  }
  ctx.lineTo(bx, by);
};

/** A jagged glowing bolt from the caster to its target: dark with a violet glow for the undead, gold for the human side. */
const drawBeam = (ctx: CanvasRenderingContext2D, b: Beam, frame: number) => {
  const gold = isGoldBeam(b);
  const col = gold ? BEAM_GOLD : '#a855f7', hot = gold ? '#fff3c4' : '#f3e8ff', side = gold ? '#fde68a' : '#d8b4fe';
  const u = 1 - b.life, head = seg(u, 0, 0.12), fade = u > 0.65 ? (1 - u) / 0.35 : 1, w = fade * (0.85 + 0.15 * Math.sin(frame * 1.7));
  const ex = lerp(b.x1, b.x2, head), ey = lerp(b.y1, b.y2, head), fr = frame + seedOf(b.x1, b.y2);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (!gold) { ctx.strokeStyle = rgba('#05030a', 0.6 * fade); ctx.lineWidth = 4.5 * w; lightning(ctx, b.x1, b.y1, ex, ey, 8, 1.4, fr); ctx.stroke(); }
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = rgba(col, 0.22 * fade); ctx.lineWidth = 7 * w; lightning(ctx, b.x1, b.y1, ex, ey, 8, 1.4, fr); ctx.stroke();
  ctx.strokeStyle = rgba(col, 0.6 * fade); ctx.lineWidth = 3 * w; ctx.stroke();
  ctx.strokeStyle = rgba(hot, 0.98 * fade); ctx.lineWidth = 1.2 * w; lightning(ctx, b.x1, b.y1, ex, ey, 14, 1.8, fr + 5); ctx.stroke();
  ctx.lineWidth = 0.7;
  for (let j = 0; j < 3; j++) { ctx.strokeStyle = rgba(j % 2 ? col : side, 0.7 * fade); lightning(ctx, b.x1, b.y1, ex, ey, 12, 3 + 2.5 * j, fr * 3 + j * 17); ctx.stroke(); }
  ctx.globalCompositeOperation = 'source-over';
  glow(ctx, b.x1, b.y1, 7 * S, hot, 0.9 * fade);
  if (head >= 1) { glow(ctx, b.x2, b.y2, (9 + 2 * Math.sin(frame * 1.3)) * S, col, 0.95 * fade); glow(ctx, b.x2, b.y2, 4 * S, hot, fade); }
};

// ---------------------------------------------------------------- dragon breath

/** Gradients cached per palette and layer, in a unit space (the tongue is drawn scaled to its own length). */
let gradCtx: CanvasRenderingContext2D | null = null;
const gradCache = new Map<string, CanvasGradient>();
interface Layer { k: number; len: number; stops: [number, string][]; over: boolean }
const layersOf = (voidy: boolean): Layer[] => {
  const p = voidy ? VOID : PLAGUE;
  return [
    { k: 1.25, len: 1.0, stops: [[0, rgba(p.deep, 0.5)], [0.6, rgba(p.deep, 0.42)], [1, rgba(p.deep, 0)]], over: false },
    { k: 0.95, len: 1.0, stops: [[0, rgba(p.mid, 0.95)], [0.55, rgba(p.mid, 0.85)], [1, rgba(p.mid, 0.12)]], over: true },
    { k: 0.6, len: 0.86, stops: [[0, rgba(p.hot, 1)], [0.6, rgba(p.hot, 0.75)], [1, rgba(p.hot, 0)]], over: true },
    voidy
      ? { k: 0.3, len: 0.8, stops: [[0, 'rgba(4,2,10,0.95)'], [0.7, 'rgba(4,2,10,0.8)'], [1, 'rgba(4,2,10,0)']], over: true }
      : { k: 0.24, len: 0.55, stops: [[0, rgba(p.core, 0.95)], [0.5, rgba(p.core, 0.55)], [1, rgba(p.core, 0)]], over: true },
  ];
};
const LAYERS = [layersOf(false), layersOf(true)];

const gradient = (ctx: CanvasRenderingContext2D, voidy: boolean, li: number, layer: Layer) => {
  if (gradCtx !== ctx) { gradCache.clear(); gradCtx = ctx; }
  const key = `${voidy ? 1 : 0}:${li}`;
  let g = gradCache.get(key);
  if (!g) {
    g = ctx.createLinearGradient(0, 0, layer.len, 0);
    for (const [o, c] of layer.stops) g.addColorStop(o, c);
    gradCache.set(key, g);
  }
  return g;
};

/**
 * One unbroken, widening tongue of fire from the dragon to its target, in the dragon's colour: its head races out, its
 * tail lets go when the dragon stops. Drawn in the tongue's own unit space (x along it, scaled by its length) so the
 * cached gradients can be reused. `am` thins it when many dragons breathe at once.
 */
const drawTongue = (ctx: CanvasRenderingContext2D, tg: Tongue, am: number, T: number) => {
  const dx = tg.tx - tg.x, dy = tg.ty - tg.y, dist = Math.hypot(dx, dy);
  if (dist < 6) return;
  const u = 1 - tg.life, aim = Math.atan2(dy, dx), reach = dist * 1.04 + 4 * S, voidy = tg.voidy, pal = voidy ? VOID : PLAGUE;
  const front = reach * eo(seg(u, 0, 0.2)), tail = reach * seg(u, 0.62, 0.92) ** 1.5;
  const out = am * (1 - seg(u, 0.88, 1));
  if (out <= 0.01 || front - tail < 2) return;
  const halfW = (d: number, k2: number, ph: number) =>
    k2 * (1.8 * S + reach * 0.095 * (d / reach) ** 0.8) * (1 + 0.2 * Math.sin(d * 0.09 - T * 15 + ph) + 0.12 * Math.sin(d * 0.23 - T * 27 + ph * 2.3) + 0.07 * Math.sin(d * 0.51 - T * 41 + ph));
  const ca = Math.cos(aim), sa = Math.sin(aim);
  const at = (d: number, off: number, out2: number[]) => { out2[0] = tg.x + ca * d - sa * off; out2[1] = tg.y + sa * d + ca * off; };
  const q = [0, 0];
  const seed = seedOf(tg.x, tg.y);

  // smoke rolling off the far end, drawn first so the fire sits on top
  const smoke = 8;
  for (let i = 0; i < smoke; i++) {
    const born = 0.1 + (i / smoke) * 0.55, a = u - born, life = 0.3 + 0.18 * h2(i, seed);
    if (a < 0 || a > life) continue;
    const p = a / life, d = reach * (0.55 + 0.5 * h2(i, 2)) + p * 16 * S;
    at(d, (h2(i, 3) - 0.5) * 30 * S, q);
    glow(ctx, q[0], q[1] - p * (20 + 34 * h2(i, 4)) * S, (10 + 16 * p) * S, pal.smoke, 0.6 * out * (1 - p) * seg(a, 0, 0.05), false);
  }

  const d0 = tail;
  const layers = LAYERS[voidy ? 1 : 0];
  ctx.save();
  ctx.translate(tg.x, tg.y); ctx.rotate(aim); ctx.scale(reach, reach);
  for (let li = 0; li < layers.length; li++) {
    const L = layers[li], e1 = Math.min(front, reach * L.len);
    if (e1 - d0 < 2) continue;
    ctx.globalCompositeOperation = L.over ? 'source-over' : 'lighter';
    ctx.globalAlpha = out;
    ctx.fillStyle = gradient(ctx, voidy, li, L);
    ctx.beginPath();
    const n = 14, tp = (d: number) => (d0 > 1 ? seg(d, d0, d0 + reach * 0.16) : 1);
    for (let i2 = 0; i2 <= n; i2++) { const d = lerp(d0, e1, i2 / n); ctx.lineTo(d / reach, (-halfW(d, L.k, 0) * tp(d)) / reach); }
    ctx.quadraticCurveTo((e1 + halfW(e1, L.k, 0) * 0.9) / reach, 0, e1 / reach, halfW(e1, L.k, 2) / reach);
    for (let i2 = n; i2 >= 0; i2--) { const d = lerp(d0, e1, i2 / n); ctx.lineTo(d / reach, (halfW(d, L.k, 2) * tp(d)) / reach); }
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

  // flames licking off both edges all along the stream, carried forward with it
  ctx.globalAlpha = out;
  for (let i = 0; i < 16; i++) {
    const u0 = (T * 1.5 + h2(i, 21)) % 1, d = reach * u0;
    if (d < tail || d > front) continue;
    const side = i % 2 ? 1 : -1, w = halfW(d, 0.9, i);
    at(d, side * w * (0.55 + 0.5 * h2(i, 22)), q);
    glow(ctx, q[0], q[1] - u0 * 6 * S, w * (0.5 + 0.3 * h2(i, 23)), u0 < 0.45 ? pal.hot : pal.mid, 0.34 * Math.sin(Math.PI * u0) + 0.08);
  }
  // boiling head where it lands
  if (front > reach * 0.7) {
    for (let i = 0; i < 10; i++) {
      const born = 0.12 + (i / 10) * 0.6, a = u - born, life = 0.16 + 0.1 * h2(i, 6);
      if (a < 0 || a > life) continue;
      const p = a / life, d = reach * (0.72 + 0.38 * h2(i, 7));
      at(d, (h2(i, 8) - 0.5) * 22 * S, q);
      glow(ctx, q[0], q[1] - p * 14 * S, (9 + 12 * p) * S, p < 0.4 ? pal.hot : pal.mid, 0.55 * (1 - p) * seg(a, 0, 0.03));
    }
    glow(ctx, tg.tx, tg.ty - 4 * S, 34 * S, pal.mid, 0.4 * seg(u, 0.15, 0.3));
  }
  if (u < 0.7) glow(ctx, tg.x, tg.y, 13 * S, pal.hot, 1);
  ctx.globalAlpha = 1;
};

// ---------------------------------------------------------------- entry point

const MAX_TONGUES_DRAWN = 14;

/** The whole flat-canvas effects pass with the new look: ages the effects, then draws breath, blasts, projectiles, beams. */
export const updateAndDrawEffectsV2 = (ctx: CanvasRenderingContext2D, fx: BattleEffects, timeScale: number, maxEffects: number) => {
  advanceEffectsV2(fx, timeScale, maxEffects);
  const now = performance.now() * 0.001;
  const frame = Math.floor(now * 30);

  const tg = fx.tongues;
  if (tg && tg.length) {
    const first = Math.max(0, tg.length - MAX_TONGUES_DRAWN);
    const am = Math.min(1, 2.2 / Math.sqrt(tg.length - first));
    for (let i = first; i < tg.length; i++) drawTongue(ctx, tg[i], am, now);
    ctx.globalAlpha = 1;
  }

  let clouds = 0, flashes = 0;
  for (const ex of fx.explosions) { if (ex.type === 'CLOUD') clouds++; else if (ex.type === 'FLASH') flashes++; }
  const lod = clouds > 24 ? 2 : clouds > 8 ? 1 : 0;
  // Many seraphim striking at once: each flash gets fainter so the light adds up to a glow, not a white screen.
  const flashAlpha = Math.min(1, 2.4 / Math.sqrt(Math.max(1, flashes)));
  for (const ex of fx.explosions) {
    if (ex.life <= 0) continue;
    if (ex.type === 'CLOUD') drawBlast(ctx, ex, lod > 0 ? 1 : 0);
    else if (ex.type === 'FLASH') { ctx.globalAlpha = flashAlpha; drawFlash(ctx, ex); ctx.globalAlpha = 1; }
    else drawImpactRing(ctx, ex);
  }
  ctx.globalAlpha = 1;

  drawProjectilesV2(ctx, fx.arrows);

  for (const b of fx.beams) if (b.life > 0) drawBeam(ctx, b, frame);
  ctx.globalAlpha = 1;
  // Unit strokes and hero spells: the flat canvas is seen from above, field px are screen px.
  if (fx.show) drawShow(ctx, { p: (x, y) => [x, y], ppm: 1 / fx.show.mpp, squash: 0.8, lift: 0.7 / fx.show.mpp }, fx.show, fx.arrows);
};
