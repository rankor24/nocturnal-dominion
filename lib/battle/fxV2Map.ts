/**
 * Reworked battle effects for the map view (switch: lib/battle/fxLook.ts, `?fx=v2`). Picture only.
 *
 * The map layer (lib/battle/mapBattleLayer.ts) draws only round points (hard discs up to 3 m, soft-edged blobs above
 * 3 m, plain alpha blending, no additive light) and one-pixel lines with a colour per end. Everything here is built from
 * those two things: this file only fills the layer's own point and line batches through `pushP` / `pushL` (which add the
 * terrain height) and never touches the simulation. Sizes follow the prototype's proportions to a soldier
 * (`new-frozen-00e04c8.js`: S = soldier / 9), with a soldier taken as MAP_SOLDIER_M metres.
 *
 * No Math.random(): variation is a hash of positions. Nothing here keeps state, so drawing twice gives the same picture.
 */
import type { BattleEffects, ProjectilePool } from './effects';
import type { Beam, Explosion } from './types';
import { BEAM_GOLD, BreathPalette, CLOUD_SECONDS, cl, eo, FLASH_SECONDS, h2, isGoldBeam, lerp, PLAGUE, RING_SECONDS, seedOf, seg, type Tongue, VOID } from './fxV2';

/** First thing to tune on screen: a soldier's height in metres (the prototype's 37 px). */
export const MAP_SOLDIER_M = 1.7;
/** Metres per prototype unit (a soldier is 9 units). */
const SM = MAP_SOLDIER_M / 9;
/** Arrow length in metres (a soldier tall, a bit more so it reads from the overview camera); bolts a little shorter. */
const MAP_ARROW_M = 2.2;
const MAP_BOLT_M = 1.8;
const TAU = Math.PI * 2;
const MAX_TONGUES_DRAWN = 14;

export type PushPoint = (x: number, y: number, z: number, color: number, size: number) => void;
export type PushLine = (x: number, y: number, z: number, color: number) => void;

/** What the layer hands over: field px per metre inverse, and the heights it already uses for flyers and arrows. */
export interface MapFxEnv { mpp: number; flyM: number; standM: number; launchM: number; now: number }

/** 0xRRGGBB + alpha 0..1 -> the packed 0xAABBGGRR the batches hold. */
const pk = (c: number, a: number) => ((Math.round(cl(a) * 255) << 24) | ((c & 255) << 16) | (c & 0xff00) | ((c >> 16) & 255)) >>> 0;
const hex = (s: string) => parseInt(s.slice(1), 16);

const SHAFT = [hex('#d9cdb9'), hex('#c9a35f')];
const HEAD = [hex('#f4efe4'), hex('#ffd98a')];
const C_BOLT_TAIL = hex('#cbd5e1');
const C_BOLT = hex('#e2e8f0');

const ptAt = (pool: ProjectilePool, i: number, t: number, mpp: number, launch: number, out: number[]) => {
  out[0] = pool.sx[i] + (pool.ex[i] - pool.sx[i]) * t;
  out[1] = pool.sy[i] + (pool.ey[i] - pool.sy[i]) * t;
  out[2] = launch + pool.arc[i] * mpp * 4 * t * (1 - t);
};

const A = [0, 0, 0], B = [0, 0, 0], Cp = [0, 0, 0], D = [0, 0, 0];

// ---------------------------------------------------------------- lines

/** Arrows and bolts (short streak, shaft, bright head), beams (jagged glowing bolt) and the seraph's rays. */
export const pushEffectsLinesV2 = (fx: BattleEffects, env: MapFxEnv, pushL: PushLine) => {
  const { mpp, launchM } = env;
  const pool = fx.arrows;
  for (let i = 0; i < pool.n; i++) {
    const kind = pool.kind[i];
    if (kind === 2) continue;
    const t = pool.t[i], team = pool.team[i] === 1 ? 1 : 0;
    const distM = Math.max(5, Math.hypot(pool.ex[i] - pool.sx[i], pool.ey[i] - pool.sy[i]) * mpp);
    if (kind === 1) {
      const dt = MAP_BOLT_M / distM;
      ptAt(pool, i, t, mpp, launchM, A);
      ptAt(pool, i, Math.max(0, t - dt), mpp, launchM, B);
      ptAt(pool, i, Math.max(0, t - dt * 5), mpp, launchM, Cp);
      pushL(Cp[0], Cp[1], Cp[2], pk(C_BOLT_TAIL, 0));
      pushL(B[0], B[1], B[2], pk(C_BOLT_TAIL, 0.4));
      pushL(B[0], B[1], B[2], pk(pool.skin[i] ? 0xef4444 : C_BOLT, 0.9));
      pushL(A[0], A[1], A[2], pk(pool.skin[i] ? 0xfca5a5 : 0xffffff, 1));
      continue;
    }
    const dt = MAP_ARROW_M / distM;
    ptAt(pool, i, t, mpp, launchM, A);
    ptAt(pool, i, Math.max(0, t - dt), mpp, launchM, B);
    ptAt(pool, i, Math.max(0, t - dt * 3.3), mpp, launchM, Cp);
    ptAt(pool, i, Math.max(0, t - dt * 0.28), mpp, launchM, D);
    // speed streak fading out behind, the shaft, the heavier head
    pushL(Cp[0], Cp[1], Cp[2], pk(SHAFT[team], 0));
    pushL(B[0], B[1], B[2], pk(SHAFT[team], 0.3));
    pushL(B[0], B[1], B[2], pk(SHAFT[team], 0.9));
    pushL(A[0], A[1], A[2], pk(HEAD[team], 1));
    pushL(D[0], D[1], D[2], pk(HEAD[team], 1));
    pushL(A[0], A[1], A[2], pk(0xffffff, 1));
  }

  for (const b of fx.beams) if (b.life > 0) beamLines(b, env, pushL);

  for (const ex of fx.explosions) if (ex.life > 0 && ex.type === 'FLASH') flashRays(ex, env, pushL);
};

const jag = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, n: number, ampM: number, seed: number, mpp: number, c: number, pushL: PushLine) => {
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, amp = ampM / mpp;
  let px = ax, py = ay, pz = az;
  for (let i = 1; i <= n; i++) {
    const t = i / n, s = Math.sin(Math.PI * t);
    const o = i === n ? 0 : (h2(seed, i) - 0.5) * 2 * amp * s, oz = i === n ? 0 : (h2(seed + 3, i) - 0.5) * ampM * 0.8 * s;
    const x = ax + dx * t + nx * o, y = ay + dy * t + ny * o, z = az + (bz - az) * t + oz;
    pushL(px, py, pz, c); pushL(x, y, z, c);
    px = x; py = y; pz = z;
  }
};

const beamLines = (b: Beam, env: MapFxEnv, pushL: PushLine) => {
  const gold = isGoldBeam(b);
  const col = gold ? hex(BEAM_GOLD) : 0xa855f7, hot = gold ? 0xfff3c4 : 0xf3e8ff, side = gold ? 0xfde68a : 0xd8b4fe;
  const u = 1 - b.life, head = seg(u, 0, 0.12), fade = u > 0.65 ? (1 - u) / 0.35 : 1;
  const fr = Math.floor(env.now * 30) + seedOf(b.x1, b.y2), mpp = env.mpp;
  const ex = lerp(b.x1, b.x2, head), ey = lerp(b.y1, b.y2, head), ez = lerp(2.5, 1.2, head);
  jag(b.x1, b.y1, 2.5, ex, ey, ez, 10, 0.4, fr, mpp, pk(col, 0.7 * fade), pushL);
  jag(b.x1, b.y1, 2.5, ex, ey, ez, 14, 0.3, fr + 5, mpp, pk(hot, fade), pushL);
  jag(b.x1, b.y1, 2.5, ex, ey, ez, 12, 1.1, fr * 3 + 17, mpp, pk(side, 0.45 * fade), pushL);
};

const flashRays = (ex: Explosion, env: MapFxEnv, pushL: PushLine) => {
  const u = 1 - ex.life, k = seedOf(ex.x, ex.y), F = (ex.maxRadius / 40) * SM, dt = u * FLASH_SECONDS, mpp = env.mpp;
  const ra = 1 - seg(dt, 0.1, 1.0), spin = dt * 0.35, grow = eo(seg(dt, 0, 0.25));
  for (let i = 0; i < 14; i++) {
    const an = (i / 14) * TAU + spin, L = ((70 + 55 * h2(i, k)) * F * grow) / mpp;
    pushL(ex.x, ex.y, 1.8, pk(0xfff0b8, 0.8 * ra));
    pushL(ex.x + Math.cos(an) * L, ex.y + Math.sin(an) * L, 1.8 + 0.25 * L * mpp, pk(0xf59e0b, 0));
  }
};

// ---------------------------------------------------------------- points

/** Shells in flight, blasts, magic impacts, seraph flashes, beam glow and dragon breath, as layered points. */
export const pushEffectsPointsV2 = (fx: BattleEffects, env: MapFxEnv, pushP: PushPoint) => {
  const { mpp, launchM } = env;

  // dragon breath first: big dim layers underneath, hot small ones on top
  const tg = fx.tongues;
  if (tg && tg.length) {
    const first = Math.max(0, tg.length - MAX_TONGUES_DRAWN);
    const am = Math.min(1, 2.2 / Math.sqrt(tg.length - first));
    for (let i = first; i < tg.length; i++) tongue(tg[i], am, env, pushP);
  }

  let clouds = 0;
  for (const ex of fx.explosions) if (ex.type === 'CLOUD') clouds++;
  const lod = clouds > 24;
  for (const ex of fx.explosions) {
    if (ex.life <= 0) continue;
    if (ex.type === 'CLOUD') blast(ex, env, lod, pushP);
    else if (ex.type === 'FLASH') flash(ex, env, pushP);
    else impact(ex, env, pushP);
  }

  for (const b of fx.beams) if (b.life > 0) beamGlow(b, env, pushP);

  // shells: smoke trail, warm glow, the ball
  const pool = fx.arrows;
  let shells = 0;
  for (let i = 0; i < pool.n; i++) if (pool.kind[i] === 2) shells++;
  const trail = shells > 200 ? 3 : shells > 60 ? 4 : 6;
  for (let i = 0; i < pool.n; i++) {
    if (pool.kind[i] !== 2) continue;
    const t = pool.t[i];
    for (let j = trail; j >= 1; j--) {
      const tt = t - j * 0.018 * (6 / trail);
      if (tt < 0) continue;
      ptAt(pool, i, tt, mpp, launchM, A);
      pushP(A[0], A[1], A[2], pk(0x55505a, 0.4 * (1 - j / (trail + 1))), 2 * (2 + j * 0.7 * (6 / trail)) * SM);
    }
    ptAt(pool, i, t, mpp, launchM, A);
    pushP(A[0], A[1], A[2], pk(0xf97316, 0.3), 3.2);
    pushP(A[0], A[1], A[2], pk(0x8f8a96, 1), 2 * 2.7 * SM + 0.2);
    pushP(A[0] - 0.12 / mpp, A[1], A[2] + 0.15, pk(0xe6e2ea, 1), 0.35);
  }
};

const blast = (ex: Explosion, env: MapFxEnv, lod: boolean, pushP: PushPoint) => {
  const { mpp } = env, inv = 1 / mpp;
  const sb = SM * (ex.maxRadius / 28), k = seedOf(ex.x, ex.y), dt = (1 - ex.life) * CLOUD_SECONDS;
  const stay = 1 - seg(dt, 1.2, 1.7), on = seg(dt, 0, 0.1);
  const x = ex.x, y = ex.y;
  // scorched hollow that stays, and the last warm glow on it
  pushP(x, y, 0.08, pk(0x070507, 0.85 * stay * on), Math.max(3.2, 2 * 19 * sb));
  pushP(x, y, 0.4, pk(0xf97316, 0.45 * stay * (1 - seg(dt, 0.2, 1.4))), Math.max(3.2, 2 * 12 * sb));
  // black smoke that climbs
  const nSmoke = lod ? 5 : 9;
  for (let i = 0; i < nSmoke; i++) {
    const b = 0.08 + i * (lod ? 0.1 : 0.06), a = dt - b, life = 1.5 + 0.5 * h2(i, k);
    if (a < 0 || a > life) continue;
    const p = a / life, az = h2(i, 13) * TAU, r = h2(i, 3) * 13 * sb;
    pushP(x + Math.cos(az) * r * inv, y + Math.sin(az) * r * inv, (8 + p * (40 + 26 * h2(i, 6))) * sb, pk(0x2c2630, 0.75 * (1 - p)), Math.max(3.2, 2 * (9 + 14 * p) * sb));
  }
  // dust thrown along the ground
  const nDust = lod ? 4 : 10;
  for (let i = 0; i < nDust; i++) {
    const p = seg(dt, 0, 0.9 + 0.4 * h2(i, 8));
    if (p >= 1) continue;
    const az = h2(i, 14) * TAU, r = (10 + 48 * h2(i, 5)) * sb * eo(p);
    pushP(x + Math.cos(az) * r * inv, y + Math.sin(az) * r * inv, 0.6 + 5 * p * sb, pk(0x4d434a, 0.55 * (1 - p)), Math.max(3.2, 2 * (5 + 9 * p) * sb));
  }
  // fire, hottest first inside
  const nFire = lod ? 7 : 12;
  for (let i = 0; i < nFire; i++) {
    const life = 0.35 + 0.35 * h2(i, k + 1), p = dt / life;
    if (p > 1) continue;
    const az = h2(i, 31) * TAU, d = (6 + 20 * h2(i, 4)) * sb * eo(p);
    pushP(x + Math.cos(az) * d * 1.3 * inv, y + Math.sin(az) * d * 1.3 * inv, 4 * sb + d * 0.6, pk(p < 0.3 ? 0xffd27a : p < 0.65 ? 0xf97316 : 0x9a3412, 0.95 * (1 - p * p)), Math.max(3.2, 2 * (7 + 13 * p) * sb));
  }
  // the white flash at the heart
  pushP(x, y, 6 * sb, pk(0xfff6dd, 0.95 * (1 - seg(dt, 0, 0.16))), Math.max(3.2, 2 * 62 * sb * (0.4 + seg(dt, 0, 0.08)) * 0.5));
  // shock ring along the ground
  const rp = seg(dt, 0, 0.5);
  if (rp < 1) {
    const n = lod ? 12 : 20, r = 78 * sb * eo(rp) * inv;
    for (let i = 0; i < n; i++) {
      const an = (i / n) * TAU;
      pushP(x + Math.cos(an) * r, y + Math.sin(an) * r, 0.25, pk(0xffd9a0, 0.85 * (1 - rp)), 0.7);
    }
  }
  // earth and stone thrown up: embers (every third) and dark chips
  const nDeb = lod ? 5 : 9;
  for (let i = 0; i < nDeb; i++) {
    const ang = Math.PI * (0.12 + 0.76 * h2(i, k + 9)), v = (70 + 130 * h2(i, 11)) * sb, g = 330 * sb, tl = 2 * Math.sin(ang) * v / g;
    if (dt > tl) continue;
    const az = h2(i, 15) * TAU, hz = Math.cos(ang) * v * dt * inv;
    pushP(x + Math.cos(az) * hz, y + Math.sin(az) * hz, Math.max(0.1, Math.sin(ang) * v * dt - 0.5 * g * dt * dt), i % 3 === 0 ? pk(0xf97316, 0.95) : pk(0x0b090c, 1), i % 3 === 0 ? 0.5 : 0.35);
  }
};

const impact = (ex: Explosion, env: MapFxEnv, pushP: PushPoint) => {
  const { mpp } = env, inv = 1 / mpp;
  const u = 1 - ex.life, k = seedOf(ex.x, ex.y), maxM = ex.maxRadius * mpp, dt = u * RING_SECONDS, col = hex(ex.color);
  const q = eo(seg(u, 0, 0.7)), ra = 0.9 * (1 - seg(u, 0.05, 0.7));
  pushP(ex.x, ex.y, 1.0, pk(col, 0.45 * (1 - seg(u, 0, 0.3))), 3.2);
  if (ra > 0.01) {
    const n = 16, r = 2.2 * maxM * q * inv;
    for (let i = 0; i < n; i++) { const an = (i / n) * TAU; pushP(ex.x + Math.cos(an) * r, ex.y + Math.sin(an) * r, 0.3, pk(col, ra * 0.7), 0.3); }
  }
  pushP(ex.x, ex.y, 1.2, pk(0xffffff, 0.8 * (1 - seg(u, 0, 0.18))), 0.7);
  if (dt < 0.4) {
    const a = 1 - dt / 0.4;
    for (let i = 0; i < 8; i++) {
      const an = h2(k, i) * TAU, v = (0.4 + 0.9 * h2(k + 7, i)) * maxM * 4 * dt * inv;
      pushP(ex.x + Math.cos(an) * v, ex.y + Math.sin(an) * v, 1.0 + 6 * dt * (0.5 + h2(i, 4)), pk(col, a), 0.3);
    }
  }
};

const flash = (ex: Explosion, env: MapFxEnv, pushP: PushPoint) => {
  const { mpp } = env, inv = 1 / mpp;
  const u = 1 - ex.life, k = seedOf(ex.x, ex.y), F = (ex.maxRadius / 40) * SM, dt = u * FLASH_SECONDS;
  pushP(ex.x, ex.y, 1.5, pk(0xf59e0b, 0.5 * (1 - seg(dt, 0, 0.9))), Math.max(3.2, 2 * 110 * F * 0.6));
  pushP(ex.x, ex.y, 1.6, pk(0xfff7d6, 1 - seg(dt, 0.1, 1.0)), Math.max(3.2, 2 * 85 * F * 0.6));
  for (let j = 0; j < 2; j++) {
    const q = eo(seg(dt, j * 0.12, 0.55 + j * 0.12));
    if (q >= 1) continue;
    const n = 24, r = 130 * F * q * inv;
    for (let i = 0; i < n; i++) { const an = (i / n) * TAU; pushP(ex.x + Math.cos(an) * r, ex.y + Math.sin(an) * r, 0.4, pk(0xfde68a, 0.95 * (1 - q)), 0.7); }
  }
  if (dt < 0.7) {
    for (let i = 0; i < 14; i++) {
      const an = h2(k, i) * TAU, v = (0.4 + 0.9 * h2(k + 7, i)) * 150 * F * dt * inv;
      pushP(ex.x + Math.cos(an) * v, ex.y + Math.sin(an) * v, 1.5 + 8 * dt * h2(i, 5), pk(0xfde68a, 1 - dt / 0.7), 0.4);
    }
  }
};

/** A soft dark halo and violet (or gold) glow along the bolt, and a flare where it lands. */
const beamGlow = (b: Beam, env: MapFxEnv, pushP: PushPoint) => {
  const gold = isGoldBeam(b);
  const col = gold ? hex(BEAM_GOLD) : 0xa855f7, hot = gold ? 0xfff3c4 : 0xf3e8ff;
  const u = 1 - b.life, head = seg(u, 0, 0.12), fade = u > 0.65 ? (1 - u) / 0.35 : 1;
  const ex = lerp(b.x1, b.x2, head), ey = lerp(b.y1, b.y2, head);
  const lenM = Math.hypot(ex - b.x1, ey - b.y1) * env.mpp, n = cl(Math.round(lenM / 5), 2, 12);
  void n;
  pushP(b.x1, b.y1, 2.5, pk(hot, 0.9 * fade), 0.7);
  if (head >= 1) {
    pushP(b.x2, b.y2, 1.2, pk(col, 0.4 * fade), 3.2);
    pushP(b.x2, b.y2, 1.3, pk(hot, fade), 0.6);
  }
};

// ---------------------------------------------------------------- dragon breath

/**
 * A tongue of fire is never longer than this on the ground, however far away the man it aimed at: its width grows with its
 * length, and a block can be hundreds of metres wide. A chosen number, not measured from anything.
 */
const BREATH_MAX_M = 45;

/**
 * One continuous tongue: layers of points along the line from the dragon (flying height) down to its target, widening
 * toward the end, in the dragon's colours. Big dim layers first, small hot ones on top (the layer draws back to front).
 */
const tongue = (tg: Tongue, am: number, env: MapFxEnv, pushP: PushPoint) => {
  const { mpp } = env, inv = 1 / mpp;
  const dx = tg.tx - tg.x, dy = tg.ty - tg.y, distPx = Math.hypot(dx, dy);
  if (distPx * mpp < 3) return;
  const T = env.now, u = 1 - tg.life, pal: BreathPalette = tg.voidy ? VOID : PLAGUE;
  const reachM = Math.min(distPx * mpp, BREATH_MAX_M) * 1.04 + 4 * SM;
  const front = reachM * eo(seg(u, 0, 0.2)), tail = reachM * seg(u, 0.62, 0.92) ** 1.5;
  const out = am * (1 - seg(u, 0.88, 1));
  if (out <= 0.01 || front - tail < 0.5) return;
  const ux = dx / distPx, uy = dy / distPx, nx = -uy, ny = ux;
  const z0 = tg.fly ? env.flyM : env.standM, z1 = 1.5;
  const halfW = (d: number, k2: number, ph: number) =>
    k2 * (1.8 * SM + reachM * 0.095 * (d / reachM) ** 0.8) * (1 + 0.2 * Math.sin(d * 0.9 - T * 15 + ph) + 0.12 * Math.sin(d * 2.3 - T * 27 + ph * 2.3));
  const seed = seedOf(tg.x, tg.y);
  const n = cl(Math.round(reachM / 1.2), 12, 36);

  // smoke rolling off the far end
  for (let i = 0; i < 6; i++) {
    const born = 0.1 + (i / 6) * 0.55, a = u - born, life = 0.3 + 0.18 * h2(i, seed);
    if (a < 0 || a > life) continue;
    const p = a / life, d = reachM * (0.55 + 0.5 * h2(i, 2)) + p * 16 * SM, off = (h2(i, 3) - 0.5) * 30 * SM;
    const f = Math.min(1, d / reachM);
    pushP(tg.x + (ux * d + nx * off) * inv, tg.y + (uy * d + ny * off) * inv, lerp(z0, z1, f) + p * (20 + 34 * h2(i, 4)) * SM, pk(hex(pal.smoke), 0.6 * out * (1 - p)), Math.max(3.2, 2 * (10 + 16 * p) * SM));
  }

  const layer = (k2: number, len: number, col: number, alpha: number, lo: number) => {
    const e1 = Math.min(front, reachM * len);
    if (e1 - tail < 1) return;
    for (let i = 0; i <= n; i++) {
      const d = lerp(tail, e1, i / n), f = Math.min(1, d / reachM);
      const taper = tail > 0.5 ? seg(d, tail, tail + reachM * 0.16) : 1;
      const w = halfW(d, k2, 0) * taper;
      const lat = Math.sin(d * 0.6 - T * 18 + i) * halfW(d, k2, 0) * 0.15;
      pushP(tg.x + (ux * d + nx * lat) * inv, tg.y + (uy * d + ny * lat) * inv, lerp(z0, z1, f) + w * 0.4, pk(col, alpha * out * taper), Math.max(lo, 2 * w));
    }
  };
  layer(1.25, 1.0, hex(pal.deep), 0.4, 0.4);
  layer(0.95, 1.0, hex(pal.mid), 0.7, 0.35);
  layer(0.6, 0.86, hex(pal.hot), 0.8, 0.3);
  if (tg.voidy) layer(0.3, 0.8, 0x04020a, 0.85, 0.25); else layer(0.24, 0.55, hex(pal.core), 0.8, 0.2);

  // boiling head where it lands
  if (front > reachM * 0.7) {
    for (let i = 0; i < 6; i++) {
      const born = 0.12 + (i / 6) * 0.6, a = u - born, life = 0.16 + 0.1 * h2(i, 6);
      if (a < 0 || a > life) continue;
      const p = a / life, d = reachM * (0.72 + 0.38 * h2(i, 7)), off = (h2(i, 8) - 0.5) * 22 * SM;
      pushP(tg.x + (ux * d + nx * off) * inv, tg.y + (uy * d + ny * off) * inv, z1 + p * 14 * SM, pk(hex(p < 0.4 ? pal.hot : pal.mid), 0.55 * out * (1 - p)), Math.max(3.2, 2 * (9 + 12 * p) * SM));
    }
  }
  if (u < 0.7) pushP(tg.x, tg.y, z0, pk(hex(pal.hot), out), Math.max(0.8, 2 * 13 * SM * 0.5));
};
